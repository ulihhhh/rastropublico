import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { db, ingestionRuns, manifestoDocuments, parties } from '@rastropublico/db';
import { eq } from 'drizzle-orm';
import { getDocumentProxy } from 'unpdf';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
const ARCHIVE_DIR = path.join(REPO_ROOT, 'docs', 'programas', '2026-11-29');

interface ArchiveEntry {
  partySlug: string;
  partyName: string;
  title: string;
  officialUrl: string | null;
  fallbackPageUrl: string | null;
  localRelPath: string | null;
  sha256: string | null;
  fileSizeBytes: number | null;
  pageCount: number | null;
  status: string;
  downloadedAt: string | null;
}

const PDF_LINK_KEYWORDS = [
  'programa',
  '29n',
  '29-n',
  '2026',
  'generales',
  'congreso',
  'manifest',
  'propuestas',
  'mesures',
  'propostes',
  'egitasmo',
];

const EXCLUDED_PDF_PATTERNS = [
  'legal',
  'privacidad',
  'estatutos',
  'tratamendu',
  'rgpd',
  'gdpr',
  'cookies',
  'aviso',
  'transparencia',
  '2019',
  '2020',
  '2021',
  '2022',
  '2023',
  '2024',
  '2025',
];

export function extractBestPdfUrlFromHtml(html: string, baseUrl: string): string | null {
  const hrefRegex = /href\s*=\s*["']([^"'#]+\.pdf(?:\?[^"']*)?)["']/gi;
  const candidates: Array<{ url: string; score: number }> = [];
  const seen = new Set<string>();

  for (const match of html.matchAll(hrefRegex)) {
    const rawHref = match[1]?.trim();
    if (!rawHref) continue;
    let resolved: string;
    try {
      resolved = new URL(rawHref, baseUrl).toString();
    } catch {
      continue;
    }
    if (seen.has(resolved)) continue;
    seen.add(resolved);

    const lower = resolved.toLowerCase();
    if (EXCLUDED_PDF_PATTERNS.some((bad) => lower.includes(bad))) {
      continue;
    }

    let score = 0;
    for (const kw of PDF_LINK_KEYWORDS) {
      if (lower.includes(kw)) score += 3;
    }
    if (lower.includes('resumen') || lower.includes('infografia')) score -= 1;
    if (lower.includes('completo') || lower.includes('electoral')) score += 4;
    candidates.push({ url: resolved, score });
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] && candidates[0].score > 0 ? candidates[0].url : null;
}

async function discoverPdfUrl(pageUrl: string): Promise<string | null> {
  try {
    const res = await fetch(pageUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(12000),
      headers: {
        'User-Agent': 'RastroPublico/0.1 (Observatorio civico; archivo programas 29-N)',
        Accept: 'text/html,application/xhtml+xml,*/*',
      },
    });
    if (!res.ok) return null;
    const html = await res.text();
    return extractBestPdfUrlFromHtml(html, res.url || pageUrl);
  } catch {
    return null;
  }
}

async function countPdfPages(buf: Buffer): Promise<number | null> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const count = pdf.numPages;
    return Number.isInteger(count) && count > 0 ? count : null;
  } catch {
    return null;
  }
}

