import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  aiReviewQueue,
  db,
  ingestionRuns,
  manifestoCommitments,
  parties,
  publicStatements,
  statementCommitmentLinks,
} from '@rastropublico/db';
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { createAIProvider, type AIProviderKind } from '../ai/index.js';
import {
  STATEMENT_RELATION_TYPES,
  htmlToPlainText,
  parseTimedTranscript,
  sha256Hex,
  verifyQuoteInTranscript,
  withTimestampUrl,
  type TranscriptSegment,
} from './statements-core.js';

const execFileAsync = promisify(execFile);

export const TRANSCRIPT_CACHE_DIR = path.resolve(import.meta.dirname, '../../../../data/cache/transcripts');

export interface AnalyzeStatementOptions {
  statementId?: number;
  all?: boolean; // contraste de todas las declaraciones sin enlaces (modo contrast-only)
  transcriptFile?: string;
  transcriptUrl?: string;
  youtubeUrl?: string;
  quote?: string; // cita manual a verificar contra la transcripción
  contrastOnly?: boolean;
  useLlm?: boolean;
  provider?: AIProviderKind;
  model?: string;
  embeddingModel?: string;
  baseUrl?: string;
  think?: boolean;
  minSimilarity?: number;
  maxLinks?: number;
  dryRun?: boolean;
}

const CLAIMS_SCHEMA = z.object({
  claims: z
    .array(
      z.object({
        quote: z.string().min(12).max(600),
        topic: z.string().min(3).max(200),
        policyArea: z.string().max(60).optional(),
      }),
    )
    .max(8)
    .default([]),
});

const RELATION_SCHEMA = z.object({
  relationType: z.enum(STATEMENT_RELATION_TYPES),
  rationale: z.string().min(10).max(600),
});

export interface LoadedTranscript {
  segments: TranscriptSegment[];
  sha256: string;
  origin: string;
}

