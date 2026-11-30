import fs from 'node:fs/promises';
import path from 'node:path';
import {
  aiReviewQueue,
  db,
  ingestionRuns,
  manifestoCommitments,
  manifestoDocuments,
  parties,
  scoreCommitmentRelevance,
} from '@rastropublico/db';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import {
  ExtractedCommitmentSchema,
  normalizeForDedup,
} from './extract-manifesto.js';

const ImportFileSchema = z.object({
  provider: z.string().default('antigravity'),
  model: z.string().default('antigravity-workflow'),
  parties: z.array(
    z.object({
      partySlug: z.string().min(1),
      commitments: z.array(ExtractedCommitmentSchema),
    }),
  ),
});

export interface ImportCommitmentsOptions {
  filePath: string;
  replaceDrafts?: boolean;
}

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');

async function resolveInputFile(filePath: string): Promise<string> {
  if (path.isAbsolute(filePath)) return filePath;
  const fromCwd = path.resolve(filePath);
  try {
    await fs.access(fromCwd);
    return fromCwd;
  } catch {
    return path.resolve(REPO_ROOT, filePath);
  }
}

export async function runImportCommitments(options: ImportCommitmentsOptions): Promise<void> {
  const resolvedPath = await resolveInputFile(options.filePath);
  const raw = await fs.readFile(resolvedPath, 'utf8');
  const parsed = ImportFileSchema.parse(JSON.parse(raw));

  const [run] = await db
    .insert(ingestionRuns)
    .values({
      jobName: 'import-commitments',
      sourceSlug: `${parsed.provider}/${parsed.model}`,
      status: 'running',
    })
    .returning({ id: ingestionRuns.id });

  let processed = 0;
  let created = 0;

  try {
    const docRows = await db
      .select({
        doc: manifestoDocuments,
        party: parties,
      })
      .from(manifestoDocuments)
      .innerJoin(parties, eq(manifestoDocuments.partyId, parties.id));

    const bySlug = new Map(docRows.map((r) => [r.party.slug, r]));

    for (const entry of parsed.parties) {
      const target = bySlug.get(entry.partySlug);
      if (!target) {
        console.warn(`Aviso: partido "${entry.partySlug}" no encontrado en BD, se omite.`);
        continue;
      }

      const { doc, party } = target;

      if (options.replaceDrafts) {
        const draftRows = await db
          .select({ id: manifestoCommitments.id })
          .from(manifestoCommitments)
          .where(
            and(
              eq(manifestoCommitments.manifestoId, doc.id),
              eq(manifestoCommitments.reviewStatus, 'draft_ai'),
            ),
          );
        const draftIds = draftRows.map((r) => r.id);
        if (draftIds.length > 0) {
          await db.transaction(async (tx) => {
            await tx
              .delete(aiReviewQueue)
              .where(
                and(
                  eq(aiReviewQueue.targetTable, 'manifesto_commitments'),
                  inArray(aiReviewQueue.targetId, draftIds),
                  eq(aiReviewQueue.status, 'pending'),
                ),
              );
            await tx
              .delete(manifestoCommitments)
              .where(inArray(manifestoCommitments.id, draftIds));
          });
          console.log(`  Limpiados ${draftIds.length} borradores previos de ${party.shortName}.`);
        }
      }

      const existingRows = await db
        .select({
          summary: manifestoCommitments.summary,
          verbatimQuote: manifestoCommitments.verbatimQuote,
        })
        .from(manifestoCommitments)
        .where(eq(manifestoCommitments.manifestoId, doc.id));

      const seenKeys = new Set<string>(
        existingRows.flatMap((r) => [
          normalizeForDedup(r.summary),
          normalizeForDedup(r.verbatimQuote),
        ]),
      );

      let nextSeq = existingRows.length + 1;
      const codePrefix = party.slug.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const sorted = [...entry.commitments].sort((a, b) => a.pageNumber - b.pageNumber);
      let partyCreated = 0;

      for (const item of sorted) {
        processed += 1;
        const summaryKey = normalizeForDedup(item.summary);
        const quoteKey = normalizeForDedup(item.verbatimQuote);
        if (seenKeys.has(summaryKey) || seenKeys.has(quoteKey)) continue;
        seenKeys.add(summaryKey);
        seenKeys.add(quoteKey);

        const safePage =
          doc.pageCount && item.pageNumber > doc.pageCount ? doc.pageCount : item.pageNumber;
        const code = `${codePrefix}-29N-${String(nextSeq).padStart(4, '0')}`;
        nextSeq += 1;

        const scored = scoreCommitmentRelevance({
          actionType: item.actionType,
          policyArea: item.policyArea,
          summary: item.summary,
          verbatimQuote: item.verbatimQuote,
          confidence: item.confidence,
        });

        await db.transaction(async (tx) => {
          const [inserted] = await tx
            .insert(manifestoCommitments)
            .values({
              manifestoId: doc.id,
              partyId: party.id,
              code,
              policyArea: item.policyArea,
              actionType: item.actionType,
              summary: item.summary,
              verbatimQuote: item.verbatimQuote,
              pageNumber: safePage,
              fulfillmentStatus: 'pending',
              reviewStatus: 'draft_ai',
              relevanceScore: scored.relevanceScore,
              importanceLevel: scored.importanceLevel,
              relevanceMeta: scored.relevanceMeta,
              embedding: null,
            })
            .returning({ id: manifestoCommitments.id });

          await tx.insert(aiReviewQueue).values({
            taskType: 'manifesto_extraction',
            targetTable: 'manifesto_commitments',
            targetId: inserted.id,
            proposedPayload: {
              code,
              partySlug: party.slug,
              partyShortName: party.shortName,
              manifestoTitle: doc.title,
              policyArea: item.policyArea,
              actionType: item.actionType,
              summary: item.summary,
              verbatimQuote: item.verbatimQuote,
              pageNumber: safePage,
              relevanceScore: scored.relevanceScore,
              importanceLevel: scored.importanceLevel,
              relevanceReasons: scored.relevanceMeta.reasons,
            },
            evidenceCitations: [
              {
                localRelPath: doc.localRelPath,
                officialUrl: doc.officialUrl,
                sha256: doc.sha256,
                pageNumber: safePage,
                verbatimQuote: item.verbatimQuote,
              },
            ],
            provider: parsed.provider,
            model: parsed.model,
            confidence: item.confidence.toFixed(3),
            status: 'pending',
          });
        });

        created += 1;
        partyCreated += 1;
      }

      if (partyCreated > 0) {
        await db
          .update(manifestoDocuments)
          .set({ status: 'extracted' })
          .where(eq(manifestoDocuments.id, doc.id));
      }

      console.log(`  ${party.shortName}: ${partyCreated} compromisos importados.`);
    }

    await db
      .update(ingestionRuns)
      .set({
        status: 'succeeded',
        itemsProcessed: processed,
        itemsCreated: created,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));

    console.log(`\nImportación completada: ${created} compromisos creados (${processed} evaluados).`);
  } catch (err) {
    await db
      .update(ingestionRuns)
      .set({
        status: 'failed',
        itemsProcessed: processed,
        itemsCreated: created,
        errorMessage: err instanceof Error ? err.message : String(err),
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));
    throw err;
  }
}
