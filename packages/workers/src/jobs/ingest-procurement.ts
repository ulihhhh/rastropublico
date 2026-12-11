import fs from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import {
  aiReviewQueue,
  db,
  ingestionRuns,
  organizationAliases,
  organizations,
  publicContracts,
  sources,
  subsidyCalls,
  subsidyGrants,
  type ContractFeedKind,
} from '@rastropublico/db';
import {
  BDNS_API_BASE_URL,
  computeOrgNameSimilarity,
  isUteName,
  normalizeOrganizationName,
  parseBdnsCallsJson,
  parseBdnsGrantsJson,
  parsePlacspAtomFeed,
  PLACSP_LICITACIONES_ATOM_URL,
  PLACSP_MENORES_ATOM_URL,
  slugifyOrganization,
  type ParsedContract,
  type ParsedSubsidyCall,
  type ParsedSubsidyGrant,
} from './procurement-core.js';

const USER_AGENT =
  'RastroPublico/0.3 (+https://github.com/ulihhhh/rastropublico; civic procurement & subsidies observatory)';

async function fetchTextWithTimeout(
  url: string,
  timeoutMs = 25_000,
  accept = 'application/atom+xml, application/xml, text/xml;q=0.9, application/json;q=0.8, */*;q=0.5',
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: accept,
      },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} al consultar ${url}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

class EntityDirectory {
  private byTaxId = new Map<string, number>();
  private byDir3 = new Map<string, number>();
  private byNormName = new Map<string, number>();
  private bySlug = new Map<string, number>();

  async load() {
    const [orgRows, aliasRows] = await Promise.all([
      db
        .select({
          id: organizations.id,
          slug: organizations.slug,
          name: organizations.name,
          taxId: organizations.taxId,
          dir3Code: organizations.dir3Code,
        })
        .from(organizations),
      db
        .select({
          organizationId: organizationAliases.organizationId,
          normalizedName: organizationAliases.normalizedName,
          taxId: organizationAliases.taxId,
          dir3Code: organizationAliases.dir3Code,
          reviewStatus: organizationAliases.reviewStatus,
        })
        .from(organizationAliases),
    ]);

    for (const o of orgRows) {
      this.bySlug.set(o.slug, o.id);
      if (o.taxId) this.byTaxId.set(o.taxId.toUpperCase(), o.id);
      if (o.dir3Code) this.byDir3.set(o.dir3Code.toUpperCase(), o.id);
      this.byNormName.set(normalizeOrganizationName(o.name), o.id);
    }

    for (const a of aliasRows) {
      if (a.reviewStatus !== 'approved') continue;
      this.byNormName.set(a.normalizedName, a.organizationId);
      if (a.taxId) this.byTaxId.set(a.taxId.toUpperCase(), a.organizationId);
      if (a.dir3Code) this.byDir3.set(a.dir3Code.toUpperCase(), a.organizationId);
    }
  }

  async resolveOrCreate(params: {
    name: string;
    taxId?: string | null;
    dir3Code?: string | null;
    orgType: 'public_body' | 'company' | 'ute';
    sourceSystem: 'placsp' | 'bdns';
    dryRun?: boolean;
  }): Promise<number | null> {
    const taxKey = params.taxId?.toUpperCase() ?? null;
    const dir3Key = params.dir3Code?.toUpperCase() ?? null;
    const norm = normalizeOrganizationName(params.name);

    if (taxKey && this.byTaxId.has(taxKey)) return this.byTaxId.get(taxKey)!;
    if (dir3Key && this.byDir3.has(dir3Key)) return this.byDir3.get(dir3Key)!;
    if (norm && this.byNormName.has(norm)) return this.byNormName.get(norm)!;
    if (params.dryRun) return null;

    const baseSlug = slugifyOrganization(params.name, taxKey);
    const slug = this.bySlug.has(baseSlug) ? `${baseSlug}-${Date.now().toString(36).slice(-4)}` : baseSlug;

    const [created] = await db
      .insert(organizations)
      .values({
        slug,
        name: params.name.trim().slice(0, 260),
        taxId: taxKey,
        dir3Code: dir3Key,
        orgType: params.orgType,
        countryCode: 'ES',
        metadata: { createdBy: params.sourceSystem },
      })
      .onConflictDoUpdate({
        target: organizations.slug,
        set: {
          taxId: taxKey ?? undefined,
          dir3Code: dir3Key ?? undefined,
          updatedAt: new Date(),
        },
      })
      .returning({ id: organizations.id });

    if (!created) return null;
    this.bySlug.set(slug, created.id);
    if (taxKey) this.byTaxId.set(taxKey, created.id);
    if (dir3Key) this.byDir3.set(dir3Key, created.id);
    if (norm) this.byNormName.set(norm, created.id);
    return created.id;
  }
}