async function fetchTranscriptText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'RastroPublico/0.1 (verificación de citas)', Accept: 'text/html,text/vtt,text/plain,*/*' },
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} al descargar la transcripción`);
  const body = await res.text();
  const type = res.headers.get('content-type') ?? '';
  return /html/i.test(type) || /^\s*<(!doctype|html)/i.test(body) ? htmlToPlainText(body) : body;
}

async function downloadYoutubeSubtitles(url: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rastro-yt-'));
  try {
    await execFileAsync(
      'yt-dlp',
      [
        '--skip-download',
        '--write-subs',
        '--write-auto-subs',
        '--sub-langs',
        'es.*,es',
        '--sub-format',
        'vtt',
        '-o',
        path.join(dir, '%(id)s'),
        url,
      ],
      { timeout: 120000 },
    );
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(
        'yt-dlp no está instalado (brew install yt-dlp). Alternativa: guarda los subtítulos/transcripción en un fichero y usa --transcript-file.',
      );
    }
    throw err;
  }
  const vtt = (await fs.readdir(dir)).find((f) => f.endsWith('.vtt'));
  if (!vtt) throw new Error('El vídeo no tiene subtítulos en español; usa una transcripción externa (--transcript-file).');
  const text = await fs.readFile(path.join(dir, vtt), 'utf8');
  await fs.rm(dir, { recursive: true, force: true });
  return text;
}

export async function loadTranscript(options: AnalyzeStatementOptions): Promise<LoadedTranscript | null> {
  let raw: string | null = null;
  let origin = '';
  if (options.transcriptFile) {
    raw = await fs.readFile(options.transcriptFile, 'utf8');
    origin = `file:${path.basename(options.transcriptFile)}`;
  } else if (options.transcriptUrl) {
    raw = await fetchTranscriptText(options.transcriptUrl);
    origin = options.transcriptUrl;
  } else if (options.youtubeUrl) {
    raw = await downloadYoutubeSubtitles(options.youtubeUrl);
    origin = `youtube:${options.youtubeUrl}`;
  }
  if (raw === null) return null;

  const sha256 = sha256Hex(raw);
  await fs.mkdir(TRANSCRIPT_CACHE_DIR, { recursive: true });
  await fs.writeFile(path.join(TRANSCRIPT_CACHE_DIR, `${sha256}.txt`), raw, 'utf8');
  return { segments: parseTimedTranscript(raw), sha256, origin };
}

function chunkSegments(segments: TranscriptSegment[], maxChars: number, maxChunks: number): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const seg of segments) {
    if (current.length + seg.text.length > maxChars && current) {
      chunks.push(current);
      current = '';
      if (chunks.length >= maxChunks) break;
    }
    current += `${seg.text}\n`;
  }
  if (current && chunks.length < maxChunks) chunks.push(current);
  return chunks;
}

async function nearestCommitments(
  embedding: number[],
  opts: { partyId?: number | null; limit: number; minSimilarity: number },
) {
  const vec = `[${embedding.map((v) => v.toFixed(6)).join(',')}]`;
  const distance = sql<number>`${manifestoCommitments.embedding} <=> ${vec}::vector`;
  const conditions = [
    eq(manifestoCommitments.reviewStatus, 'published'),
    isNotNull(manifestoCommitments.embedding),
  ];
  if (opts.partyId) conditions.push(eq(manifestoCommitments.partyId, opts.partyId));
  const rows = await db
    .select({
      commitmentId: manifestoCommitments.id,
      code: manifestoCommitments.code,
      partyId: manifestoCommitments.partyId,
      summary: manifestoCommitments.summary,
      verbatimQuote: manifestoCommitments.verbatimQuote,
      pageNumber: manifestoCommitments.pageNumber,
      distance,
    })
    .from(manifestoCommitments)
    .where(and(...conditions))
    .orderBy(asc(distance))
    .limit(opts.limit);
  return rows
    .map((r) => ({ ...r, similarity: Math.max(0, Math.min(1, 1 - Number(r.distance))) }))
    .filter((r) => r.similarity >= opts.minSimilarity);
}

type StatementRow = typeof publicStatements.$inferSelect;

/** Embebe la declaración y propone enlaces de contraste con compromisos publicados (nunca toca fulfillment_status). */
export async function contrastStatement(
  stmt: StatementRow,
  options: AnalyzeStatementOptions,
): Promise<{ links: number; queued: number }> {
  const embedProvider = createAIProvider({
    provider: options.provider,
    embeddingModel: options.embeddingModel ?? 'embeddinggemma',
    baseUrl: options.baseUrl,
  });
  const area = stmt.policyArea.replace(/_/g, ' ');
  const text = `Declaración pública (${area}): ${stmt.verbatimQuote ?? stmt.summary}`;
  const embedding = await embedProvider.embed(text);
  const embeddingModel = `${embedProvider.kind}:${embedProvider.embeddingModel}:${embedProvider.embeddingDimensions}`;

  if (!options.dryRun) {
    await db
      .update(publicStatements)
      .set({ embedding, embeddingModel, updatedAt: new Date() })
      .where(eq(publicStatements.id, stmt.id));
  }

  const maxLinks = options.maxLinks ?? 5;
  const minSimilarity = options.minSimilarity ?? 0.42;
  const [overall, ownParty] = await Promise.all([
    nearestCommitments(embedding, { limit: 3, minSimilarity }),
    stmt.partyId
      ? nearestCommitments(embedding, { partyId: stmt.partyId, limit: 3, minSimilarity })
      : Promise.resolve([]),
  ]);
  const merged = new Map<number, (typeof overall)[number]>();
  for (const c of [...ownParty, ...overall]) if (!merged.has(c.commitmentId)) merged.set(c.commitmentId, c);
  const candidates = [...merged.values()].slice(0, maxLinks);

  const partyRows = await db.select({ id: parties.id, slug: parties.slug, shortName: parties.shortName }).from(parties);
  const partyById = new Map(partyRows.map((p) => [p.id, p]));
  const statementParty = stmt.partyId ? partyById.get(stmt.partyId) : null;

  const llm = options.useLlm
    ? createAIProvider({
        provider: options.provider,
        model: options.model,
        baseUrl: options.baseUrl,
        think: options.think ?? false,
      })
    : null;

  let links = 0;
  let queued = 0;
  for (const c of candidates) {
    const commitmentParty = partyById.get(c.partyId);
    let relationType: (typeof STATEMENT_RELATION_TYPES)[number] = 'contextual';
    let rationale = `Similitud semántica ${(c.similarity * 100).toFixed(1)} % entre la declaración y el compromiso ${c.code} de ${commitmentParty?.shortName ?? 'otro partido'}. Pendiente de lectura humana: no implica cumplimiento ni incumplimiento.`;

    if (llm) {
      try {
        const verdict = await llm.generateStructured({
          system:
            'Eres un analista político neutral para Rastro Público. Comparas UNA declaración pública con UN compromiso electoral del 29-N. Responde solo en JSON. Definiciones: reaffirms = ratifica el compromiso; softens = lo matiza, condiciona o rebaja; contradicts_rhetoric = dice lo contrario o lo descarta; clarifies = precisa método o plazo sin cambiar el fondo; contextual = mismo tema sin posición clara. Si dudas, usa contextual. No emitas juicios sobre el cumplimiento legal.',
          prompt: `Declaración (${stmt.speaker}, ${statementParty?.shortName ?? 'sin partido'}, ${stmt.eventDate.toISOString().slice(0, 10)}):\n«${stmt.verbatimQuote ?? stmt.summary}»\n\nCompromiso ${c.code} (${commitmentParty?.shortName ?? ''}, p. ${c.pageNumber ?? '?'}):\nResumen: ${c.summary}\nCita del programa: «${c.verbatimQuote}»`,
          schema: RELATION_SCHEMA,
        });
        relationType = verdict.relationType;
        rationale = verdict.rationale;
      } catch (err) {
        console.warn(`  Aviso: LLM no disponible para ${c.code}, se mantiene 'contextual':`, (err as Error).message);
      }
    }

    if (options.dryRun) {
      console.log(
        `  [dry-run] #${stmt.id} ↔ ${commitmentParty?.shortName}/${c.code} sim=${c.similarity.toFixed(3)} ${relationType}`,
      );
      continue;
    }

    const inserted = await db
      .insert(statementCommitmentLinks)
      .values({
        statementId: stmt.id,
        commitmentId: c.commitmentId,
        relationType,
        score: c.similarity.toFixed(3),
        rationale,
        analysisProvider: llm?.kind ?? 'semantic',
        analysisModel: llm?.model ?? embeddingModel,
        reviewStatus: 'draft_ai',
      })
      .onConflictDoNothing()
      .returning({ id: statementCommitmentLinks.id });
    if (inserted.length === 0) continue;
    links += 1;

    await db.insert(aiReviewQueue).values({
      taskType: 'statement_contrast',
      targetTable: 'statement_commitment_links',
      targetId: inserted[0].id,
      proposedPayload: {
        statementId: stmt.id,
        speaker: stmt.speaker,
        speakerRole: stmt.speakerRole,
        partyShortName: statementParty?.shortName ?? null,
        statementTitle: stmt.title,
        statementSummary: stmt.summary,
        verbatimQuote: stmt.verbatimQuote,
        quoteVerificationStatus: stmt.quoteVerificationStatus,
        verificationTier: stmt.verificationTier,
        eventDate: stmt.eventDate.toISOString(),
        canonicalUrl: stmt.canonicalUrl,
        mediaUrl: stmt.mediaUrl,
        commitmentId: c.commitmentId,
        commitmentCode: c.code,
        commitmentPartyShortName: commitmentParty?.shortName ?? null,
        commitmentSummary: c.summary,
        commitmentQuote: c.verbatimQuote,
        commitmentPage: c.pageNumber,
        relationType,
        rationale,
        similarity: Number(c.similarity.toFixed(3)),
        policyArea: stmt.policyArea,
      },
      evidenceCitations: [
        {
          source: stmt.sourceName ?? 'Declaración pública',
          url: stmt.mediaUrl ?? stmt.canonicalUrl,
          verificationTier: stmt.verificationTier,
          quoteVerificationStatus: stmt.quoteVerificationStatus,
        },
        { source: `Programa ${commitmentParty?.shortName ?? ''} 29-N`, page: c.pageNumber, code: c.code },
      ],
      provider: llm?.kind ?? 'semantic',
      model: llm?.model ?? embeddingModel,
      confidence: c.similarity.toFixed(3),
      status: 'pending',
    });
    queued += 1;
  }
  return { links, queued };
}