export async function runArchiveManifestos(): Promise<void> {
  await fs.mkdir(ARCHIVE_DIR, { recursive: true });

  const [run] = await db
    .insert(ingestionRuns)
    .values({
      jobName: 'archive-manifestos',
      sourceSlug: 'party-official',
      status: 'running',
    })
    .returning({ id: ingestionRuns.id });

  let processed = 0;
  let updated = 0;
  let errors = 0;
  const manifestEntries: ArchiveEntry[] = [];

  try {
    const rows = await db
      .select({
        doc: manifestoDocuments,
        party: parties,
      })
      .from(manifestoDocuments)
      .innerJoin(parties, eq(manifestoDocuments.partyId, parties.id));

    for (const { doc, party } of rows) {
      processed += 1;
      const targetFilename = `${party.slug}-${doc.documentKind}.pdf`;
      const absPath = path.join(ARCHIVE_DIR, targetFilename);
      const relPath = path.relative(REPO_ROOT, absPath);

      let existingBuffer: Buffer | null = null;
      try {
        existingBuffer = await fs.readFile(absPath);
      } catch {
        existingBuffer = null;
      }

      let finalBuffer = existingBuffer;
      let status = doc.status;
      let downloadedAt = doc.downloadedAt;
      let notes = doc.notes;
      let officialUrl = doc.officialUrl;

      if (!finalBuffer && !officialUrl && doc.fallbackPageUrl) {
        const discovered = await discoverPdfUrl(doc.fallbackPageUrl);
        if (discovered) {
          console.log(`PDF detectado en ${party.shortName}: ${discovered}`);
          officialUrl = discovered;
        }
      }

      if (!finalBuffer && officialUrl) {
        console.log(`Descargando ${party.shortName}: ${officialUrl}`);
        try {
          const res = await fetch(officialUrl, {
            redirect: 'follow',
            signal: AbortSignal.timeout(30000),
            headers: {
              'User-Agent': 'RastroPublico/0.1 (Observatorio civico; archivo programas 29-N)',
              Accept: 'application/pdf,*/*',
            },
          });

          if (!res.ok) {
            throw new Error(`HTTP ${res.status} ${res.statusText}`);
          }

          const arrBuf = await res.arrayBuffer();
          const buf = Buffer.from(arrBuf);
          const isPdf = buf.subarray(0, 5).toString('ascii') === '%PDF-';

          if (!isPdf) {
            throw new Error(
              `La respuesta no es un PDF válido (Content-Type: ${res.headers.get('content-type') ?? 'desconocido'})`,
            );
          }

          await fs.writeFile(absPath, buf);
          finalBuffer = buf;
          downloadedAt = new Date();
          status = 'archived';
          updated += 1;
          console.log(`  OK -> ${relPath} (${(buf.length / 1024 / 1024).toFixed(2)} MB)`);
        } catch (err) {
          errors += 1;
          const msg = err instanceof Error ? err.message : String(err);
          status = 'needs_manual_pdf';
          notes = `${doc.notes ?? ''} [Descarga automática fallida: ${msg}]`.trim();
          console.warn(`  Aviso (${party.shortName}): ${msg}`);
        }
      } else if (finalBuffer) {
        status = doc.status === 'extracted' ? 'extracted' : 'archived';
        downloadedAt = downloadedAt ?? new Date();
      }

      let sha256: string | null = doc.sha256;
      let fileSizeBytes: number | null = doc.fileSizeBytes;
      let pageCount: number | null = doc.pageCount;
      let savedRelPath: string | null = doc.localRelPath;

      if (finalBuffer) {
        sha256 = crypto.createHash('sha256').update(finalBuffer).digest('hex');
        fileSizeBytes = finalBuffer.length;
        savedRelPath = relPath;
        if (!pageCount) {
          pageCount = await countPdfPages(finalBuffer);
          if (pageCount) {
            updated += 1;
            console.log(`  Páginas (${party.shortName}): ${pageCount}`);
          }
        }
      }

      await db
        .update(manifestoDocuments)
        .set({
          officialUrl,
          localRelPath: savedRelPath,
          sha256,
          fileSizeBytes,
          pageCount,
          status,
          downloadedAt,
          notes,
        })
        .where(eq(manifestoDocuments.id, doc.id));

      manifestEntries.push({
        partySlug: party.slug,
        partyName: party.shortName,
        title: doc.title,
        officialUrl,
        fallbackPageUrl: doc.fallbackPageUrl,
        localRelPath: savedRelPath,
        sha256,
        fileSizeBytes,
        pageCount,
        status,
        downloadedAt: downloadedAt ? downloadedAt.toISOString() : null,
      });
    }

    const manifestPath = path.join(ARCHIVE_DIR, 'manifest.json');
    await fs.writeFile(
      manifestPath,
      JSON.stringify(
        {
          election: '2026-11-29-generales',
          generatedAt: new Date().toISOString(),
          documents: manifestEntries,
        },
        null,
        2,
      ) + '\n',
    );

    await db
      .update(ingestionRuns)
      .set({
        status: errors > 0 ? 'partial' : 'succeeded',
        itemsProcessed: processed,
        itemsUpdated: updated,
        errorMessage: errors > 0 ? `${errors} descargas requieren revisión o PDF manual` : null,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));

    console.log(`Manifiesto actualizado en ${path.relative(REPO_ROOT, manifestPath)}`);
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
