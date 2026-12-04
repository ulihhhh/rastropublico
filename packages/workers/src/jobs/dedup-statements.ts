import {
  aiReviewQueue,
  db,
  ingestionRuns,
  parties,
  publicStatements,
  sources,
  statementCommitmentLinks,
  type CaseEventAdditionalSource,
} from '@rastropublico/db';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import {
  classifyStatementCandidate,
  isSameEventCluster,
  mergeAdditionalSources,
  sourceTrustRank,
  stripHeadlinePublisher,
} from './statements-core.js';

export interface DedupStatementsOptions {
  dryRun?: boolean;
}

type StatementRow = typeof publicStatements.$inferSelect;

/**
 * 1) Reclasifica orador y partido en entradas `rss_radar` usando el sujeto que aparece primero en el titular.
 * 2) Agrupa duplicados temáticos en `additional_sources` priorizando siempre la fuente de mayor confianza
 *    (institucional > partido > agencia > medio; URL verificada > redirect > pendiente) y conservando
 *    íntegramente cualquier contraste ya aprobado en `statement_commitment_links`.
 */
export async function runDedupStatements(options: DedupStatementsOptions = {}): Promise<{
  speakerFixed: number;
  clustersMerged: number;
  rowsAbsorbed: number;
}> {
  const [run] = await db
    .insert(ingestionRuns)
    .values({ jobName: 'dedup-statements', sourceSlug: options.dryRun ? 'dry-run' : 'live', status: 'running' })
    .returning({ id: ingestionRuns.id });

  let speakerFixed = 0;
  let clustersMerged = 0;
  let rowsAbsorbed = 0;

  try {
    const [partyRows, sourceRows] = await Promise.all([
      db.select({ id: parties.id, slug: parties.slug }).from(parties),
      db.select({ id: sources.id, slug: sources.slug }).from(sources),
    ]);
    const partyIdBySlug = new Map(partyRows.map((p) => [p.slug, p.id]));
    const sourceSlugById = new Map(sourceRows.map((s) => [s.id, s.slug]));

    const rows = await db
      .select()
      .from(publicStatements)
      .where(sql`${publicStatements.reviewStatus} <> 'rejected'`)
      .orderBy(asc(publicStatements.eventDate), asc(publicStatements.id));

    // Paso 1: corregir speaker / partyId en filas rss_radar con atribución incorrecta
    for (const row of rows) {
      if (row.intakeOrigin !== 'rss_radar') continue;
      const cls = classifyStatementCandidate({ title: row.title, summary: row.summary });
      const nextSpeaker = cls.speaker ?? row.speaker;
      const nextRole = cls.speaker ? cls.speakerRole : row.speakerRole;
      const nextPartyId = cls.partySlug ? (partyIdBySlug.get(cls.partySlug) ?? row.partyId) : row.partyId;

      if (nextSpeaker !== row.speaker || nextPartyId !== row.partyId) {
        console.log(
          `  [speaker] #${row.id}: "${row.speaker}" (party=${row.partyId}) → "${nextSpeaker}" (party=${nextPartyId}) | ${row.title.slice(0, 65)}`,
        );
        if (!options.dryRun) {
          await db
            .update(publicStatements)
            .set({
              speaker: nextSpeaker,
              speakerRole: nextRole,
              partyId: nextPartyId,
              updatedAt: new Date(),
            })
            .where(eq(publicStatements.id, row.id));
        }
        row.speaker = nextSpeaker;
        row.speakerRole = nextRole;
        row.partyId = nextPartyId;
        speakerFixed += 1;
      }
    }

    // Paso 2: agrupar duplicados temáticos en clústeres
    const clusters: StatementRow[][] = [];
    for (const row of rows) {
      const targetCluster = clusters.find((cluster) =>
        cluster.some((member) => isSameEventCluster(member, row)),
      );
      if (targetCluster) targetCluster.push(row);
      else clusters.push([row]);
    }

    // Cargar conteo de enlaces aprobados para desempate informativo
    const linkAgg = await db
      .select({
        statementId: statementCommitmentLinks.statementId,
        approved: sql<number>`count(*) FILTER (WHERE ${statementCommitmentLinks.reviewStatus} = 'approved')::int`,
      })
      .from(statementCommitmentLinks)
      .groupBy(statementCommitmentLinks.statementId);
    const approvedLinksById = new Map(linkAgg.map((r) => [r.statementId, r.approved]));

    for (const cluster of clusters) {
      if (cluster.length < 2) continue;

      // Ordenar por mayor confianza de fuente (tier + urlStatus); en empate, preferir la que tenga
      // enlaces aprobados, luego `published`, luego menor id.
      const sorted = [...cluster].sort((a, b) => {
        const rankDiff =
          sourceTrustRank(b.verificationTier, b.urlStatus) -
          sourceTrustRank(a.verificationTier, a.urlStatus);
        if (rankDiff !== 0) return rankDiff;
        const appDiff = (approvedLinksById.get(b.id) ?? 0) - (approvedLinksById.get(a.id) ?? 0);
        if (appDiff !== 0) return appDiff;
        if (a.reviewStatus !== b.reviewStatus) {
          return a.reviewStatus === 'published' ? -1 : 1;
        }
        return a.id - b.id;
      });

      const winner = sorted[0];
      const absorbed = sorted.slice(1);
      const absorbedIds = absorbed.map((r) => r.id);

      const extraSources: CaseEventAdditionalSource[] = [];
      for (const ab of absorbed) {
        if (ab.canonicalUrl) {
          extraSources.push({
            name: ab.sourceName ?? 'Fuente adicional',
            sourceSlug: ab.sourceId ? (sourceSlugById.get(ab.sourceId) ?? null) : null,
            url: ab.canonicalUrl,
            publishedAt: ab.eventDate.toISOString().slice(0, 10),
            angle: stripHeadlinePublisher(ab.title).slice(0, 160),
          });
        }
        if (Array.isArray(ab.additionalSources)) {
          extraSources.push(...ab.additionalSources);
        }
      }

      const mergedAdditional = mergeAdditionalSources(
        winner.additionalSources ?? [],
        extraSources,
        winner.canonicalUrl,
      );

      // Enriquecer la fila ganadora si alguna absorbida aporta cita, resumen más rico o mejor speaker
      const bestQuoteRow =
        winner.verbatimQuote
          ? winner
          : absorbed.find((r) => Boolean(r.verbatimQuote)) ?? null;
      const bestSummary =
        winner.summary.length >= 90
          ? winner.summary
          : ([winner, ...absorbed].sort((a, b) => b.summary.length - a.summary.length)[0]?.summary ??
            winner.summary);
      const bestSpeakerRow =
        winner.speaker !== 'Por identificar'
          ? winner
          : absorbed.find((r) => r.speaker !== 'Por identificar') ?? winner;
      const bestArea =
        winner.policyArea !== 'otros'
          ? winner.policyArea
          : absorbed.find((r) => r.policyArea !== 'otros')?.policyArea ?? winner.policyArea;
      const anyPublished =
        winner.reviewStatus === 'published' || absorbed.some((r) => r.reviewStatus === 'published');
      const nextReviewStatus =
        anyPublished && winner.urlStatus !== 'pending_url' ? 'published' : winner.reviewStatus;

      console.log(
        `  [merge] gana #${winner.id} (${winner.verificationTier}/${winner.urlStatus}: "${winner.title.slice(0, 58)}") ← absorbe [${absorbedIds.map((id) => `#${id}`).join(', ')}] (+${mergedAdditional.length} fuentes adicionales)`,
      );

      if (!options.dryRun) {
        await db.transaction(async (tx) => {
          // 1) Transferir statement_commitment_links de las filas absorbidas a la ganadora sin duplicar
          const existingWinnerLinks = await tx
            .select({ commitmentId: statementCommitmentLinks.commitmentId })
            .from(statementCommitmentLinks)
            .where(eq(statementCommitmentLinks.statementId, winner.id));
          const winnerCommitments = new Set(existingWinnerLinks.map((l) => l.commitmentId));

          const absorbedLinks = await tx
            .select()
            .from(statementCommitmentLinks)
            .where(inArray(statementCommitmentLinks.statementId, absorbedIds));

          for (const lk of absorbedLinks) {
            if (winnerCommitments.has(lk.commitmentId)) {
              // Ya existe enlace a ese compromiso en la ganadora; el borrado en cascada limpia el duplicado
              continue;
            }
            winnerCommitments.add(lk.commitmentId);
            await tx
              .update(statementCommitmentLinks)
              .set({ statementId: winner.id })
              .where(eq(statementCommitmentLinks.id, lk.id));

            // Actualizar statementId en el payload de ai_review_queue si existe
            await tx.execute(
              sql`UPDATE ai_review_queue
                  SET proposed_payload = jsonb_set(proposed_payload, '{statementId}', to_jsonb(${winner.id}::int))
                  WHERE target_table = 'statement_commitment_links' AND target_id = ${lk.id}`,
            );
          }

          // 2) Actualizar la fila ganadora con las fuentes agrupadas y metadatos combinados
          await tx
            .update(publicStatements)
            .set({
              speaker: bestSpeakerRow.speaker,
              speakerRole: winner.speakerRole ?? bestSpeakerRow.speakerRole,
              partyId: winner.partyId ?? bestSpeakerRow.partyId,
              policyArea: bestArea,
              summary: bestSummary,
              verbatimQuote: bestQuoteRow?.verbatimQuote ?? winner.verbatimQuote,
              quoteVerificationStatus:
                winner.verbatimQuote
                  ? winner.quoteVerificationStatus
                  : (bestQuoteRow?.quoteVerificationStatus ?? winner.quoteVerificationStatus),
              additionalSources: mergedAdditional,
              reviewStatus: nextReviewStatus,
              updatedAt: new Date(),
            })
            .where(eq(publicStatements.id, winner.id));

          // 3) Eliminar los duplicados absorbidos (sus links redundantes caen por ON DELETE CASCADE)
          await tx
            .delete(publicStatements)
            .where(inArray(publicStatements.id, absorbedIds));
        });
      }

      clustersMerged += 1;
      rowsAbsorbed += absorbed.length;
    }

    await db
      .update(ingestionRuns)
      .set({
        status: 'succeeded',
        itemsProcessed: rows.length,
        itemsUpdated: options.dryRun ? 0 : speakerFixed + clustersMerged,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));

    console.log(
      `dedup-statements completado${options.dryRun ? ' (dry-run)' : ''}: ${speakerFixed} orador(es) corregido(s), ${clustersMerged} clúster(es) fusionado(s), ${rowsAbsorbed} duplicado(s) agrupado(s) en additional_sources.`,
    );
    return { speakerFixed, clustersMerged, rowsAbsorbed };
  } catch (err) {
    await db
      .update(ingestionRuns)
      .set({ status: 'failed', errorMessage: (err as Error).message, finishedAt: new Date() })
      .where(eq(ingestionRuns.id, run.id));
    throw err;
  }
}
