import {
  aiReviewQueue,
  db,
  ingestionRuns,
  manifestoCommitments,
  scoreCommitmentRelevance,
} from '@rastropublico/db';
import { and, eq } from 'drizzle-orm';

export async function runScoreCommitments(options: { forceManual?: boolean } = {}): Promise<void> {
  const [run] = await db
    .insert(ingestionRuns)
    .values({
      jobName: 'score-commitments',
      sourceSlug: 'heuristic-v1',
      status: 'running',
    })
    .returning({ id: ingestionRuns.id });

  let processed = 0;
  let updated = 0;

  try {
    const rows = await db
      .select({
        commitment: manifestoCommitments,
        reviewId: aiReviewQueue.id,
        reviewConfidence: aiReviewQueue.confidence,
        reviewPayload: aiReviewQueue.proposedPayload,
      })
      .from(manifestoCommitments)
      .leftJoin(
        aiReviewQueue,
        and(
          eq(aiReviewQueue.targetTable, 'manifesto_commitments'),
          eq(aiReviewQueue.targetId, manifestoCommitments.id),
        ),
      );

    const distribution = { high: 0, medium: 0, low: 0 };

    for (const row of rows) {
      processed += 1;
      const meta = row.commitment.relevanceMeta;
      if (!options.forceManual && meta?.source === 'manual') {
        const lvl = row.commitment.importanceLevel as keyof typeof distribution;
        if (lvl in distribution) distribution[lvl] += 1;
        continue;
      }

      const scored = scoreCommitmentRelevance({
        actionType: row.commitment.actionType,
        policyArea: row.commitment.policyArea,
        summary: row.commitment.summary,
        verbatimQuote: row.commitment.verbatimQuote,
        confidence: row.reviewConfidence,
      });

      distribution[scored.importanceLevel] += 1;

      await db
        .update(manifestoCommitments)
        .set({
          relevanceScore: scored.relevanceScore,
          importanceLevel: scored.importanceLevel,
          relevanceMeta: scored.relevanceMeta,
        })
        .where(eq(manifestoCommitments.id, row.commitment.id));

      if (row.reviewId && row.reviewPayload) {
        await db
          .update(aiReviewQueue)
          .set({
            proposedPayload: {
              ...row.reviewPayload,
              relevanceScore: scored.relevanceScore,
              importanceLevel: scored.importanceLevel,
              relevanceReasons: scored.relevanceMeta.reasons,
            },
          })
          .where(eq(aiReviewQueue.id, row.reviewId));
      }

      updated += 1;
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
      `Scoring completado: ${updated}/${processed} compromisos actualizados (Alta: ${distribution.high}, Media: ${distribution.medium}, Baja: ${distribution.low}).`,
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
