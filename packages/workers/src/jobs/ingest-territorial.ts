import fs from 'node:fs/promises';
import path from 'node:path';
import { desc, eq } from 'drizzle-orm';
import {
  constitutionalCases,
  db,
  ingestionRuns,
  legalActs,
  sources,
} from '@rastropublico/db';
import {
  parseConstitutionalCaseFromBoeAct,
  parseConstitutionalCasesJson,
  type ParsedConstitutionalCase,
} from './territorial-core.js';

async function getTcSourceId(): Promise<number | null> {
  const [row] = await db
    .select({ id: sources.id })
    .from(sources)
    .where(eq(sources.slug, 'tribunal-constitucional'))
    .limit(1);
  return row?.id ?? null;
}

async function upsertConstitutionalCases(
  items: ParsedConstitutionalCase[],
  dryRun: boolean,
): Promise<number> {
  if (dryRun) return items.length;
  const sourceId = await getTcSourceId();
  let count = 0;

  for (const item of items) {
    await db
      .insert(constitutionalCases)
      .values({
        externalId: item.externalId,
        caseNumber: item.caseNumber,
        caseKind: item.caseKind,
        title: item.title,
        appellant: item.appellant,
        respondent: item.respondent,
        autonomousCommunity: item.autonomousCommunity,
        challengedNorm: item.challengedNorm,
        legalActId: item.legalActId,
        policyArea: item.policyArea,
        status: item.status,
        suspensionApplied: item.suspensionApplied,
        filedAt: item.filedAt,
        resolvedAt: item.resolvedAt,
        decisionSummary: item.decisionSummary,
        sourceId,
        sourceUrl: item.sourceUrl,
        rawSha256: item.rawSha256,
      })
      .onConflictDoUpdate({
        target: constitutionalCases.externalId,
        set: {
          caseNumber: item.caseNumber,
          caseKind: item.caseKind,
          title: item.title,
          appellant: item.appellant,
          respondent: item.respondent,
          autonomousCommunity: item.autonomousCommunity,
          status: item.status,
          suspensionApplied: item.suspensionApplied,
          resolvedAt: item.resolvedAt,
          decisionSummary: item.decisionSummary,
          updatedAt: new Date(),
        },
      });
    count += 1;
  }
  return count;
}

// Extrae automáticamente recursos y conflictos del Tribunal Constitucional publicados en el BOE (coste 0 €)
export async function runIngestTcFromBoe(options: { dryRun?: boolean } = {}) {
  const dryRun = options.dryRun === true;
  const [run] = dryRun
    ? [{ id: 0 }]
    : await db
        .insert(ingestionRuns)
        .values({ jobName: 'ingest-tc', sourceSlug: 'tribunal-constitucional', status: 'running' })
        .returning({ id: ingestionRuns.id });

  try {
    const acts = await db
      .select({
        id: legalActs.id,
        boeId: legalActs.boeId,
        title: legalActs.title,
        department: legalActs.department,
        summary: legalActs.summary,
        publishedAt: legalActs.publishedAt,
        sourceUrl: legalActs.sourceUrl,
      })
      .from(legalActs)
      .orderBy(desc(legalActs.publishedAt));

    const parsed: ParsedConstitutionalCase[] = [];
    for (const act of acts) {
      const c = parseConstitutionalCaseFromBoeAct(act);
      if (c) parsed.push(c);
    }

    const upserted = await upsertConstitutionalCases(parsed, dryRun);
    console.log(
      `[ingest-tc${dryRun ? ' DRY-RUN' : ''}] Escaneadas ${acts.length} normas del BOE → ${upserted} recursos/conflictos del Tribunal Constitucional registrados.`,
    );

    if (!dryRun && run.id) {
      await db
        .update(ingestionRuns)
        .set({
          status: 'succeeded',
          itemsProcessed: acts.length,
          itemsCreated: upserted,
          finishedAt: new Date(),
        })
        .where(eq(ingestionRuns.id, run.id));
    }
  } catch (err) {
    if (!dryRun && run.id) {
      await db
        .update(ingestionRuns)
        .set({ status: 'failed', errorMessage: (err as Error).message, finishedAt: new Date() })
        .where(eq(ingestionRuns.id, run.id));
    }
    throw err;
  }
}

export async function runImportTerritorial(options: { filePath: string; dryRun?: boolean }) {
  const absPath = path.resolve(process.cwd(), options.filePath);
  const raw = JSON.parse(await fs.readFile(absPath, 'utf8'));
  const parsed = parseConstitutionalCasesJson(raw);
  const upserted = await upsertConstitutionalCases(parsed, options.dryRun === true);
  console.log(
    `[import-territorial${options.dryRun ? ' DRY-RUN' : ''}] ${path.basename(absPath)}: ${upserted} recursos/conflictos TC importados.`,
  );
}