async function getSourceId(slug: string): Promise<number | null> {
  const [row] = await db
    .select({ id: sources.id })
    .from(sources)
    .where(eq(sources.slug, slug))
    .limit(1);
  return row?.id ?? null;
}

// --- 1. Worker ingest-placsp ---

export interface IngestPlacspOptions {
  feed?: 'licitaciones' | 'menores' | 'all';
  maxPages?: number;
  limit?: number;
  filePath?: string;
  dryRun?: boolean;
}

export async function runIngestPlacsp(options: IngestPlacspOptions = {}) {
  const feedMode = options.feed ?? 'all';
  const maxPages = Math.min(Math.max(1, options.maxPages ?? 2), 20);
  const limit = options.limit ?? 200;
  const dryRun = options.dryRun === true;

  const [run] = dryRun
    ? [{ id: 0 }]
    : await db
        .insert(ingestionRuns)
        .values({ jobName: 'ingest-placsp', sourceSlug: 'placsp', status: 'running' })
        .returning({ id: ingestionRuns.id });

  try {
    const dir = new EntityDirectory();
    await dir.load();
    const sourceId = await getSourceId('placsp');

    const collected: ParsedContract[] = [];

    if (options.filePath) {
      const absPath = path.resolve(process.cwd(), options.filePath);
      const xml = await fs.readFile(absPath, 'utf8');
      const feedKind: ContractFeedKind = feedMode === 'menores' ? 'contrato_menor' : 'licitacion';
      const { entries } = parsePlacspAtomFeed(xml, feedKind);
      collected.push(...entries.slice(0, limit));
    } else {
      const targets: Array<{ url: string; kind: ContractFeedKind }> = [];
      if (feedMode === 'all' || feedMode === 'licitaciones') {
        targets.push({ url: PLACSP_LICITACIONES_ATOM_URL, kind: 'licitacion' });
      }
      if (feedMode === 'all' || feedMode === 'menores') {
        targets.push({ url: PLACSP_MENORES_ATOM_URL, kind: 'contrato_menor' });
      }

      for (const target of targets) {
        let nextUrl: string | null = target.url;
        let page = 0;
        while (nextUrl && page < maxPages && collected.length < limit) {
          page += 1;
          console.log(`[ingest-placsp] Descargando ${target.kind} pág. ${page}: ${nextUrl}`);
          try {
            const xml = await fetchTextWithTimeout(nextUrl, 90_000);
            const parsed = parsePlacspAtomFeed(xml, target.kind);
            collected.push(...parsed.entries.slice(0, limit - collected.length));
            nextUrl = parsed.nextFeedUrl;
          } catch (err) {
            console.warn(`Aviso PLACSP (${target.kind} pág. ${page}): ${(err as Error).message}`);
            break;
          }
        }
      }
    }

    let upserted = 0;
    for (const c of collected) {
      const contractingOrgId = await dir.resolveOrCreate({
        name: c.contractingBodyName,
        taxId: c.contractingBodyTaxId,
        dir3Code: c.contractingBodyDir3,
        orgType: 'public_body',
        sourceSystem: 'placsp',
        dryRun,
      });

      const awardeeOrgId = c.awardeeName
        ? await dir.resolveOrCreate({
            name: c.awardeeName,
            taxId: c.awardeeTaxId,
            orgType: c.isUte ? 'ute' : 'company',
            sourceSystem: 'placsp',
            dryRun,
          })
        : null;

      if (dryRun) {
        upserted += 1;
        continue;
      }

      await db
        .insert(publicContracts)
        .values({
          externalId: c.externalId,
          expediente: c.expediente,
          feedKind: c.feedKind,
          statusCode: c.statusCode,
          title: c.title,
          contractType: c.contractType,
          procedureType: c.procedureType,
          cpvCode: c.cpvCode,
          policyArea: c.policyArea,
          contractingBodyName: c.contractingBodyName,
          contractingBodyTaxId: c.contractingBodyTaxId,
          contractingBodyDir3: c.contractingBodyDir3,
          contractingOrgId,
          awardeeName: c.awardeeName,
          awardeeTaxId: c.awardeeTaxId,
          awardeeOrgId,
          isUte: c.isUte,
          budgetAmountEur: c.budgetAmountEur !== null ? c.budgetAmountEur.toFixed(2) : null,
          awardAmountEur: c.awardAmountEur !== null ? c.awardAmountEur.toFixed(2) : null,
          finalAmountEur: c.finalAmountEur !== null ? c.finalAmountEur.toFixed(2) : null,
          overrunPct: c.overrunPct !== null ? c.overrunPct.toFixed(2) : null,
          offersReceived: c.offersReceived,
          modificationsCount: c.modificationsCount,
          extensionsCount: c.extensionsCount,
          modificationsMeta: c.modificationsMeta,
          publishedAt: c.publishedAt,
          awardedAt: c.awardedAt,
          updatedAtSource: c.updatedAtSource,
          sourceId,
          sourceUrl: c.sourceUrl,
          rawSha256: c.rawSha256,
          rawMetadata: c.rawMetadata,
        })
        .onConflictDoUpdate({
          target: publicContracts.externalId,
          set: {
            statusCode: c.statusCode,
            title: c.title,
            contractingOrgId,
            awardeeName: c.awardeeName,
            awardeeTaxId: c.awardeeTaxId,
            awardeeOrgId,
            budgetAmountEur: c.budgetAmountEur !== null ? c.budgetAmountEur.toFixed(2) : null,
            awardAmountEur: c.awardAmountEur !== null ? c.awardAmountEur.toFixed(2) : null,
            finalAmountEur: c.finalAmountEur !== null ? c.finalAmountEur.toFixed(2) : null,
            overrunPct: c.overrunPct !== null ? c.overrunPct.toFixed(2) : null,
            offersReceived: c.offersReceived,
            modificationsCount: c.modificationsCount,
            extensionsCount: c.extensionsCount,
            modificationsMeta: c.modificationsMeta,
            awardedAt: c.awardedAt,
            updatedAtSource: c.updatedAtSource,
            rawSha256: c.rawSha256,
            updatedAt: new Date(),
          },
        });
      upserted += 1;
    }

    console.log(
      `[ingest-placsp${dryRun ? ' DRY-RUN' : ''}] ${upserted} contratos procesados (${feedMode}).`,
    );

    if (!dryRun && run.id) {
      await db
        .update(ingestionRuns)
        .set({
          status: 'succeeded',
          itemsProcessed: collected.length,
          itemsCreated: upserted,
          finishedAt: new Date(),
        })
        .where(eq(ingestionRuns.id, run.id));
    }
  } catch (err) {
    if (!dryRun && run.id) {
      await db
        .update(ingestionRuns)
        .set({
          status: 'failed',
          errorMessage: (err as Error).message,
          finishedAt: new Date(),
        })
        .where(eq(ingestionRuns.id, run.id));
    }
    throw err;
  }
}