async function extractClaims(
  segments: TranscriptSegment[],
  stmt: StatementRow,
  options: AnalyzeStatementOptions,
): Promise<Array<{ quote: string; topic: string; policyArea?: string }>> {
  const llm = createAIProvider({
    provider: options.provider,
    model: options.model,
    baseUrl: options.baseUrl,
    think: options.think ?? false,
  });
  const claims: Array<{ quote: string; topic: string; policyArea?: string }> = [];
  for (const chunk of chunkSegments(segments, 12000, 4)) {
    const res = await llm.generateStructured({
      system:
        'Eres un analista documental neutral para Rastro Público (España). De la transcripción extrae como máximo 5 afirmaciones PROGRAMÁTICAS concretas del orador (medidas, líneas rojas, plazos, compromisos de política pública). Cada "quote" debe ser una copia EXACTA y contigua de la transcripción, sin resumir ni corregir. Ignora saludos, ataques personales y relleno. Responde solo en JSON.',
      prompt: `Orador: ${stmt.speaker}${stmt.speakerRole ? ` (${stmt.speakerRole})` : ''}\nActo: ${stmt.title}\n\nTRANSCRIPCIÓN:\n${chunk}`,
      schema: CLAIMS_SCHEMA,
    });
    claims.push(...res.claims);
  }
  return claims;
}

