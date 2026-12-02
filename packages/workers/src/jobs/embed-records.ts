import {
  db,
  ingestionRuns,
  legalActs,
  manifestoCommitments,
  parties,
} from '@rastropublico/db';
import { and, asc, eq, isNull, ne, or, type SQL } from 'drizzle-orm';
import { createAIProvider, DEFAULT_EMBEDDING_DIMENSIONS, type AIProviderKind } from '../ai/index.js';

export function formatCommitmentEmbeddingText(c: {
  policyArea: string;
  summary: string;
  verbatimQuote: string;
}): string {
  const area = c.policyArea.replace(/_/g, ' ');
  const summary = c.summary.trim();
  const quote = c.verbatimQuote.trim().slice(0, 600);
  return `Compromiso electoral (${area}): ${summary} — "${quote}"`;
}

export function formatLegalActEmbeddingText(act: {
  policyArea?: string | null;
  rank?: string | null;
  department?: string | null;
  epigraph?: string | null;
  title: string;
  summary?: string | null;
}): string {
  const area = (act.policyArea ?? 'otros').replace(/_/g, ' ');
  const headerParts = [`Norma BOE (${area})`, act.rank ?? 'Disposición'];
  if (act.department) headerParts.push(act.department);
  if (act.epigraph) headerParts.push(act.epigraph);
  const tail = act.summary ? ` — ${act.summary.trim().slice(0, 400)}` : '';
  return `${headerParts.join(' · ')}: ${act.title.trim()}${tail}`;
}

export function cosineSimilarity(a: number[] | null | undefined, b: number[] | null | undefined): number {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const av = a[i];
    const bv = b[i];
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return dot / denom;
}