// --- 2. Worker ingest-bdns ---

export interface IngestBdnsOptions {
  target?: 'calls' | 'grants' | 'all';
  pages?: number;
  pageSize?: number;
  filePath?: string;
  dryRun?: boolean;
}

export async function runIngestBdns(options: IngestBdnsOptions = {}) {
  const target = options.target ?? 'all';
  const pages = Math.min(Math.max(1, options.pages ?? 2), 20);
  const pageSize = Math.min(Math.max(10, options.pageSize ?? 50), 200);
  const dryRun = options.dryRun === true;

  const [run] = dryRun
    ? [{ id: 0 }]
    : await db
        .insert(ingestionRuns)
        .values({ jobName: 'ingest-bdns', sourceSlug: 'bdns', status: 'running' })
        .returning({ id: ingestionRuns.id });

  try {
    const dir = new EntityDirectory();
    await dir.load();
    const sourceId = await getSourceId('bdns');

    const calls: ParsedSubsidyCall[] = [];
    const grants: ParsedSubsidyGrant[] = [];

    if (options.filePath) {
      const absPath = path.resolve(process.cwd(), options.filePath);
      const raw = JSON.parse(await fs.readFile(absPath, 'utf8')) as Record<string, unknown>;
      if (Array.isArray(raw.calls)) calls.push(...parseBdnsCallsJson(raw.calls));
      if (Array.isArray(raw.grants)) grants.push(...parseBdnsGrantsJson(raw.grants));
      if (!raw.calls && !raw.grants) {
        if (target === 'grants') grants.push(...parseBdnsGrantsJson(raw));
        else calls.push(...parseBdnsCallsJson(raw));
      }
    } else {
      if (target === 'all' || target === 'calls') {
        for (let p = 0; p < pages; p += 1) {
          const url = `${BDNS_API_BASE_URL}/convocatorias/busqueda?page=${p}&pageSize=${pageSize}`;
          console.log(`[ingest-bdns] Convocatorias pág. ${p}: ${url}`);
          try {
            const text = await fetchTextWithTimeout(url, 25_000, 'application/json');
            const batch = parseBdnsCallsJson(JSON.parse(text));
            calls.push(...batch);
            if (batch.length < pageSize) break;
          } catch (err) {
            console.warn(`Aviso BDNS convocatorias pág. ${p}: ${(err as Error).message}`);
            break;
          }
        }
      }

      if (target === 'all' || target === 'grants') {
        for (let p = 0; p < pages; p += 1) {
          const url = `${BDNS_API_BASE_URL}/concesiones/busqueda?page=${p}&pageSize=${pageSize}`;
          console.log(`[ingest-bdns] Concesiones pág. ${p}: ${url}`);
          try {
            const text = await fetchTextWithTimeout(url, 25_000, 'application/json');
            const batch = parseBdnsGrantsJson(JSON.parse(text));
            grants.push(...batch);
            if (batch.length < pageSize) break;
          } catch (err) {
            console.warn(`Aviso BDNS concesiones pág. ${p}: ${(err as Error).message}`);
            break;
          }
        }
      }
    }

    const callIdByBdnsCode = new Map<string, number>();
    let callsUpserted = 0;
    for (const call of calls) {
      const grantingOrgId = await dir.resolveOrCreate({
        name: call.grantingBodyName,
        orgType: 'public_body',
        sourceSystem: 'bdns',
        dryRun,
      });
      if (dryRun) {
        callsUpserted += 1;
        continue;
      }

      const [row] = await db
        .insert(subsidyCalls)
        .values({
          bdnsCode: call.bdnsCode,
          title: call.title,
          grantingBodyName: call.grantingBodyName,
          grantingLevel: call.grantingLevel,
          grantingOrgId,
          policyArea: call.policyArea,
          purpose: call.purpose,
          beneficiaryType: call.beneficiaryType,
          region: call.region,
          isMrr: call.isMrr,
          budgetAmountEur: call.budgetAmountEur !== null ? call.budgetAmountEur.toFixed(2) : null,
          publishedAt: call.publishedAt,
          sourceId,
          sourceUrl: call.sourceUrl,
          rawSha256: call.rawSha256,
          rawMetadata: call.rawMetadata,
        })
        .onConflictDoUpdate({
          target: subsidyCalls.bdnsCode,
          set: {
            title: call.title,
            grantingBodyName: call.grantingBodyName,
            grantingOrgId,
            budgetAmountEur: call.budgetAmountEur !== null ? call.budgetAmountEur.toFixed(2) : null,
            isMrr: call.isMrr,
            rawSha256: call.rawSha256,
            updatedAt: new Date(),
          },
        })
        .returning({ id: subsidyCalls.id });
      if (row) {
        callIdByBdnsCode.set(call.bdnsCode, row.id);
        callsUpserted += 1;
      }
    }

    let grantsUpserted = 0;
    for (const g of grants) {
      const beneficiaryOrgId = await dir.resolveOrCreate({
        name: g.beneficiaryName,
        taxId: g.beneficiaryTaxId,
        orgType: isUteName(g.beneficiaryName) ? 'ute' : 'company',
        sourceSystem: 'bdns',
        dryRun,
      });
      const grantingOrgId = g.grantingBodyName
        ? await dir.resolveOrCreate({
            name: g.grantingBodyName,
            orgType: 'public_body',
            sourceSystem: 'bdns',
            dryRun,
          })
        : null;

      if (dryRun) {
        grantsUpserted += 1;
        continue;
      }

      let callId = callIdByBdnsCode.get(g.bdnsCode) ?? null;
      if (!callId && g.bdnsCode !== '0') {
        const [foundCall] = await db
          .select({ id: subsidyCalls.id })
          .from(subsidyCalls)
          .where(eq(subsidyCalls.bdnsCode, g.bdnsCode))
          .limit(1);
        callId = foundCall?.id ?? null;
      }

      await db
        .insert(subsidyGrants)
        .values({
          externalId: g.externalId,
          bdnsCode: g.bdnsCode,
          callId,
          callTitle: g.callTitle,
          grantingBodyName: g.grantingBodyName,
          grantingOrgId,
          beneficiaryName: g.beneficiaryName,
          beneficiaryTaxId: g.beneficiaryTaxId,
          beneficiaryOrgId,
          instrument: g.instrument,
          amountEur: g.amountEur.toFixed(2),
          equivalentAidEur: g.equivalentAidEur !== null ? g.equivalentAidEur.toFixed(2) : null,
          grantedAt: g.grantedAt,
          policyArea: g.policyArea,
          sourceId,
          sourceUrl: g.sourceUrl,
          rawSha256: g.rawSha256,
          rawMetadata: g.rawMetadata,
        })
        .onConflictDoUpdate({
          target: subsidyGrants.externalId,
          set: {
            callId,
            beneficiaryOrgId,
            grantingOrgId,
            amountEur: g.amountEur.toFixed(2),
            rawSha256: g.rawSha256,
          },
        });
      grantsUpserted += 1;
    }

    console.log(
      `[ingest-bdns${dryRun ? ' DRY-RUN' : ''}] ${callsUpserted} convocatorias y ${grantsUpserted} concesiones procesadas.`,
    );

    if (!dryRun && run.id) {
      await db
        .update(ingestionRuns)
        .set({
          status: 'succeeded',
          itemsProcessed: calls.length + grants.length,
          itemsCreated: callsUpserted + grantsUpserted,
          finishedAt: new Date(),
        })
        .where(eq(ingestionRuns.id, run.id));
    }
  } catch (err) {
    if (!dryRun && run.id) {
      await db
        .update(ingestionRuns)
        .set({
          status: 'failed',
          errorMessage: (err as Error).message,
          finishedAt: new Date(),
        })
        .where(eq(ingestionRuns.id, run.id));
    }
    throw err;
  }
}