export async function runAnalyzeStatement(options: AnalyzeStatementOptions): Promise<void> {
  const [run] = await db
    .insert(ingestionRuns)
    .values({
      jobName: 'analyze-statement',
      sourceSlug: options.statementId ? `statement:${options.statementId}` : 'all',
      status: 'running',
    })
    .returning({ id: ingestionRuns.id });

  let processed = 0;
  let created = 0;
  try {
    // Modo masivo: contraste semántico de todas las declaraciones aún sin enlaces
    if (options.all || options.contrastOnly) {
      const rows = options.statementId
        ? await db.select().from(publicStatements).where(eq(publicStatements.id, options.statementId))
        : await db
            .select({ s: publicStatements })
            .from(publicStatements)
            .leftJoin(statementCommitmentLinks, eq(statementCommitmentLinks.statementId, publicStatements.id))
            .where(and(isNull(statementCommitmentLinks.id), sql`${publicStatements.reviewStatus} <> 'rejected'`))
            .then((r) => r.map((x) => x.s));
      console.log(`Contraste semántico de ${rows.length} declaración(es)...`);
      for (const stmt of rows) {
        const { links } = await contrastStatement(stmt, options);
        processed += 1;
        created += links;
        console.log(`  #${stmt.id} ${stmt.speaker}: ${links} enlace(s) propuesto(s)`);
      }
    } else {
      if (!options.statementId) throw new Error('Indica --statement=<id> (o --all para contraste masivo).');
      const [stmt] = await db.select().from(publicStatements).where(eq(publicStatements.id, options.statementId));
      if (!stmt) throw new Error(`Declaración #${options.statementId} no encontrada.`);

      const transcript = await loadTranscript(options);
      if (!transcript) throw new Error('Falta transcripción: --transcript-file, --transcript-url o --youtube (o usa --contrast-only).');

      type Verified = { quote: string; status: 'verified' | 'partial'; similarity: number; timestampSec: number | null; policyArea?: string };
      const verified: Verified[] = [];
      let discarded = 0;

      const candidateQuotes: Array<{ quote: string; policyArea?: string }> = options.quote
        ? [{ quote: options.quote }]
        : options.useLlm
          ? await extractClaims(transcript.segments, stmt, options)
          : [];
      if (candidateQuotes.length === 0 && !options.quote && !options.useLlm) {
        throw new Error('Indica --quote="..." para verificar una cita concreta o --use-llm para extraer afirmaciones.');
      }
      for (const c of candidateQuotes) {
        const v = verifyQuoteInTranscript(c.quote, transcript.segments);
        if (v.status === 'unverified') {
          discarded += 1;
          console.log(`  ✗ descartada (no literal en la transcripción, sim=${v.similarity}): «${c.quote.slice(0, 80)}…»`);
          continue;
        }
        verified.push({ quote: c.quote, status: v.status, similarity: v.similarity, timestampSec: v.timestampSec, policyArea: c.policyArea });
      }
      console.log(`Citas verificadas: ${verified.length} · descartadas: ${discarded}`);

      const mediaBase = options.youtubeUrl ?? stmt.mediaUrl ?? stmt.canonicalUrl ?? null;
      for (const [i, v] of verified.entries()) {
        const patch = {
          verbatimQuote: v.quote,
          quoteVerificationStatus: v.status,
          quoteVerificationMeta: {
            similarity: v.similarity,
            checkedAt: new Date().toISOString(),
            transcriptSha256: transcript.sha256,
            note: `Verificada contra ${transcript.origin}`,
          },
          mediaUrl: mediaBase ? withTimestampUrl(mediaBase, v.timestampSec) : null,
          mediaTimestampSec: v.timestampSec,
          transcriptSha256: transcript.sha256,
          updatedAt: new Date(),
        };
        let target: StatementRow = stmt;
        if (!options.dryRun) {
          if (i === 0) {
            [target] = await db.update(publicStatements).set(patch).where(eq(publicStatements.id, stmt.id)).returning();
          } else {
            [target] = await db
              .insert(publicStatements)
              .values({
                ...stmt,
                id: undefined,
                ...patch,
                summary: v.quote.length > 200 ? `${v.quote.slice(0, 197)}…` : v.quote,
                policyArea: v.policyArea ?? stmt.policyArea,
                embedding: null,
                embeddingModel: null,
                createdAt: undefined,
              })
              .returning();
          }
        } else {
          target = { ...stmt, ...patch } as StatementRow;
        }
        const { links } = await contrastStatement(target, options);
        processed += 1;
        created += links;
        console.log(
          `  ✓ #${target.id} [${v.status}${v.timestampSec !== null ? ` @${v.timestampSec}s` : ''}] ${links} enlace(s) de contraste`,
        );
      }
    }

    await db
      .update(ingestionRuns)
      .set({ status: 'succeeded', itemsProcessed: processed, itemsCreated: created, finishedAt: new Date() })
      .where(eq(ingestionRuns.id, run.id));
    console.log(`analyze-statement completado: ${processed} declaración(es), ${created} enlace(s) en cola de curación.`);
  } catch (err) {
    await db
      .update(ingestionRuns)
      .set({ status: 'failed', errorMessage: (err as Error).message, finishedAt: new Date() })
      .where(eq(ingestionRuns.id, run.id));
    throw err;
  }
}
