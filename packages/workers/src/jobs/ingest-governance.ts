import fs from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import {
  auditReports,
  cnmvFilings,
  conflictResolutions,
  db,
  ingestionRuns,
  organizations,
  parties,
  sources,
} from '@rastropublico/db';
import {
  classifyAuditScope,
  detectIrregularitiesFlag,
  parseAuditReportsRssXml,
  parseCnmvRssXml,
  parseOciResolutionsJson,
  type ParsedAuditReport,
  type ParsedCnmvFiling,
  type ParsedConflictResolution,
} from './governance-core.js';
import { normalizeOrganizationName } from './procurement-core.js';
import { parseSpanishDate, sha256Text } from './parliament-core.js';

const USER_AGENT =
  'RastroPublico/0.4 (+https://github.com/ulihhhh/rastropublico; civic governance observatory)';

const LIVE_RSS_FEEDS: Array<{
  kind: 'cnmv' | 'airef' | 'tribunal_cuentas';
  url: string;
}> = [
  { kind: 'airef', url: 'https://www.airef.es/es/feed/' },
  { kind: 'cnmv', url: 'https://www.cnmv.es/portal/rss/ultimasnoticias.ashx' },
];

async function fetchRssWithTimeout(url: string, timeoutMs = 20_000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/rss+xml, application/xml, text/xml' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} en ${url}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function loadGovernanceLookups() {
  const [srcRows, orgRows, partyRows] = await Promise.all([
    db.select({ id: sources.id, slug: sources.slug }).from(sources),
    db
      .select({ id: organizations.id, name: organizations.name, bmeTicker: organizations.bmeTicker })
      .from(organizations),
    db.select({ id: parties.id, slug: parties.slug }).from(parties),
  ]);

  const sourceIdBySlug = new Map(srcRows.map((s) => [s.slug, s.id]));
  const orgByNormName = new Map(orgRows.map((o) => [normalizeOrganizationName(o.name), o]));
  const orgByTicker = new Map(
    orgRows.filter((o) => o.bmeTicker).map((o) => [o.bmeTicker!.toUpperCase(), o]),
  );
  const partyIdBySlug = new Map(partyRows.map((p) => [p.slug, p.id]));

  return { sourceIdBySlug, orgByNormName, orgByTicker, partyIdBySlug };
}