// --- 3. Worker resolve-entities (detección de duplicados / alias -> ai_review_queue) ---

export async function runResolveEntities(options: { minSimilarity?: number; dryRun?: boolean } = {}) {
  const minSimilarity = options.minSimilarity ?? 0.82;
  const dryRun = options.dryRun === true;

  const orgs = await db
    .select({
      id: organizations.id,
      slug: organizations.slug,
      name: organizations.name,
      taxId: organizations.taxId,
      dir3Code: organizations.dir3Code,
      orgType: organizations.orgType,
    })
    .from(organizations);

  // Priorizar como entidad canónica la que tiene taxId/dir3Code
  const sorted = [...orgs].sort((a, b) => {
    const scoreA = (a.taxId ? 2 : 0) + (a.dir3Code ? 1 : 0);
    const scoreB = (b.taxId ? 2 : 0) + (b.dir3Code ? 1 : 0);
    return scoreB - scoreA || a.id - b.id;
  });

  let proposed = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    const canonical = sorted[i];
    for (let j = i + 1; j < sorted.length; j += 1) {
      const candidate = sorted[j];
      // Si ambos tienen distinto NIF/CIF válido, son entidades distintas
      if (canonical.taxId && candidate.taxId && canonical.taxId !== candidate.taxId) continue;

      const sim = computeOrgNameSimilarity(canonical.name, candidate.name);
      if (sim < minSimilarity) continue;

      const normCandidate = normalizeOrganizationName(candidate.name);
      if (dryRun) {
        console.log(
          `[DRY-RUN entity] "${candidate.name}" (${candidate.taxId ?? 'sin NIF'}) -> "${canonical.name}" (${canonical.taxId ?? 'sin NIF'}) [sim=${sim}]`,
        );
        proposed += 1;
        continue;
      }

      const [alias] = await db
        .insert(organizationAliases)
        .values({
          organizationId: canonical.id,
          aliasName: candidate.name,
          normalizedName: normCandidate,
          taxId: candidate.taxId ?? canonical.taxId,
          dir3Code: candidate.dir3Code ?? canonical.dir3Code,
          sourceSystem: 'placsp',
          confidence: sim.toFixed(3),
          reviewStatus: 'pending',
        })
        .onConflictDoNothing()
        .returning({ id: organizationAliases.id });

      if (alias) {
        await db.insert(aiReviewQueue).values({
          taskType: 'entity_resolution',
          targetTable: 'organization_aliases',
          targetId: alias.id,
          proposedPayload: {
            aliasId: alias.id,
            canonicalOrgId: canonical.id,
            canonicalName: canonical.name,
            canonicalTaxId: canonical.taxId,
            candidateOrgId: candidate.id,
            candidateName: candidate.name,
            candidateTaxId: candidate.taxId,
            similarity: sim,
          },
          evidenceCitations: [],
          provider: 'deterministic',
          model: 'org-name-normalizer',
          confidence: sim.toFixed(3),
          status: 'pending',
        });
        proposed += 1;
      }
    }
  }

  console.log(
    `[resolve-entities${dryRun ? ' DRY-RUN' : ''}] Revisadas ${orgs.length} entidades → ${proposed} alias propuestos en ai_review_queue.`,
  );
}