export async function unloadOllamaEmbeddingModelBestEffort(
  baseUrl: string,
  model: string,
): Promise<void> {
  try {
    await fetch(`${baseUrl.replace(/\/$/, '')}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, input: '', keep_alive: 0 }),
    });
  } catch {
    // Non-fatal cleanup
  }
}

export interface EmbedRecordsOptions {
  target?: 'all' | 'commitments' | 'boe';
  allBoe?: boolean;
  partySlug?: string;
  batchSize?: number;
  force?: boolean;
  provider?: AIProviderKind;
  embeddingModel?: string;
  baseUrl?: string;
  dimensions?: number;
  unloadAfter?: boolean;
}

export async function runEmbedRecords(options: EmbedRecordsOptions = {}): Promise<void> {
  const target = options.target ?? 'all';
  const batchSize = Math.min(128, Math.max(1, options.batchSize ?? 32));
  const ai = createAIProvider({
    provider: options.provider,
    embeddingModel: options.embeddingModel,
    baseUrl: options.baseUrl,
    embeddingDimensions: options.dimensions ?? DEFAULT_EMBEDDING_DIMENSIONS,
  });

  const resolvedBaseUrl =
    options.baseUrl ??
    process.env.AI_BASE_URL ??
    (ai.kind === 'ollama' ? 'http://localhost:11434' : null);

  const modelTag = `${ai.kind}:${ai.embeddingModel}:${ai.embeddingDimensions}`;

  const [run] = await db
    .insert(ingestionRuns)
    .values({
      jobName: 'embed-records',
      sourceSlug: `${target}/${modelTag}`,
      status: 'running',
    })
    .returning({ id: ingestionRuns.id });

  let processed = 0;
  let updated = 0;
  const startedMs = performance.now();

  try {
    console.log(
      `Generando embeddings pgvector (${modelTag}, target=${target}, batch=${batchSize}, force=${Boolean(options.force)})...`,
    );

    if (target === 'all' || target === 'commitments') {
      const conditions: SQL[] = [eq(manifestoCommitments.reviewStatus, 'published')];
      if (!options.force) {
        conditions.push(
          or(
            isNull(manifestoCommitments.embedding),
            isNull(manifestoCommitments.embeddingModel),
            ne(manifestoCommitments.embeddingModel, modelTag),
          )!,
        );
      }
      if (options.partySlug) {
        conditions.push(eq(parties.slug, options.partySlug));
      }

      const commitmentRows = await db
        .select({
          id: manifestoCommitments.id,
          policyArea: manifestoCommitments.policyArea,
          summary: manifestoCommitments.summary,
          verbatimQuote: manifestoCommitments.verbatimQuote,
        })
        .from(manifestoCommitments)
        .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
        .where(and(...conditions))
        .orderBy(asc(manifestoCommitments.id));

      console.log(`  Compromisos pendientes de embedding: ${commitmentRows.length}`);

      for (let i = 0; i < commitmentRows.length; i += batchSize) {
        const batch = commitmentRows.slice(i, i + batchSize);
        const texts = batch.map((c) => formatCommitmentEmbeddingText(c));
        const vectors = await ai.embedBatch(texts);

        await db.transaction(async (tx) => {
          for (let j = 0; j < batch.length; j += 1) {
            await tx
              .update(manifestoCommitments)
              .set({
                embedding: vectors[j],
                embeddingModel: modelTag,
              })
              .where(eq(manifestoCommitments.id, batch[j].id));
          }
        });

        processed += batch.length;
        updated += batch.length;

        if ((i / batchSize) % 10 === 0 || i + batch.length >= commitmentRows.length) {
          const elapsedSec = Math.max(0.1, (performance.now() - startedMs) / 1000);
          console.log(
            `    [commitments] ${Math.min(i + batch.length, commitmentRows.length)}/${commitmentRows.length} (${(processed / elapsedSec).toFixed(1)} items/s)`,
          );
        }
      }
    }

    if (target === 'all' || target === 'boe') {
      const conditions: SQL[] = [];
      if (!options.allBoe) {
        conditions.push(eq(legalActs.isRelevant, true));
      }
      if (!options.force) {
        conditions.push(
          or(
            isNull(legalActs.embedding),
            isNull(legalActs.embeddingModel),
            ne(legalActs.embeddingModel, modelTag),
          )!,
        );
      }

      const actRows = await db
        .select({
          id: legalActs.id,
          policyArea: legalActs.policyArea,
          rank: legalActs.rank,
          department: legalActs.department,
          epigraph: legalActs.epigraph,
          title: legalActs.title,
          summary: legalActs.summary,
        })
        .from(legalActs)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(asc(legalActs.id));

      console.log(`  Normas BOE pendientes de embedding: ${actRows.length}`);

      for (let i = 0; i < actRows.length; i += batchSize) {
        const batch = actRows.slice(i, i + batchSize);
        const texts = batch.map((a) => formatLegalActEmbeddingText(a));
        const vectors = await ai.embedBatch(texts);

        await db.transaction(async (tx) => {
          for (let j = 0; j < batch.length; j += 1) {
            await tx
              .update(legalActs)
              .set({
                embedding: vectors[j],
                embeddingModel: modelTag,
              })
              .where(eq(legalActs.id, batch[j].id));
          }
        });

        processed += batch.length;
        updated += batch.length;

        if ((i / batchSize) % 5 === 0 || i + batch.length >= actRows.length) {
          const elapsedSec = Math.max(0.1, (performance.now() - startedMs) / 1000);
          console.log(
            `    [boe] ${Math.min(i + batch.length, actRows.length)}/${actRows.length} (${(processed / elapsedSec).toFixed(1)} items/s)`,
          );
        }
      }
    }

    if (options.unloadAfter && ai.kind === 'ollama' && resolvedBaseUrl) {
      await unloadOllamaEmbeddingModelBestEffort(resolvedBaseUrl, ai.embeddingModel);
    }

    const totalSec = ((performance.now() - startedMs) / 1000).toFixed(1);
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
      `Embeddings completados (${modelTag}): ${updated} registros actualizados en ${totalSec}s.`,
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