async function upsertGovernanceBatch(
  batch: {
    cnmv: ParsedCnmvFiling[];
    audits: ParsedAuditReport[];
    conflicts: ParsedConflictResolution[];
  },
  dryRun: boolean,
) {
  const lookups = await loadGovernanceLookups();
  let cnmvCount = 0;
  let auditsCount = 0;
  let conflictsCount = 0;

  for (const f of batch.cnmv) {
    if (dryRun) {
      cnmvCount += 1;
      continue;
    }
    const matchedOrg =
      (f.bmeTicker ? lookups.orgByTicker.get(f.bmeTicker.toUpperCase()) : undefined) ??
      lookups.orgByNormName.get(normalizeOrganizationName(f.issuerName));

    await db
      .insert(cnmvFilings)
      .values({
        externalId: f.externalId,
        organizationId: matchedOrg?.id ?? null,
        issuerName: f.issuerName,
        bmeTicker: f.bmeTicker ?? matchedOrg?.bmeTicker ?? null,
        filingKind: f.filingKind,
        title: f.title,
        summary: f.summary,
        publishedAt: f.publishedAt,
        sourceId: lookups.sourceIdBySlug.get('cnmv') ?? null,
        sourceUrl: f.sourceUrl,
        rawSha256: f.rawSha256,
      })
      .onConflictDoUpdate({
        target: cnmvFilings.externalId,
        set: {
          organizationId: matchedOrg?.id ?? null,
          title: f.title,
          summary: f.summary,
        },
      });
    cnmvCount += 1;
  }

  for (const a of batch.audits) {
    if (dryRun) {
      auditsCount += 1;
      continue;
    }
    const sourceSlug =
      a.organism === 'airef'
        ? 'airef'
        : a.organism === 'igae'
          ? 'igae-invente'
          : 'tribunal-cuentas';
    const auditedOrgId = a.auditedEntityName
      ? (lookups.orgByNormName.get(normalizeOrganizationName(a.auditedEntityName))?.id ?? null)
      : null;
    const auditedPartyId = a.auditedPartySlug
      ? (lookups.partyIdBySlug.get(a.auditedPartySlug) ?? null)
      : null;

    await db
      .insert(auditReports)
      .values({
        externalId: a.externalId,
        organism: a.organism,
        reportNumber: a.reportNumber,
        scope: a.scope,
        title: a.title,
        auditedEntityName: a.auditedEntityName,
        auditedOrgId,
        auditedPartyId,
        fiscalYear: a.fiscalYear,
        publishedAt: a.publishedAt,
        summary: a.summary,
        keyFindings: a.keyFindings,
        irregularitiesFlagged: a.irregularitiesFlagged,
        sourceId: lookups.sourceIdBySlug.get(sourceSlug) ?? null,
        sourceUrl: a.sourceUrl,
        rawSha256: a.rawSha256,
      })
      .onConflictDoUpdate({
        target: auditReports.externalId,
        set: {
          title: a.title,
          summary: a.summary,
          keyFindings: a.keyFindings,
          irregularitiesFlagged: a.irregularitiesFlagged,
        },
      });
    auditsCount += 1;
  }

  for (const c of batch.conflicts) {
    if (dryRun) {
      conflictsCount += 1;
      continue;
    }
    const targetOrgId =
      lookups.orgByNormName.get(normalizeOrganizationName(c.targetEntityName))?.id ?? null;

    await db
      .insert(conflictResolutions)
      .values({
        externalId: c.externalId,
        officialName: c.officialName,
        previousRole: c.previousRole,
        previousDepartment: c.previousDepartment,
        targetEntityName: c.targetEntityName,
        targetOrgId,
        targetActivity: c.targetActivity,
        decisionType: c.decisionType,
        resolutionDate: c.resolutionDate,
        coolingOffDays: c.coolingOffDays,
        isRevolvingDoor: c.isRevolvingDoor,
        conditionsNote: c.conditionsNote,
        sourceId: lookups.sourceIdBySlug.get('oci') ?? null,
        sourceUrl: c.sourceUrl,
        rawSha256: c.rawSha256,
      })
      .onConflictDoUpdate({
        target: conflictResolutions.externalId,
        set: {
          targetOrgId,
          decisionType: c.decisionType,
          isRevolvingDoor: c.isRevolvingDoor,
          conditionsNote: c.conditionsNote,
        },
      });
    conflictsCount += 1;
  }

  return { cnmvCount, auditsCount, conflictsCount };
}

