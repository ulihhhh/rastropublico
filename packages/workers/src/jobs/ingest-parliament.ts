import fs from 'node:fs/promises';
import path from 'node:path';
import { and, desc, eq, isNull } from 'drizzle-orm';
import {
  aiReviewQueue,
  commitmentParliamentLinks,
  db,
  ingestionRuns,
  legalActs,
  manifestoCommitments,
  parliamentaryGroups,
  parliamentaryInitiatives,
  parliamentaryVoteRecords,
  parliamentaryVotes,
  parties,
  sources,
  type ParliamentChamber,
} from '@rastropublico/db';
import { cosineSimilarity } from './embed-records.js';
import {
  computeHybridParliamentScore,
  extractCongressOpendataLinks,
  inferRelationFromPartyPosition,
  legislatureToNumber,
  parseCongressInitiativesJson,
  parseCongressVoteJson,
  parseCongressVoteXml,
  parseSenateInitiativeDetailXml,
  parseSenateInitiativesListXml,
  parseSenateVoteXml,
  type ParsedInitiative,
  type ParsedVote,
} from './parliament-core.js';

const USER_AGENT = 'RastroPublico/0.2 (+https://github.com/ulihhhh/rastropublico; civic open-data observatory)';

async function fetchTextWithTimeout(url: string, timeoutMs = 20_000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json, application/xml, text/xml, text/html;q=0.8, */*;q=0.5',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} al descargar ${url}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function loadLookups() {
  const [partyRows, sourceRows, groupRows, legalActRows] = await Promise.all([
    db.select({ id: parties.id, slug: parties.slug, shortName: parties.shortName }).from(parties),
    db.select({ id: sources.id, slug: sources.slug }).from(sources),
    db.select().from(parliamentaryGroups),
    db.select({ id: legalActs.id, boeId: legalActs.boeId }).from(legalActs),
  ]);

  const partyIdBySlug = new Map(partyRows.map((p) => [p.slug, p.id]));
  const partyShortById = new Map(partyRows.map((p) => [p.id, p.shortName]));
  const sourceIdBySlug = new Map(sourceRows.map((s) => [s.slug, s.id]));
  const groupIdByKey = new Map(
    groupRows.map((g) => [`${g.chamber}:${g.legislature}:${g.code}`, g.id]),
  );
  const legalActIdByBoeId = new Map(legalActRows.map((a) => [a.boeId.toUpperCase(), a.id]));

  return { partyIdBySlug, partyShortById, sourceIdBySlug, groupIdByKey, legalActIdByBoeId };
}

async function ensureGroupId(
  chamber: ParliamentChamber,
  legislature: string,
  code: string,
  partySlug: string | null,
  lookups: Awaited<ReturnType<typeof loadLookups>>,
): Promise<number | null> {
  if (!code || code === 'GOBIERNO') return null;
  const key = `${chamber}:${legislature}:${code}`;
  const existing = lookups.groupIdByKey.get(key);
  if (existing) return existing;

  const partyId = partySlug ? (lookups.partyIdBySlug.get(partySlug) ?? null) : null;
  const [inserted] = await db
    .insert(parliamentaryGroups)
    .values({
      chamber,
      legislature,
      code,
      name: `Grupo Parlamentario ${code}`,
      shortName: code,
      partyId,
      memberPartySlugs: partySlug ? [partySlug] : [],
    })
    .onConflictDoUpdate({
      target: [
        parliamentaryGroups.chamber,
        parliamentaryGroups.legislature,
        parliamentaryGroups.code,
      ],
      set: { updatedAt: new Date() },
    })
    .returning({ id: parliamentaryGroups.id });

  if (inserted) {
    lookups.groupIdByKey.set(key, inserted.id);
    return inserted.id;
  }
  return null;
}

async function upsertParsedInitiatives(
  items: ParsedInitiative[],
  lookups: Awaited<ReturnType<typeof loadLookups>>,
  dryRun = false,
): Promise<{ createdOrUpdated: number; idByExpediente: Map<string, number> }> {
  const idByExpediente = new Map<string, number>();
  let count = 0;

  for (const item of items) {
    const sourceId = lookups.sourceIdBySlug.get(item.chamber) ?? null;
    const authorPartyId = item.authorPartySlug
      ? (lookups.partyIdBySlug.get(item.authorPartySlug) ?? null)
      : null;
    const authorGroupId =
      !dryRun && item.authorGroupCode
        ? await ensureGroupId(
            item.chamber,
            item.legislature,
            item.authorGroupCode,
            item.authorPartySlug,
            lookups,
          )
        : null;
    const legalActId = item.boeReference
      ? (lookups.legalActIdByBoeId.get(item.boeReference.toUpperCase()) ?? null)
      : null;

    if (dryRun) {
      count += 1;
      continue;
    }

    const [row] = await db
      .insert(parliamentaryInitiatives)
      .values({
        chamber: item.chamber,
        legislature: item.legislature,
        expediente: item.expediente,
        initiativeType: item.initiativeType,
        rawType: item.rawType,
        title: item.title,
        summary: item.summary,
        policyArea: item.policyArea,
        authorRaw: item.authorRaw,
        authorGroupId,
        authorPartyId,
        status: item.status,
        rawStatus: item.rawStatus,
        presentedAt: item.presentedAt,
        qualifiedAt: item.qualifiedAt,
        closedAt: item.closedAt,
        senateOutcome: item.senateOutcome,
        amendmentsCount: item.amendmentsCount,
        amendmentsMeta: item.amendmentsMeta,
        tramitacionSteps: item.tramitacionSteps,
        legalActId,
        relatedCongresoExpediente: item.relatedCongresoExpediente,
        sourceId,
        sourceUrl: item.sourceUrl,
        rawUrl: item.rawUrl,
        rawSha256: item.rawSha256,
        rawMetadata: item.rawMetadata,
      })
      .onConflictDoUpdate({
        target: [
          parliamentaryInitiatives.chamber,
          parliamentaryInitiatives.legislature,
          parliamentaryInitiatives.expediente,
        ],
        set: {
          initiativeType: item.initiativeType,
          rawType: item.rawType,
          title: item.title,
          summary: item.summary,
          policyArea: item.policyArea,
          authorRaw: item.authorRaw,
          authorGroupId,
          authorPartyId,
          status: item.status,
          rawStatus: item.rawStatus,
          presentedAt: item.presentedAt,
          qualifiedAt: item.qualifiedAt,
          closedAt: item.closedAt,
          senateOutcome: item.senateOutcome,
          amendmentsCount: item.amendmentsCount,
          amendmentsMeta: item.amendmentsMeta,
          tramitacionSteps: item.tramitacionSteps,
          legalActId,
          relatedCongresoExpediente: item.relatedCongresoExpediente,
          sourceUrl: item.sourceUrl,
          rawUrl: item.rawUrl,
          rawSha256: item.rawSha256,
          rawMetadata: item.rawMetadata,
          updatedAt: new Date(),
        },
      })
      .returning({ id: parliamentaryInitiatives.id });

    if (row) {
      idByExpediente.set(`${item.chamber}:${item.legislature}:${item.expediente}`, row.id);
      count += 1;
    }
  }

  return { createdOrUpdated: count, idByExpediente };
}

async function upsertParsedVotes(
  votes: ParsedVote[],
  lookups: Awaited<ReturnType<typeof loadLookups>>,
  initiativeIdByKey: Map<string, number>,
  dryRun = false,
): Promise<{ votesUpserted: number; recordsUpserted: number }> {
  let votesUpserted = 0;
  let recordsUpserted = 0;

  for (const vote of votes) {
    if (dryRun) {
      votesUpserted += 1;
      recordsUpserted += vote.records.length;
      continue;
    }

    const sourceId = lookups.sourceIdBySlug.get(vote.chamber) ?? null;
    let initiativeId: number | null = null;
    if (vote.expedienteRef) {
      const cacheKey = `${vote.chamber}:${vote.legislature}:${vote.expedienteRef}`;
      initiativeId = initiativeIdByKey.get(cacheKey) ?? null;
      if (!initiativeId) {
        const [found] = await db
          .select({ id: parliamentaryInitiatives.id })
          .from(parliamentaryInitiatives)
          .where(
            and(
              eq(parliamentaryInitiatives.chamber, vote.chamber),
              eq(parliamentaryInitiatives.legislature, vote.legislature),
              eq(parliamentaryInitiatives.expediente, vote.expedienteRef),
            ),
          )
          .limit(1);
        initiativeId = found?.id ?? null;
      }
    }

    const [savedVote] = await db
      .insert(parliamentaryVotes)
      .values({
        chamber: vote.chamber,
        legislature: vote.legislature,
        voteExternalId: vote.voteExternalId,
        sessionNumber: vote.sessionNumber,
        voteNumber: vote.voteNumber,
        voteDate: vote.voteDate,
        title: vote.title,
        subject: vote.subject,
        voteKind: vote.voteKind,
        initiativeId,
        expedienteRef: vote.expedienteRef,
        policyArea: vote.policyArea,
        presentCount: vote.presentCount,
        yesCount: vote.yesCount,
        noCount: vote.noCount,
        abstainCount: vote.abstainCount,
        noVoteCount: vote.noVoteCount,
        passed: vote.passed,
        groupSummary: vote.groupSummary,
        sourceId,
        sourceUrl: vote.sourceUrl,
        rawSha256: vote.rawSha256,
        rawMetadata: vote.rawMetadata,
      })
      .onConflictDoUpdate({
        target: [
          parliamentaryVotes.chamber,
          parliamentaryVotes.legislature,
          parliamentaryVotes.voteExternalId,
        ],
        set: {
          title: vote.title,
          subject: vote.subject,
          voteKind: vote.voteKind,
          initiativeId,
          expedienteRef: vote.expedienteRef,
          policyArea: vote.policyArea,
          presentCount: vote.presentCount,
          yesCount: vote.yesCount,
          noCount: vote.noCount,
          abstainCount: vote.abstainCount,
          noVoteCount: vote.noVoteCount,
          passed: vote.passed,
          groupSummary: vote.groupSummary,
          sourceUrl: vote.sourceUrl,
          rawSha256: vote.rawSha256,
          rawMetadata: vote.rawMetadata,
        },
      })
      .returning({ id: parliamentaryVotes.id });

    if (!savedVote) continue;
    votesUpserted += 1;

    for (const rec of vote.records) {
      const groupId = await ensureGroupId(
        vote.chamber,
        vote.legislature,
        rec.groupCode,
        rec.partySlug,
        lookups,
      );
      const partyId = rec.partySlug ? (lookups.partyIdBySlug.get(rec.partySlug) ?? null) : null;
      await db
        .insert(parliamentaryVoteRecords)
        .values({
          voteId: savedVote.id,
          legislatorName: rec.legislatorName,
          seat: rec.seat,
          groupCode: rec.groupCode,
          groupId,
          partyId,
          voteCast: rec.voteCast,
          rawVote: rec.rawVote,
        })
        .onConflictDoUpdate({
          target: [parliamentaryVoteRecords.voteId, parliamentaryVoteRecords.legislatorName],
          set: {
            seat: rec.seat,
            groupCode: rec.groupCode,
            groupId,
            partyId,
            voteCast: rec.voteCast,
            rawVote: rec.rawVote,
          },
        });
      recordsUpserted += 1;
    }
  }

  return { votesUpserted, recordsUpserted };
}

// --- 1. Worker ingest-congress ---

export interface IngestCongressOptions {
  legislature?: string;
  limit?: number;
  includeVotes?: boolean;
  initiativesFile?: string;
  votesFile?: string;
  dryRun?: boolean;
}

export async function runIngestCongress(options: IngestCongressOptions = {}) {
  const legislature = (options.legislature ?? 'XV').toUpperCase();
  const limit = options.limit ?? 50;
  const dryRun = options.dryRun === true;

  const [run] = dryRun
    ? [{ id: 0 }]
    : await db
        .insert(ingestionRuns)
        .values({ jobName: 'ingest-congress', sourceSlug: 'congreso', status: 'running' })
        .returning({ id: ingestionRuns.id });

  try {
    const lookups = await loadLookups();
    const parsedInitiatives: ParsedInitiative[] = [];
    const parsedVotes: ParsedVote[] = [];

    if (options.initiativesFile) {
      const absPath = path.resolve(process.cwd(), options.initiativesFile);
      const raw = JSON.parse(await fs.readFile(absPath, 'utf8'));
      parsedInitiatives.push(...parseCongressInitiativesJson(raw, legislature, absPath).slice(0, limit));
    } else {
      const indexUrl = 'https://www.congreso.es/es/opendata/iniciativas';
      console.log(`Consultando índice Open Data del Congreso (${indexUrl})...`);
      try {
        const html = await fetchTextWithTimeout(indexUrl);
        const jsonLinks = extractCongressOpendataLinks(html, indexUrl).filter((u) =>
          u.toLowerCase().endsWith('.json'),
        );
        const prioritized = jsonLinks.filter((u) =>
          /proyectos|proposiciones|aprobadas|iniciativas/i.test(u),
        );
        const toFetch = (prioritized.length > 0 ? prioritized : jsonLinks).slice(0, 4);
        console.log(`Enlaces JSON detectados en Congreso: ${jsonLinks.length} (descargando ${toFetch.length})`);
        for (const url of toFetch) {
          try {
            const text = await fetchTextWithTimeout(url);
            const items = parseCongressInitiativesJson(JSON.parse(text), legislature, url);
            parsedInitiatives.push(...items.slice(0, limit));
          } catch (err) {
            console.warn(`Aviso al descargar ${url}: ${(err as Error).message}`);
          }
        }
      } catch (err) {
        console.warn(`No se pudo consultar el portal del Congreso en vivo: ${(err as Error).message}`);
      }
    }

    if (options.votesFile) {
      const absPath = path.resolve(process.cwd(), options.votesFile);
      const content = await fs.readFile(absPath, 'utf8');
      if (absPath.toLowerCase().endsWith('.xml')) {
        const v = parseCongressVoteXml(content, legislature, absPath);
        if (v) parsedVotes.push(v);
      } else {
        const raw = JSON.parse(content);
        const arr = Array.isArray(raw) ? raw : [raw];
        for (const item of arr) {
          const v = parseCongressVoteJson(item, legislature, absPath);
          if (v) parsedVotes.push(v);
        }
      }
    } else if (options.includeVotes) {
      const votesIndexUrl = 'https://www.congreso.es/es/opendata/votaciones';
      try {
        const html = await fetchTextWithTimeout(votesIndexUrl);
        const links = extractCongressOpendataLinks(html, votesIndexUrl).slice(0, Math.min(limit, 20));
        for (const url of links) {
          try {
            const text = await fetchTextWithTimeout(url);
            const v = url.toLowerCase().endsWith('.xml')
              ? parseCongressVoteXml(text, legislature, url)
              : parseCongressVoteJson(JSON.parse(text), legislature, url);
            if (v) parsedVotes.push(v);
          } catch (err) {
            console.warn(`Aviso votación ${url}: ${(err as Error).message}`);
          }
        }
      } catch (err) {
        console.warn(`No se pudo consultar votaciones del Congreso: ${(err as Error).message}`);
      }
    }

    const { createdOrUpdated, idByExpediente } = await upsertParsedInitiatives(
      parsedInitiatives.slice(0, limit),
      lookups,
      dryRun,
    );
    const { votesUpserted, recordsUpserted } = await upsertParsedVotes(
      parsedVotes,
      lookups,
      idByExpediente,
      dryRun,
    );

    console.log(
      `[ingest-congress${dryRun ? ' DRY-RUN' : ''}] Legislatura ${legislature}: ${createdOrUpdated} iniciativas, ${votesUpserted} votaciones, ${recordsUpserted} votos nominales.`,
    );

    if (!dryRun && run.id) {
      await db
        .update(ingestionRuns)
        .set({
          status: 'succeeded',
          itemsProcessed: parsedInitiatives.length + parsedVotes.length,
          itemsCreated: createdOrUpdated + votesUpserted,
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

// --- 2. Worker ingest-senate ---

export interface IngestSenateOptions {
  legislature?: string;
  limit?: number;
  includeVotes?: boolean;
  filePath?: string;
  dryRun?: boolean;
}

export async function runIngestSenate(options: IngestSenateOptions = {}) {
  const legislature = (options.legislature ?? 'XV').toUpperCase();
  const legNum = legislatureToNumber(legislature);
  const limit = options.limit ?? 30;
  const dryRun = options.dryRun === true;

  const [run] = dryRun
    ? [{ id: 0 }]
    : await db
        .insert(ingestionRuns)
        .values({ jobName: 'ingest-senate', sourceSlug: 'senado', status: 'running' })
        .returning({ id: ingestionRuns.id });

  try {
    const lookups = await loadLookups();
    const parsedInitiatives: ParsedInitiative[] = [];
    const parsedVotes: ParsedVote[] = [];

    if (options.filePath) {
      const absPath = path.resolve(process.cwd(), options.filePath);
      const xml = await fs.readFile(absPath, 'utf8');
      const detail = parseSenateInitiativeDetailXml(xml, legislature, absPath, absPath);
      if (detail) {
        parsedInitiatives.push(detail.initiative);
      } else {
        const list = parseSenateInitiativesListXml(xml, legislature).slice(0, limit);
        for (const item of list) {
          parsedInitiatives.push({
            chamber: 'senado',
            legislature,
            expediente: item.expediente,
            initiativeType: 'proyecto_ley',
            rawType: item.rawType,
            title: item.title,
            summary: item.rawStatus,
            policyArea: 'otros',
            authorRaw: item.authorRaw,
            authorGroupCode: null,
            authorPartySlug: null,
            status: 'en_tramitacion',
            rawStatus: item.rawStatus,
            presentedAt: item.presentedAt,
            qualifiedAt: null,
            closedAt: null,
            senateOutcome: 'none',
            amendmentsCount: 0,
            amendmentsMeta: [],
            tramitacionSteps: [],
            relatedCongresoExpediente: null,
            boeReference: null,
            sourceUrl: item.sourceUrl,
            rawUrl: item.detailXmlUrl,
            rawSha256: null,
            rawMetadata: {},
          });
        }
      }
    } else {
      const listUrls = [
        `https://www.senado.es/web/ficopendataservlet?tipoFich=9&legis=${legNum}`,
        `https://www.senado.es/web/ficopendataservlet?tipoFich=16&legis=${legNum}`,
      ];
      for (const listUrl of listUrls) {
        if (parsedInitiatives.length >= limit) break;
        console.log(`Consultando catálogo XML del Senado (${listUrl})...`);
        try {
          const listXml = await fetchTextWithTimeout(listUrl);
          const listItems = parseSenateInitiativesListXml(listXml, legislature).slice(
            0,
            limit - parsedInitiatives.length,
          );
          console.log(`Encontradas ${listItems.length} iniciativas en ${listUrl}`);

          for (const item of listItems) {
            try {
              const detailXml = await fetchTextWithTimeout(item.detailXmlUrl);
              const detail = parseSenateInitiativeDetailXml(
                detailXml,
                legislature,
                item.sourceUrl,
                item.detailXmlUrl,
              );
              if (detail) {
                parsedInitiatives.push(detail.initiative);
                if (options.includeVotes) {
                  for (const vUrl of detail.voteUrls.slice(0, 3)) {
                    try {
                      const vXml = await fetchTextWithTimeout(vUrl);
                      const parsedVote = parseSenateVoteXml(vXml, legislature, vUrl);
                      if (parsedVote) parsedVotes.push(parsedVote);
                    } catch (vErr) {
                      console.warn(`Aviso votación Senado ${vUrl}: ${(vErr as Error).message}`);
                    }
                  }
                }
              }
            } catch (dErr) {
              console.warn(`Aviso ficha Senado ${item.expediente}: ${(dErr as Error).message}`);
            }
          }
        } catch (err) {
          console.warn(`No se pudo consultar ${listUrl}: ${(err as Error).message}`);
        }
      }
    }

    const { createdOrUpdated, idByExpediente } = await upsertParsedInitiatives(
      parsedInitiatives,
      lookups,
      dryRun,
    );
    const { votesUpserted, recordsUpserted } = await upsertParsedVotes(
      parsedVotes,
      lookups,
      idByExpediente,
      dryRun,
    );

    console.log(
      `[ingest-senate${dryRun ? ' DRY-RUN' : ''}] Legislatura ${legislature}: ${createdOrUpdated} iniciativas, ${votesUpserted} votaciones, ${recordsUpserted} votos nominales.`,
    );

    if (!dryRun && run.id) {
      await db
        .update(ingestionRuns)
        .set({
          status: 'succeeded',
          itemsProcessed: parsedInitiatives.length + parsedVotes.length,
          itemsCreated: createdOrUpdated + votesUpserted,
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

// --- 3. Worker import-parliament (dossier JSON verificado de iniciativas y votaciones) ---

interface ParliamentDossierJson {
  legislature?: string;
  initiatives?: Array<Record<string, unknown>>;
  votes?: Array<Record<string, unknown>>;
}

export async function runImportParliament(options: { filePath: string; dryRun?: boolean }) {
  const absPath = path.resolve(process.cwd(), options.filePath);
  const dryRun = options.dryRun === true;
  const raw = JSON.parse(await fs.readFile(absPath, 'utf8')) as ParliamentDossierJson;
  const legislature = (raw.legislature ?? 'XV').toUpperCase();
  const lookups = await loadLookups();

  const initiatives: ParsedInitiative[] = [];
  for (const row of raw.initiatives ?? []) {
    const chamber = (row.chamber === 'senado' ? 'senado' : 'congreso') as ParliamentChamber;
    if (chamber === 'congreso') {
      initiatives.push(...parseCongressInitiativesJson([row], legislature, absPath));
    } else {
      const parsed = parseCongressInitiativesJson([row], legislature, absPath)[0];
      if (parsed) {
        parsed.chamber = 'senado';
        parsed.senateOutcome = (row.senateOutcome as ParsedInitiative['senateOutcome']) ?? 'none';
        parsed.relatedCongresoExpediente =
          typeof row.relatedCongresoExpediente === 'string' ? row.relatedCongresoExpediente : null;
        parsed.amendmentsCount = Number(row.amendmentsCount ?? 0);
        parsed.amendmentsMeta = Array.isArray(row.amendmentsMeta)
          ? (row.amendmentsMeta as ParsedInitiative['amendmentsMeta'])
          : [];
        initiatives.push(parsed);
      }
    }
  }

  const votes: ParsedVote[] = [];
  for (const row of raw.votes ?? []) {
    const chamber = (row.chamber === 'senado' ? 'senado' : 'congreso') as ParliamentChamber;
    const sourceUrl =
      typeof row.sourceUrl === 'string' && row.sourceUrl
        ? row.sourceUrl
        : chamber === 'senado'
          ? 'https://www.senado.es'
          : 'https://www.congreso.es/es/opendata/votaciones';
    const v = parseCongressVoteJson(row, legislature, sourceUrl);
    if (v) {
      v.chamber = chamber;
      if (chamber === 'senado') {
        v.voteExternalId = v.voteExternalId.replace(/^congreso:/, 'senado:');
      }
      votes.push(v);
    }
  }

  const { createdOrUpdated, idByExpediente } = await upsertParsedInitiatives(
    initiatives,
    lookups,
    dryRun,
  );
  const { votesUpserted, recordsUpserted } = await upsertParsedVotes(
    votes,
    lookups,
    idByExpediente,
    dryRun,
  );

  console.log(
    `[import-parliament${dryRun ? ' DRY-RUN' : ''}] ${path.basename(absPath)}: ${createdOrUpdated} iniciativas, ${votesUpserted} votaciones, ${recordsUpserted} votos nominales.`,
  );
}

// --- 4. Worker match-parliament (cruce híbrido compromisos 29-N ↔ iniciativas y votaciones) ---

export interface MatchParliamentOptions {
  legislature?: string;
  chamber?: ParliamentChamber;
  minScore?: number;
  maxPerItem?: number;
  dryRun?: boolean;
}

export async function runMatchParliament(options: MatchParliamentOptions = {}) {
  const minScore = options.minScore ?? 0.32;
  const maxPerItem = options.maxPerItem ?? 3;
  const dryRun = options.dryRun === true;

  const [run] = dryRun
    ? [{ id: 0 }]
    : await db
        .insert(ingestionRuns)
        .values({ jobName: 'match-parliament', sourceSlug: options.chamber ?? 'congreso', status: 'running' })
        .returning({ id: ingestionRuns.id });

  try {
    const lookups = await loadLookups();

    const commitmentRows = await db
      .select({
        id: manifestoCommitments.id,
        partyId: manifestoCommitments.partyId,
        code: manifestoCommitments.code,
        policyArea: manifestoCommitments.policyArea,
        summary: manifestoCommitments.summary,
        verbatimQuote: manifestoCommitments.verbatimQuote,
        embedding: manifestoCommitments.embedding,
        embeddingModel: manifestoCommitments.embeddingModel,
      })
      .from(manifestoCommitments)
      .where(eq(manifestoCommitments.reviewStatus, 'published'));

    const commitmentsByParty = new Map<number, typeof commitmentRows>();
    for (const c of commitmentRows) {
      const list = commitmentsByParty.get(c.partyId) ?? [];
      list.push(c);
      commitmentsByParty.set(c.partyId, list);
    }

    const initConds = [];
    if (options.legislature) {
      initConds.push(eq(parliamentaryInitiatives.legislature, options.legislature.toUpperCase()));
    }
    if (options.chamber) {
      initConds.push(eq(parliamentaryInitiatives.chamber, options.chamber));
    }

    const initiatives = await db
      .select()
      .from(parliamentaryInitiatives)
      .where(initConds.length > 0 ? and(...initConds) : undefined)
      .orderBy(desc(parliamentaryInitiatives.presentedAt));

    const voteConds = [];
    if (options.legislature) {
      voteConds.push(eq(parliamentaryVotes.legislature, options.legislature.toUpperCase()));
    }
    if (options.chamber) {
      voteConds.push(eq(parliamentaryVotes.chamber, options.chamber));
    }

    const votes = await db
      .select()
      .from(parliamentaryVotes)
      .where(voteConds.length > 0 ? and(...voteConds) : undefined)
      .orderBy(desc(parliamentaryVotes.voteDate));

    let proposedCount = 0;

    // A) Cruzar iniciativas con compromisos del partido autor
    for (const init of initiatives) {
      if (!init.authorPartyId) continue;
      const partyCommitments = commitmentsByParty.get(init.authorPartyId) ?? [];
      if (partyCommitments.length === 0) continue;

      const itemText = `${init.title} ${init.summary ?? ''}`;
      const scored = partyCommitments
        .map((c) => {
          const sameModel =
            init.embedding &&
            c.embedding &&
            init.embeddingModel &&
            init.embeddingModel === c.embeddingModel;
          const cos = sameModel ? cosineSimilarity(init.embedding, c.embedding) : null;
          const res = computeHybridParliamentScore({
            itemText,
            itemArea: init.policyArea,
            commitmentText: `${c.summary} ${c.verbatimQuote}`,
            commitmentArea: c.policyArea,
            cosineSim: cos,
          });
          return { commitment: c, ...res };
        })
        .filter((s) => s.score >= minScore)
        .sort((a, b) => b.score - a.score)
        .slice(0, maxPerItem);

      for (const m of scored) {
        const partyName = lookups.partyShortById.get(init.authorPartyId) ?? 'Partido';
        const rationale = `${partyName} impulsa la iniciativa ${init.expediente} (${init.chamber.toUpperCase()}) afín a ${m.commitment.code}${m.sharedTerms.length > 0 ? ` [términos: ${m.sharedTerms.join(', ')}]` : ''}.`;

        if (dryRun) {
          console.log(`[DRY-RUN init] ${init.expediente} ↔ ${m.commitment.code} (${m.score}) ${rationale}`);
          proposedCount += 1;
          continue;
        }

        const existing = await db
          .select({ id: commitmentParliamentLinks.id })
          .from(commitmentParliamentLinks)
          .where(
            and(
              eq(commitmentParliamentLinks.commitmentId, m.commitment.id),
              eq(commitmentParliamentLinks.initiativeId, init.id),
              eq(commitmentParliamentLinks.partyId, init.authorPartyId),
              isNull(commitmentParliamentLinks.voteId),
            ),
          )
          .limit(1);
        if (existing.length > 0) continue;

        const [link] = await db
          .insert(commitmentParliamentLinks)
          .values({
            commitmentId: m.commitment.id,
            initiativeId: init.id,
            voteId: null,
            partyId: init.authorPartyId,
            relationType: inferRelationFromPartyPosition('author'),
            partyPosition: 'author',
            score: m.score.toFixed(3),
            rationale,
            matchSource: m.matchSource,
            reviewStatus: 'pending',
          })
          .returning({ id: commitmentParliamentLinks.id });

        if (link) {
          await db.insert(aiReviewQueue).values({
            taskType: 'parliament_match',
            targetTable: 'commitment_parliament_links',
            targetId: link.id,
            proposedPayload: {
              linkId: link.id,
              kind: 'initiative',
              chamber: init.chamber,
              legislature: init.legislature,
              expediente: init.expediente,
              title: init.title,
              partyId: init.authorPartyId,
              partyName,
              commitmentId: m.commitment.id,
              commitmentCode: m.commitment.code,
              commitmentSummary: m.commitment.summary,
              relationType: 'proposes',
              partyPosition: 'author',
              score: m.score,
              rationale,
            },
            evidenceCitations: [
              { kind: init.chamber, expediente: init.expediente, sourceUrl: init.sourceUrl },
            ],
            provider: m.matchSource === 'lexical' ? 'deterministic' : 'pgvector',
            model: init.embeddingModel ?? 'lexical-tfidf',
            confidence: m.score.toFixed(3),
            status: 'pending',
          });
          proposedCount += 1;
        }
      }
    }

    // B) Cruzar votaciones nominales con compromisos de los partidos votantes
    for (const vote of votes) {
      const itemText = `${vote.title} ${vote.subject ?? ''}`;
      for (const grp of vote.groupSummary ?? []) {
        if (!grp.partySlug) continue;
        const partyId = lookups.partyIdBySlug.get(grp.partySlug);
        if (!partyId) continue;
        if (grp.majorityVote === 'absent') continue;

        const partyCommitments = commitmentsByParty.get(partyId) ?? [];
        if (partyCommitments.length === 0) continue;

        const scored = partyCommitments
          .map((c) => {
            const sameModel =
              vote.embedding &&
              c.embedding &&
              vote.embeddingModel &&
              vote.embeddingModel === c.embeddingModel;
            const cos = sameModel ? cosineSimilarity(vote.embedding, c.embedding) : null;
            const res = computeHybridParliamentScore({
              itemText,
              itemArea: vote.policyArea,
              commitmentText: `${c.summary} ${c.verbatimQuote}`,
              commitmentArea: c.policyArea,
              cosineSim: cos,
            });
            return { commitment: c, ...res };
          })
          .filter((s) => s.score >= minScore)
          .sort((a, b) => b.score - a.score)
          .slice(0, maxPerItem);

        for (const m of scored) {
          const relationType = inferRelationFromPartyPosition(grp.majorityVote);
          const partyName = lookups.partyShortById.get(partyId) ?? grp.groupCode;
          const voteLabel =
            grp.majorityVote === 'yes'
              ? 'votó SÍ'
              : grp.majorityVote === 'no'
                ? 'votó NO'
                : grp.majorityVote === 'abstain'
                  ? 'se ABSTUVO'
                  : 'tuvo voto dividido';
          const rationale = `${partyName} (${grp.groupCode}) ${voteLabel} (${grp.yes} sí / ${grp.no} no / ${grp.abstain} abst.) en "${vote.title.slice(0, 90)}" frente a ${m.commitment.code}.`;

          if (dryRun) {
            console.log(`[DRY-RUN vote] ${vote.voteExternalId} (${grp.groupCode}) ↔ ${m.commitment.code} (${m.score})`);
            proposedCount += 1;
            continue;
          }

          const existing = await db
            .select({ id: commitmentParliamentLinks.id })
            .from(commitmentParliamentLinks)
            .where(
              and(
                eq(commitmentParliamentLinks.commitmentId, m.commitment.id),
                eq(commitmentParliamentLinks.voteId, vote.id),
                eq(commitmentParliamentLinks.partyId, partyId),
              ),
            )
            .limit(1);
          if (existing.length > 0) continue;

          const [link] = await db
            .insert(commitmentParliamentLinks)
            .values({
              commitmentId: m.commitment.id,
              initiativeId: vote.initiativeId,
              voteId: vote.id,
              partyId,
              relationType,
              partyPosition: grp.majorityVote,
              score: m.score.toFixed(3),
              rationale,
              matchSource: m.matchSource,
              reviewStatus: 'pending',
            })
            .returning({ id: commitmentParliamentLinks.id });

          if (link) {
            await db.insert(aiReviewQueue).values({
              taskType: 'parliament_match',
              targetTable: 'commitment_parliament_links',
              targetId: link.id,
              proposedPayload: {
                linkId: link.id,
                kind: 'vote',
                chamber: vote.chamber,
                legislature: vote.legislature,
                voteExternalId: vote.voteExternalId,
                voteDate: vote.voteDate.toISOString(),
                title: vote.title,
                partyId,
                partyName,
                groupCode: grp.groupCode,
                commitmentId: m.commitment.id,
                commitmentCode: m.commitment.code,
                commitmentSummary: m.commitment.summary,
                relationType,
                partyPosition: grp.majorityVote,
                score: m.score,
                rationale,
              },
              evidenceCitations: [
                { kind: vote.chamber, voteExternalId: vote.voteExternalId, sourceUrl: vote.sourceUrl },
              ],
              provider: m.matchSource === 'lexical' ? 'deterministic' : 'pgvector',
              model: vote.embeddingModel ?? 'lexical-tfidf',
              confidence: m.score.toFixed(3),
              status: 'pending',
            });
            proposedCount += 1;
          }
        }
      }
    }

    console.log(
      `[match-parliament${dryRun ? ' DRY-RUN' : ''}] Evaluadas ${initiatives.length} iniciativas y ${votes.length} votaciones → ${proposedCount} cruces propuestos.`,
    );

    if (!dryRun && run.id) {
      await db
        .update(ingestionRuns)
        .set({
          status: 'succeeded',
          itemsProcessed: initiatives.length + votes.length,
          itemsCreated: proposedCount,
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
