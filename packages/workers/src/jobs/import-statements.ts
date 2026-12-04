import fs from 'node:fs/promises';
import path from 'node:path';
import { db, ingestionRuns, parties, publicStatements, sources } from '@rastropublico/db';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { createAIProvider, type AIProviderKind } from '../ai/index.js';
import { tierForSourceType } from './statements-core.js';

const STATEMENT_SCHEMA = z.object({
  speaker: z.string().min(2).max(160),
  speakerRole: z.string().max(200).nullish(),
  partySlug: z.string().nullish(),
  statementKind: z
    .enum(['press_conference', 'interview', 'official_note', 'parliamentary_press', 'speech'])
    .default('press_conference'),
  eventDate: z.string().min(8),
  title: z.string().min(4).max(360),
  summary: z.string().min(10).max(900),
  verbatimQuote: z.string().max(600).nullish(),
  policyArea: z.string().max(60).default('otros'),
  canonicalUrl: z.string().url().nullish(),
  sourceSlug: z.string().nullish(),
  sourceName: z.string().nullish(),
  additionalSources: z
    .array(
      z.object({
        name: z.string(),
        sourceSlug: z.string().nullish(),
        url: z.string().url(),
        publishedAt: z.string().nullish(),
        angle: z.string().nullish(),
      }),
    )
    .default([]),
});

const DOSSIER_SCHEMA = z.object({
  meta: z.record(z.unknown()).optional(),
  statements: z.array(STATEMENT_SCHEMA).min(1),
});

export interface ImportStatementsOptions {
  filePath: string;
  publish?: boolean;
  skipEmbeddings?: boolean;
  provider?: AIProviderKind;
  embeddingModel?: string;
  baseUrl?: string;
}

/**
 * Importa un dossier JSON de declaraciones (p. ej. el barrido semanal). Todo entra como `draft_ai`
 * salvo `--publish`; las citas aportadas sin transcripción primaria quedan en `unverified` y las
 * declaraciones sin URL verificada en `pending_url` hasta que un humano localice la fuente primaria.
 */
const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../');

async function resolveInputPath(filePath: string): Promise<string> {
  if (path.isAbsolute(filePath)) return filePath;
  const fromCwd = path.resolve(filePath);
  try {
    await fs.access(fromCwd);
    return fromCwd;
  } catch {
    return path.resolve(REPO_ROOT, filePath);
  }
}

export async function runImportStatements(options: ImportStatementsOptions): Promise<void> {
  const resolvedPath = await resolveInputPath(options.filePath);
  const raw = JSON.parse(await fs.readFile(resolvedPath, 'utf8'));
  const dossier = DOSSIER_SCHEMA.parse(raw);

  const [run] = await db
    .insert(ingestionRuns)
    .values({ jobName: 'import-statements', sourceSlug: path.basename(options.filePath), status: 'running' })
    .returning({ id: ingestionRuns.id });

  let created = 0;
  let skipped = 0;
  try {
    const partyRows = await db.select({ id: parties.id, slug: parties.slug }).from(parties);
    const partyIdBySlug = new Map(partyRows.map((p) => [p.slug, p.id]));
    const sourceRows = await db.select().from(sources);
    const sourceBySlug = new Map(sourceRows.map((s) => [s.slug, s]));

    const embedder = options.skipEmbeddings
      ? null
      : createAIProvider({
          provider: options.provider,
          embeddingModel: options.embeddingModel ?? 'embeddinggemma',
          baseUrl: options.baseUrl,
        });

    for (const s of dossier.statements) {
      const eventDate = new Date(s.eventDate);
      if (Number.isNaN(eventDate.getTime())) throw new Error(`Fecha inválida en «${s.title}»`);

      const [dup] = await db
        .select({ id: publicStatements.id })
        .from(publicStatements)
        .where(
          and(
            eq(publicStatements.speaker, s.speaker),
            eq(publicStatements.title, s.title),
            sql`${publicStatements.eventDate}::date = ${eventDate.toISOString().slice(0, 10)}::date`,
          ),
        )
        .limit(1);
      if (dup) {
        skipped += 1;
        continue;
      }

      const source = s.sourceSlug ? sourceBySlug.get(s.sourceSlug) : undefined;
      if (s.sourceSlug && !source) throw new Error(`sourceSlug desconocido: ${s.sourceSlug}`);

      let embedding: number[] | null = null;
      let embeddingModel: string | null = null;
      if (embedder) {
        embedding = await embedder.embed(`Declaración pública (${s.policyArea.replace(/_/g, ' ')}): ${s.verbatimQuote ?? s.summary}`);
        embeddingModel = `${embedder.kind}:${embedder.embeddingModel}:${embedder.embeddingDimensions}`;
      }

      await db.insert(publicStatements).values({
        speaker: s.speaker,
        speakerRole: s.speakerRole ?? null,
        partyId: s.partySlug ? (partyIdBySlug.get(s.partySlug) ?? null) : null,
        statementKind: s.statementKind,
        // Sin URL localizada no hay fuente primaria comprobada: nunca se eleva por encima de media_report.
        verificationTier: s.canonicalUrl ? tierForSourceType(source?.sourceType) : 'media_report',
        eventDate,
        title: s.title,
        summary: s.summary,
        verbatimQuote: s.verbatimQuote ?? null,
        quoteVerificationStatus: s.verbatimQuote ? 'unverified' : 'no_quote',
        policyArea: s.policyArea,
        canonicalUrl: s.canonicalUrl ?? null,
        urlStatus: s.canonicalUrl ? 'verified' : 'pending_url',
        sourceId: source?.id ?? null,
        sourceName: source?.name ?? s.sourceName ?? null,
        additionalSources: s.additionalSources.map((a) => ({
          name: a.name,
          sourceSlug: a.sourceSlug ?? null,
          url: a.url,
          publishedAt: a.publishedAt ?? null,
          angle: a.angle ?? null,
        })),
        reviewStatus: options.publish ? 'published' : 'draft_ai',
        intakeOrigin: 'search_sweep',
        embedding,
        embeddingModel,
      });
      created += 1;
    }

    await db
      .update(ingestionRuns)
      .set({
        status: 'succeeded',
        itemsProcessed: dossier.statements.length,
        itemsCreated: created,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));
    console.log(`import-statements: ${created} nueva(s), ${skipped} ya existente(s) (${options.publish ? 'published' : 'draft_ai'}).`);
  } catch (err) {
    await db
      .update(ingestionRuns)
      .set({ status: 'failed', errorMessage: (err as Error).message, finishedAt: new Date() })
      .where(eq(ingestionRuns.id, run.id));
    throw err;
  }
}
