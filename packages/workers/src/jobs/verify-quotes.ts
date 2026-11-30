import fs from 'node:fs/promises';
import path from 'node:path';
import {
  db,
  ingestionRuns,
  manifestoCommitments,
  manifestoDocuments,
  parties,
} from '@rastropublico/db';
import { eq } from 'drizzle-orm';
import { extractText } from 'unpdf';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');

export type QuoteVerificationStatus = 'verified' | 'page_mismatch' | 'partial' | 'unverified';

export interface QuoteVerificationResult {
  status: QuoteVerificationStatus;
  matchedPage: number | null;
  similarity: number;
  note?: string;
}

export function normalizePdfText(raw: string): string {
  return raw
    .replace(/\u00AD/g, '')
    .replace(/([a-zA-ZÀ-ÿ])-\s+([a-zA-ZÀ-ÿ])/g, '$1$2')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitEllipsisSegments(rawQuote: string): string[] {
  return rawQuote
    .split(/(?:\.{3}|…|\[\s*(?:\.{3}|…)\s*\])/)
    .map((seg) => normalizePdfText(seg))
    .filter((seg) => seg.length >= 16);
}

function matchesSegmentsInOrder(haystack: string, segments: string[]): boolean {
  if (segments.length === 0) return false;
  let pos = 0;
  for (const seg of segments) {
    const idx = haystack.indexOf(seg, pos);
    if (idx === -1) return false;
    pos = idx + seg.length;
  }
  return true;
}

function tokenSimilarityAgainstText(normQuote: string, normPage: string): number {
  const quoteTokens = normQuote.split(' ').filter((t) => t.length >= 3);
  if (quoteTokens.length === 0) return 0;

  const pageWords = normPage.split(' ');
  const pageSet = new Set(pageWords);
  let wordHits = 0;
  for (const t of quoteTokens) {
    if (pageSet.has(t)) wordHits += 1;
  }
  const wordRecall = wordHits / quoteTokens.length;

  if (quoteTokens.length < 4) return wordRecall;

  const pageBigrams = new Set<string>();
  for (let i = 0; i < pageWords.length - 1; i += 1) {
    pageBigrams.add(`${pageWords[i]} ${pageWords[i + 1]}`);
  }
  let bigramHits = 0;
  const totalBigrams = quoteTokens.length - 1;
  for (let i = 0; i < totalBigrams; i += 1) {
    if (pageBigrams.has(`${quoteTokens[i]} ${quoteTokens[i + 1]}`)) {
      bigramHits += 1;
    }
  }
  const bigramRecall = bigramHits / totalBigrams;

  return Math.min(1, wordRecall * 0.45 + bigramRecall * 0.55);
}

export function verifyQuoteInPdfPages(
  rawQuote: string,
  expectedPage: number | null,
  normalizedPages: string[],
): QuoteVerificationResult {
  const normQuote = normalizePdfText(rawQuote);
  if (normQuote.length < 10 || normalizedPages.length === 0) {
    return { status: 'unverified', matchedPage: null, similarity: 0, note: 'Cita demasiado corta o PDF vacío' };
  }

  const segments = splitEllipsisSegments(rawQuote);
  const checkLiteral = (haystack: string): boolean => {
    if (haystack.includes(normQuote)) return true;
    if (segments.length >= 1 && matchesSegmentsInOrder(haystack, segments)) return true;
    return false;
  };

  // 1. Check reported page (or genuine cross-page wrap starting on reported page)
  if (expectedPage && expectedPage >= 1 && expectedPage <= normalizedPages.length) {
    const idx = expectedPage - 1;
    const pageText = normalizedPages[idx] ?? '';
    if (checkLiteral(pageText)) {
      return { status: 'verified', matchedPage: expectedPage, similarity: 1 };
    }
    if (idx + 1 < normalizedPages.length) {
      const nextPageText = normalizedPages[idx + 1] ?? '';
      if (!checkLiteral(nextPageText) && checkLiteral(`${pageText} ${nextPageText}`)) {
        return { status: 'verified', matchedPage: expectedPage, similarity: 1 };
      }
    }
  }

  // 2. Check adjacent pages (off-by-one)
  if (expectedPage && expectedPage >= 1 && expectedPage <= normalizedPages.length) {
    for (const candidatePage of [expectedPage - 1, expectedPage + 1]) {
      if (candidatePage < 1 || candidatePage > normalizedPages.length) continue;
      if (checkLiteral(normalizedPages[candidatePage - 1] ?? '')) {
        return {
          status: 'page_mismatch',
          matchedPage: candidatePage,
          similarity: 1,
          note: `Cita literal encontrada en pág. ${candidatePage} (registrada en pág. ${expectedPage})`,
        };
      }
    }
  }

  // 3. Check all pages of the PDF for exact literal match
  for (let i = 0; i < normalizedPages.length; i += 1) {
    const pageNum = i + 1;
    if (pageNum === expectedPage) continue;
    const text = normalizedPages[i] ?? '';
    const wrapped = i + 1 < normalizedPages.length ? `${text} ${normalizedPages[i + 1]}` : text;
    if (checkLiteral(text) || checkLiteral(wrapped)) {
      return {
        status: 'page_mismatch',
        matchedPage: pageNum,
        similarity: 1,
        note: `Cita literal encontrada en pág. ${pageNum}${expectedPage ? ` (registrada en pág. ${expectedPage})` : ''}`,
      };
    }
  }

  // 4. Fallback: token + bigram similarity on expected and adjacent pages (and best overall if needed)
  let bestSim = 0;
  let bestPage: number | null = null;
  const candidateIndices: number[] = [];
  if (expectedPage && expectedPage >= 1 && expectedPage <= normalizedPages.length) {
    candidateIndices.push(expectedPage - 1);
    if (expectedPage - 2 >= 0) candidateIndices.push(expectedPage - 2);
    if (expectedPage < normalizedPages.length) candidateIndices.push(expectedPage);
  }
  const searchSpace =
    candidateIndices.length > 0
      ? candidateIndices
      : normalizedPages.map((_, idx) => idx);

  for (const idx of searchSpace) {
    const sim = tokenSimilarityAgainstText(normQuote, normalizedPages[idx] ?? '');
    if (sim > bestSim) {
      bestSim = sim;
      bestPage = idx + 1;
    }
  }

  // If low on local window, also scan whole PDF once
  if (bestSim < 0.8 && candidateIndices.length > 0) {
    for (let idx = 0; idx < normalizedPages.length; idx += 1) {
      const sim = tokenSimilarityAgainstText(normQuote, normalizedPages[idx] ?? '');
      if (sim > bestSim) {
        bestSim = sim;
        bestPage = idx + 1;
      }
    }
  }

  const roundedSim = Math.round(bestSim * 1000) / 1000;
  if (roundedSim >= 0.8) {
    return {
      status: 'partial',
      matchedPage: bestPage,
      similarity: roundedSim,
      note: `Coincidencia parcial (${Math.round(roundedSim * 100)} %) en pág. ${bestPage}`,
    };
  }

  return {
    status: 'unverified',
    matchedPage: bestPage,
    similarity: roundedSim,
    note:
      roundedSim > 0
        ? `Similitud insuficiente (${Math.round(roundedSim * 100)} % en pág. ${bestPage})`
        : 'Cita no localizada en el PDF',
  };
}

export async function runVerifyQuotes(options: { partySlug?: string; fixPages?: boolean } = {}): Promise<void> {
  const [run] = await db
    .insert(ingestionRuns)
    .values({
      jobName: 'verify-quotes',
      sourceSlug: options.partySlug ?? 'all-extracted',
      status: 'running',
    })
    .returning({ id: ingestionRuns.id });

  let processed = 0;
  let updated = 0;
  const totals = { verified: 0, page_mismatch: 0, partial: 0, unverified: 0, pagesFixed: 0 };

  try {
    const docs = await db
      .select({
        doc: manifestoDocuments,
        party: parties,
      })
      .from(manifestoDocuments)
      .innerJoin(parties, eq(manifestoDocuments.partyId, parties.id));

    const targetDocs = docs.filter(({ doc, party }) => {
      if (options.partySlug && party.slug !== options.partySlug) return false;
      return Boolean(doc.localRelPath);
    });

    const checkedAt = new Date().toISOString();

    for (const { doc, party } of targetDocs) {
      if (!doc.localRelPath) continue;
      const commitments = await db
        .select()
        .from(manifestoCommitments)
        .where(eq(manifestoCommitments.manifestoId, doc.id));

      if (commitments.length === 0) continue;

      const absPath = path.join(REPO_ROOT, doc.localRelPath);
      const buf = await fs.readFile(absPath);
      const extracted = await extractText(new Uint8Array(buf), { mergePages: false });
      const rawPages = Array.isArray(extracted.text) ? extracted.text : [String(extracted.text ?? '')];
      const normalizedPages = rawPages.map((p) => normalizePdfText(p ?? ''));

      const partyCounts = { verified: 0, page_mismatch: 0, partial: 0, unverified: 0 };

      for (const c of commitments) {
        processed += 1;
        const result = verifyQuoteInPdfPages(c.verbatimQuote, c.pageNumber, normalizedPages);

        let finalStatus = result.status;
        let finalPage = c.pageNumber;
        let note = result.note;

        if (options.fixPages && result.status === 'page_mismatch' && result.matchedPage) {
          finalPage = result.matchedPage;
          finalStatus = 'verified';
          totals.pagesFixed += 1;
          note = `Página corregida automáticamente (${c.pageNumber ?? '?'} -> ${result.matchedPage})`;
        }

        partyCounts[finalStatus] += 1;
        totals[finalStatus] += 1;

        await db
          .update(manifestoCommitments)
          .set({
            pageNumber: finalPage,
            quoteVerificationStatus: finalStatus,
            quoteVerificationMeta: {
              matchedPage: result.matchedPage,
              similarity: result.similarity,
              checkedAt,
              ...(note ? { note } : {}),
            },
          })
          .where(eq(manifestoCommitments.id, c.id));
        updated += 1;
      }

      console.log(
        `  ${party.shortName.padEnd(14)} total=${String(commitments.length).padStart(4)} | verified=${partyCounts.verified} | page_mismatch=${partyCounts.page_mismatch} | partial=${partyCounts.partial} | unverified=${partyCounts.unverified}`,
      );
    }

    await db
      .update(ingestionRuns)
      .set({
        status: 'succeeded',
        itemsProcessed: processed,
        itemsUpdated: updated,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));

    console.log(
      `\nVerificación completada (${processed} citas): verified=${totals.verified}, page_mismatch=${totals.page_mismatch}, partial=${totals.partial}, unverified=${totals.unverified}${totals.pagesFixed > 0 ? `, páginas corregidas=${totals.pagesFixed}` : ''}.`,
    );
  } catch (err) {
    await db
      .update(ingestionRuns)
      .set({
        status: 'failed',
        itemsProcessed: processed,
        itemsUpdated: updated,
        errorMessage: err instanceof Error ? err.message : String(err),
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));
    throw err;
  }
}