export async function runIngestGovernance(options: { dryRun?: boolean } = {}) {
  const dryRun = options.dryRun === true;
  const [run] = dryRun
    ? [{ id: 0 }]
    : await db
        .insert(ingestionRuns)
        .values({ jobName: 'ingest-governance', sourceSlug: 'airef', status: 'running' })
        .returning({ id: ingestionRuns.id });

  try {
    const cnmv: ParsedCnmvFiling[] = [];
    const audits: ParsedAuditReport[] = [];

    for (const feed of LIVE_RSS_FEEDS) {
      console.log(`[ingest-governance] Consultando RSS ${feed.kind}: ${feed.url}`);
      try {
        const xml = await fetchRssWithTimeout(feed.url);
        if (feed.kind === 'cnmv') {
          cnmv.push(...parseCnmvRssXml(xml).slice(0, 30));
        } else {
          audits.push(...parseAuditReportsRssXml(xml, feed.kind).slice(0, 30));
        }
      } catch (err) {
        console.warn(`Aviso RSS ${feed.kind}: ${(err as Error).message}`);
      }
    }

    const res = await upsertGovernanceBatch({ cnmv, audits, conflicts: [] }, dryRun);
    console.log(
      `[ingest-governance${dryRun ? ' DRY-RUN' : ''}] ${res.cnmvCount} CNMV, ${res.auditsCount} informes AIReF/TCU.`,
    );

    if (!dryRun && run.id) {
      await db
        .update(ingestionRuns)
        .set({
          status: 'succeeded',
          itemsProcessed: cnmv.length + audits.length,
          itemsCreated: res.cnmvCount + res.auditsCount,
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

export async function runImportGovernance(options: { filePath: string; dryRun?: boolean }) {
  const absPath = path.resolve(process.cwd(), options.filePath);
  const dryRun = options.dryRun === true;
  const raw = JSON.parse(await fs.readFile(absPath, 'utf8')) as {
    cnmv?: Array<Record<string, unknown>>;
    audits?: Array<Record<string, unknown>>;
    conflicts?: Array<Record<string, unknown>>;
  };

  const cnmv: ParsedCnmvFiling[] = (raw.cnmv ?? []).map((r) => ({
    externalId: String(r.externalId ?? `cnmv:${sha256Text(JSON.stringify(r)).slice(0, 20)}`),
    issuerName: String(r.issuerName ?? ''),
    bmeTicker: r.bmeTicker ? String(r.bmeTicker) : null,
    filingKind: (r.filingKind as ParsedCnmvFiling['filingKind']) ?? 'other_relevant_info',
    title: String(r.title ?? ''),
    summary: r.summary ? String(r.summary) : null,
    publishedAt: parseSpanishDate(r.publishedAt) ?? new Date(),
    sourceUrl: String(r.sourceUrl ?? 'https://www.cnmv.es'),
    rawSha256: sha256Text(JSON.stringify(r)),
  }));

  const audits: ParsedAuditReport[] = (raw.audits ?? []).map((r) => {
    const title = String(r.title ?? '');
    const summary = r.summary ? String(r.summary) : null;
    return {
      externalId: String(r.externalId ?? `audit:${sha256Text(JSON.stringify(r)).slice(0, 20)}`),
      organism: (r.organism as ParsedAuditReport['organism']) ?? 'tribunal_cuentas',
      reportNumber: r.reportNumber ? String(r.reportNumber) : null,
      scope: (r.scope as ParsedAuditReport['scope']) ?? classifyAuditScope(`${title} ${summary ?? ''}`),
      title,
      auditedEntityName: r.auditedEntityName ? String(r.auditedEntityName) : null,
      auditedPartySlug: r.auditedPartySlug ? String(r.auditedPartySlug) : null,
      fiscalYear: typeof r.fiscalYear === 'number' ? r.fiscalYear : null,
      publishedAt: parseSpanishDate(r.publishedAt) ?? new Date(),
      summary,
      keyFindings: Array.isArray(r.keyFindings) ? r.keyFindings.map(String) : [],
      irregularitiesFlagged:
        typeof r.irregularitiesFlagged === 'boolean'
          ? r.irregularitiesFlagged
          : detectIrregularitiesFlag(`${title} ${summary ?? ''}`),
      sourceUrl: String(r.sourceUrl ?? 'https://www.tcu.es'),
      rawSha256: sha256Text(JSON.stringify(r)),
    };
  });

  const conflicts = parseOciResolutionsJson(raw.conflicts ?? []);
  const res = await upsertGovernanceBatch({ cnmv, audits, conflicts }, dryRun);
  console.log(
    `[import-governance${dryRun ? ' DRY-RUN' : ''}] ${path.basename(absPath)}: ${res.cnmvCount} CNMV, ${res.auditsCount} informes TCU/AIReF, ${res.conflictsCount} resoluciones OCI.`,
  );
}
