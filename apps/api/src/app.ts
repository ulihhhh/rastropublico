import crypto from 'node:crypto';
import {
  aiReviewQueue,
  auditReports,
  caseEvents,
  caseLinks,
  cnmvFilings,
  commitmentLegalMatches,
  commitmentParliamentLinks,
  conflictResolutions,
  constitutionalCases,
  db,
  defaultScoreForImportance,
  governmentTerms,
  indicatorDefinitions,
  indicatorObservations,
  ingestionRuns,
  legalActs,
  manifestoCommitments,
  manifestoDocuments,
  organizationAliases,
  organizations,
  parliamentaryGroups,
  parliamentaryInitiatives,
  parliamentaryVoteRecords,
  parliamentaryVotes,
  parties,
  publicContracts,
  publicStatements,
  resolveGovernmentTermForDate,
  scoreCommitmentRelevance,
  sources,
  stateShareholdings,
  statementCommitmentLinks,
  subsidyCalls,
  subsidyGrants,
  trackedCases,
  type CaseEventVerificationTier,
  type ImportanceLevel,
  type OfficialAnchor,
} from '@rastropublico/db';
import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import {
  slugifyCaseText,
  validateCaseIntakeBody,
  verifyBoeIdWithAeboe,
} from './cases.js';
import {
  STATEMENT_RELATION_TYPES,
  validateStatementDecisionBody,
  validateStatementIntakeBody,
} from './statements.js';
import {
  previousYearKey,
  summarizeIndicatorSeries,
  validateObservationUpsertBody,
} from './indicators.js';
import {
  PARLIAMENT_RELATION_TYPES,
  parseParliamentFilters,
  summarizePartyVotes,
} from './parliament.js';
import { parseProcurementFilters, summarizeProcurementMetrics } from './procurement.js';
import { parseGovernanceFilters, summarizeShareholdingsByHolder } from './governance.js';
import { parseTerritorialFilters, summarizeCasesByCcaa } from './territorial.js';

export type ReviewDecisionAction = 'approve' | 'edit' | 'reject';

export interface EditedCommitmentPayload {
  policyArea?: string;
  actionType?: string;
  summary?: string;
  verbatimQuote?: string;
  pageNumber?: number | null;
  fulfillmentStatus?: string;
  importanceLevel?: ImportanceLevel;
  relevanceScore?: number;
  relationType?:
    | 'enacts'
    | 'advances'
    | 'partial'
    | 'contradicts'
    | 'related'
    | 'reaffirms'
    | 'softens'
    | 'contradicts_rhetoric'
    | 'clarifies'
    | 'contextual'
    | 'proposes'
    | 'votes_in_favor'
    | 'votes_against'
    | 'abstains'
    | 'amends'
    | 'vetoes';
  title?: string;
  verificationTier?: CaseEventVerificationTier;
}

export interface ReviewDecisionInput {
  action: ReviewDecisionAction;
  reviewerNotes?: string;
  editedPayload?: EditedCommitmentPayload;
}

export interface BulkReviewDecisionInput {
  ids: number[];
  action: 'approve' | 'reject';
  reviewerNotes?: string;
}

export interface ApproveByFilterInput {
  party?: string;
  policyArea?: string;
  actionType?: string;
  importance?: string;
  quoteStatus?: string;
  minConfidence?: number;
  maxConfidence?: number;
  q?: string;
  reviewerNotes?: string;
}

const VALID_ACTIONS = new Set<ReviewDecisionAction>(['approve', 'edit', 'reject']);
const VALID_IMPORTANCE = new Set<ImportanceLevel>(['high', 'medium', 'low']);
const VALID_QUOTE_STATUSES = new Set(['verified', 'page_mismatch', 'partial', 'unverified', 'pending']);
const VALID_RELATION_TYPES = new Set(['enacts', 'advances', 'partial', 'contradicts', 'related']);
const VALID_BOE_RELATION_TYPES = new Set(['enacts', 'advances', 'partial', 'contradicts', 'related']);
const VALID_VERIFICATION_TIERS = new Set<CaseEventVerificationTier>([
  'primary_official',
  'corroborated_official',
  'press_only',
  'classified_no_public_record',
]);

export function verifyAdminToken(
  expectedToken: string | undefined,
  authHeader: string | undefined,
  altHeader: string | undefined,
): boolean {
  const secret = expectedToken?.trim();
  if (!secret) return true;

  let provided = altHeader?.trim() ?? '';
  if (!provided && authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match) provided = match[1].trim();
  }
  if (!provided) return false;

  const expectedBuf = Buffer.from(secret, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function validateReviewDecisionBody(
  body: unknown,
): { ok: true; value: ReviewDecisionInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'El cuerpo debe ser un objeto JSON' };
  }
  const raw = body as Record<string, unknown>;
  if (typeof raw.action !== 'string' || !VALID_ACTIONS.has(raw.action as ReviewDecisionAction)) {
    return { ok: false, error: 'action debe ser "approve", "edit" o "reject"' };
  }

  const action = raw.action as ReviewDecisionAction;
  const reviewerNotes =
    typeof raw.reviewerNotes === 'string' ? raw.reviewerNotes.trim().slice(0, 2000) : undefined;

  let editedPayload: EditedCommitmentPayload | undefined;
  if (raw.editedPayload !== undefined) {
    if (!raw.editedPayload || typeof raw.editedPayload !== 'object') {
      return { ok: false, error: 'editedPayload debe ser un objeto' };
    }
    const ep = raw.editedPayload as Record<string, unknown>;
    editedPayload = {};
    if (typeof ep.policyArea === 'string' && ep.policyArea.trim()) {
      editedPayload.policyArea = ep.policyArea.trim();
    }
    if (typeof ep.actionType === 'string' && ep.actionType.trim()) {
      editedPayload.actionType = ep.actionType.trim();
    }
    if (typeof ep.summary === 'string' && ep.summary.trim()) {
      editedPayload.summary = ep.summary.trim();
    }
    if (typeof ep.verbatimQuote === 'string' && ep.verbatimQuote.trim()) {
      editedPayload.verbatimQuote = ep.verbatimQuote.trim();
    }
    if (typeof ep.pageNumber === 'number' && Number.isInteger(ep.pageNumber) && ep.pageNumber > 0) {
      editedPayload.pageNumber = ep.pageNumber;
    } else if (ep.pageNumber === null) {
      editedPayload.pageNumber = null;
    }
    if (typeof ep.fulfillmentStatus === 'string' && ep.fulfillmentStatus.trim()) {
      editedPayload.fulfillmentStatus = ep.fulfillmentStatus.trim();
    }
    if (typeof ep.importanceLevel === 'string') {
      const lvl = ep.importanceLevel.trim() as ImportanceLevel;
      if (!VALID_IMPORTANCE.has(lvl)) {
        return { ok: false, error: 'importanceLevel debe ser "high", "medium" o "low"' };
      }
      editedPayload.importanceLevel = lvl;
    }
    if (typeof ep.relevanceScore === 'number') {
      if (!Number.isInteger(ep.relevanceScore) || ep.relevanceScore < 0 || ep.relevanceScore > 100) {
        return { ok: false, error: 'relevanceScore debe ser un entero entre 0 y 100' };
      }
      editedPayload.relevanceScore = ep.relevanceScore;
    }
    if (typeof ep.relationType === 'string') {
      const rel = ep.relationType.trim();
      if (
        !VALID_BOE_RELATION_TYPES.has(rel) &&
        !STATEMENT_RELATION_TYPES.has(rel) &&
        !PARLIAMENT_RELATION_TYPES.has(rel as never)
      ) {
        return {
          ok: false,
          error:
            'relationType no reconocido para BOE, declaraciones o actividad parlamentaria',
        };
      }
      editedPayload.relationType = rel as EditedCommitmentPayload['relationType'];
    }
    if (typeof ep.title === 'string' && ep.title.trim()) {
      editedPayload.title = ep.title.trim().slice(0, 360);
    }
    if (typeof ep.verificationTier === 'string') {
      const tier = ep.verificationTier.trim() as CaseEventVerificationTier;
      if (!VALID_VERIFICATION_TIERS.has(tier)) {
        return {
          ok: false,
          error:
            'verificationTier debe ser primary_official, corroborated_official, press_only o classified_no_public_record',
        };
      }
      editedPayload.verificationTier = tier;
    }
  }

  if (action === 'edit' && (!editedPayload || Object.keys(editedPayload).length === 0)) {
    return { ok: false, error: 'action "edit" requiere al menos un campo en editedPayload' };
  }

  return { ok: true, value: { action, reviewerNotes, editedPayload } };
}

export function validateBulkDecisionBody(
  body: unknown,
): { ok: true; value: BulkReviewDecisionInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'El cuerpo debe ser un objeto JSON' };
  }
  const raw = body as Record<string, unknown>;
  if (raw.action !== 'approve' && raw.action !== 'reject') {
    return { ok: false, error: 'action en lote debe ser "approve" o "reject"' };
  }
  if (!Array.isArray(raw.ids) || raw.ids.length === 0 || raw.ids.length > 100) {
    return { ok: false, error: 'ids debe ser un array de entre 1 y 100 enteros positivos' };
  }
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const item of raw.ids) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item <= 0) {
      return { ok: false, error: 'Todos los ids deben ser enteros positivos' };
    }
    if (!seen.has(item)) {
      seen.add(item);
      ids.push(item);
    }
  }
  const reviewerNotes =
    typeof raw.reviewerNotes === 'string' ? raw.reviewerNotes.trim().slice(0, 2000) : undefined;

  return { ok: true, value: { ids, action: raw.action, reviewerNotes } };
}

export function validateApproveByFilterBody(
  body: unknown,
): { ok: true; value: ApproveByFilterInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'El cuerpo debe ser un objeto JSON' };
  }
  const raw = body as Record<string, unknown>;
  const quoteStatus = typeof raw.quoteStatus === 'string' ? raw.quoteStatus.trim() : '';
  if (quoteStatus !== 'verified') {
    return {
      ok: false,
      error: 'La aprobación masiva por filtro requiere quoteStatus="verified" (cita verificada en PDF)',
    };
  }
  const out: ApproveByFilterInput = { quoteStatus: 'verified' };
  if (typeof raw.party === 'string' && raw.party.trim() && raw.party !== 'all') {
    out.party = raw.party.trim();
  }
  if (typeof raw.policyArea === 'string' && raw.policyArea.trim() && raw.policyArea !== 'all') {
    out.policyArea = raw.policyArea.trim();
  }
  if (typeof raw.actionType === 'string' && raw.actionType.trim() && raw.actionType !== 'all') {
    out.actionType = raw.actionType.trim();
  }
  if (typeof raw.importance === 'string' && raw.importance.trim() && raw.importance !== 'all') {
    out.importance = raw.importance.trim();
  }
  if (typeof raw.minConfidence === 'number' && Number.isFinite(raw.minConfidence)) {
    out.minConfidence = Math.max(0, Math.min(1, raw.minConfidence));
  }
  if (typeof raw.maxConfidence === 'number' && Number.isFinite(raw.maxConfidence)) {
    out.maxConfidence = Math.max(0, Math.min(1, raw.maxConfidence));
  }
  if (typeof raw.q === 'string' && raw.q.trim()) {
    out.q = raw.q.trim().slice(0, 200);
  }
  if (typeof raw.reviewerNotes === 'string' && raw.reviewerNotes.trim()) {
    out.reviewerNotes = raw.reviewerNotes.trim().slice(0, 2000);
  }
  return { ok: true, value: out };
}

function isAuthorizedAdmin(c: Context): boolean {
  return verifyAdminToken(
    process.env.ADMIN_API_TOKEN,
    c.req.header('authorization'),
    c.req.header('x-admin-token'),
  );
}

function parseBoundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(min, Math.trunc(n)), max);
}

export function parseComparePartiesParam(
  raw: string | undefined,
  availableSlugs: string[],
  maxParties = 4,
): string[] {
  const availableSet = new Set(availableSlugs);
  if (raw && raw.trim()) {
    const picked: string[] = [];
    const seen = new Set<string>();
    for (const part of raw.split(',')) {
      const slug = part.trim().toLowerCase();
      if (!slug || seen.has(slug) || !availableSet.has(slug)) continue;
      seen.add(slug);
      picked.push(slug);
      if (picked.length >= maxParties) break;
    }
    if (picked.length > 0) return picked;
  }
  return availableSlugs.slice(0, Math.min(3, maxParties));
}

export interface FulfillmentStatusCounts {
  enacted: number;
  in_progress: number;
  partial: number;
  pending: number;
  contradicted: number;
  abandoned: number;
}

export function buildFulfillmentStatusCounts(
  rows: Array<{ fulfillmentStatus: string; count: number }>,
): FulfillmentStatusCounts & { total: number; activeCount: number; progressRatePct: number } {
  const counts: FulfillmentStatusCounts = {
    enacted: 0,
    in_progress: 0,
    partial: 0,
    pending: 0,
    contradicted: 0,
    abandoned: 0,
  };
  let total = 0;
  for (const r of rows) {
    const n = Number(r.count) || 0;
    total += n;
    if (r.fulfillmentStatus in counts) {
      counts[r.fulfillmentStatus as keyof FulfillmentStatusCounts] += n;
    }
  }
  const activeCount = counts.enacted + counts.in_progress + counts.partial;
  const progressRatePct = total > 0 ? Math.round((activeCount / total) * 1000) / 10 : 0;
  return { ...counts, total, activeCount, progressRatePct };
}

export function createApp() {
  const app = new Hono();

  app.use('/api/*', cors());

  app.get('/api/health', async (c) => {
    try {
      const result = await db.execute(sql`SELECT now() AS server_time`);
      const serverTime =
        (result.rows[0] as { server_time?: string } | undefined)?.server_time ?? null;
      return c.json({ ok: true, service: 'rastropublico-api', dbTime: serverTime });
    } catch (err) {
      return c.json(
        {
          ok: false,
          error: err instanceof Error ? err.message : 'Database check failed',
        },
        500,
      );
    }
  });

  app.get('/api/overview', async (c) => {
    const [partyRows, manifestoRows, sourceRows, recentRuns, pendingReviews, termRows] =
      await Promise.all([
        db.select().from(parties).orderBy(desc(parties.seatsCongress29n)),
        db
          .select({
            id: manifestoDocuments.id,
            partyId: manifestoDocuments.partyId,
            partySlug: parties.slug,
            partyShortName: parties.shortName,
            partyColor: parties.colorHex,
            electionSlug: manifestoDocuments.electionSlug,
            documentKind: manifestoDocuments.documentKind,
            title: manifestoDocuments.title,
            officialUrl: manifestoDocuments.officialUrl,
            fallbackPageUrl: manifestoDocuments.fallbackPageUrl,
            localRelPath: manifestoDocuments.localRelPath,
            sha256: manifestoDocuments.sha256,
            fileSizeBytes: manifestoDocuments.fileSizeBytes,
            pageCount: manifestoDocuments.pageCount,
            status: manifestoDocuments.status,
            downloadedAt: manifestoDocuments.downloadedAt,
            notes: manifestoDocuments.notes,
          })
          .from(manifestoDocuments)
          .innerJoin(parties, eq(manifestoDocuments.partyId, parties.id))
          .orderBy(desc(parties.seatsCongress29n)),
        db.select().from(sources).orderBy(sources.name),
        db
          .select()
          .from(ingestionRuns)
          .orderBy(desc(ingestionRuns.startedAt))
          .limit(10),
        db
          .select()
          .from(aiReviewQueue)
          .where(eq(aiReviewQueue.status, 'pending'))
          .orderBy(desc(aiReviewQueue.createdAt))
          .limit(20),
        db.select().from(governmentTerms).orderBy(desc(governmentTerms.startsAt)),
      ]);

    const [commitmentStats] = await db
      .select({
        total: sql<number>`count(*)::int`,
        published: sql<number>`count(*) FILTER (WHERE ${manifestoCommitments.reviewStatus} = 'published')::int`,
        highImportance: sql<number>`count(*) FILTER (WHERE ${manifestoCommitments.importanceLevel} = 'high')::int`,
        quoteVerified: sql<number>`count(*) FILTER (WHERE ${manifestoCommitments.quoteVerificationStatus} = 'verified')::int`,
      })
      .from(manifestoCommitments);

    const [boeStats] = await db
      .select({
        total: sql<number>`count(*)::int`,
        relevant: sql<number>`count(*) FILTER (WHERE ${legalActs.isRelevant} = true)::int`,
      })
      .from(legalActs);

    const [matchStats] = await db
      .select({
        total: sql<number>`count(*)::int`,
        approved: sql<number>`count(*) FILTER (WHERE ${commitmentLegalMatches.reviewStatus} = 'approved')::int`,
        quoteVerified: sql<number>`count(*) FILTER (WHERE ${commitmentLegalMatches.boeQuoteStatus} = 'verified')::int`,
      })
      .from(commitmentLegalMatches);

    const [{ total: pendingReviewsTotal }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(aiReviewQueue)
      .where(eq(aiReviewQueue.status, 'pending'));

    const [caseStats] = await db
      .select({
        total: sql<number>`count(*)::int`,
        published: sql<number>`count(*) FILTER (WHERE ${trackedCases.reviewStatus} = 'published')::int`,
      })
      .from(trackedCases);

    const [{ total: caseEventsTotal }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(caseEvents);

    const [{ total: organizationsTotal }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(organizations);

    const [statementStats] = await db
      .select({
        total: sql<number>`count(*) FILTER (WHERE ${publicStatements.reviewStatus} <> 'rejected')::int`,
        published: sql<number>`count(*) FILTER (WHERE ${publicStatements.reviewStatus} = 'published')::int`,
      })
      .from(publicStatements);

    const [{ total: indicatorsTotal }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(indicatorDefinitions);

    const [{ total: indicatorObsTotal }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(indicatorObservations);

    return c.json({
      stats: {
        partiesCount: partyRows.length,
        manifestosTotal: manifestoRows.length,
        manifestosArchived: manifestoRows.filter(
          (m) => m.status === 'archived' || m.status === 'extracted',
        ).length,
        commitmentsCount: commitmentStats?.total ?? 0,
        commitmentsPublishedCount: commitmentStats?.published ?? 0,
        commitmentsHighCount: commitmentStats?.highImportance ?? 0,
        commitmentsQuoteVerifiedCount: commitmentStats?.quoteVerified ?? 0,
        legalActsCount: boeStats?.total ?? 0,
        legalActsRelevantCount: boeStats?.relevant ?? 0,
        legalMatchesTotalCount: matchStats?.total ?? 0,
        legalMatchesApprovedCount: matchStats?.approved ?? 0,
        legalMatchesQuoteVerifiedCount: matchStats?.quoteVerified ?? 0,
        casesCount: caseStats?.total ?? 0,
        casesPublishedCount: caseStats?.published ?? 0,
        caseEventsCount: caseEventsTotal ?? 0,
        organizationsCount: organizationsTotal ?? 0,
        statementsCount: statementStats?.total ?? 0,
        statementsPublishedCount: statementStats?.published ?? 0,
        indicatorsCount: indicatorsTotal ?? 0,
        indicatorObservationsCount: indicatorObsTotal ?? 0,
        sourcesCount: sourceRows.length,
        pendingReviewsCount: pendingReviewsTotal ?? pendingReviews.length,
        adminAuthRequired: Boolean(process.env.ADMIN_API_TOKEN?.trim()),
      },
      parties: partyRows,
      manifestos: manifestoRows,
      sources: sourceRows,
      governmentTerms: termRows,
      recentRuns,
      pendingReviews,
    });
  });

  app.get('/api/governments', async (c) => {
    const rows = await db.select().from(governmentTerms).orderBy(desc(governmentTerms.startsAt));
    return c.json({ data: rows });
  });

  app.get('/api/parties', async (c) => {
    const rows = await db.select().from(parties).orderBy(desc(parties.seatsCongress29n));
    return c.json({ data: rows });
  });

  app.get('/api/manifestos', async (c) => {
    const rows = await db
      .select({
        id: manifestoDocuments.id,
        partySlug: parties.slug,
        partyShortName: parties.shortName,
        partyColor: parties.colorHex,
        title: manifestoDocuments.title,
        officialUrl: manifestoDocuments.officialUrl,
        fallbackPageUrl: manifestoDocuments.fallbackPageUrl,
        localRelPath: manifestoDocuments.localRelPath,
        sha256: manifestoDocuments.sha256,
        fileSizeBytes: manifestoDocuments.fileSizeBytes,
        pageCount: manifestoDocuments.pageCount,
        status: manifestoDocuments.status,
        downloadedAt: manifestoDocuments.downloadedAt,
        notes: manifestoDocuments.notes,
      })
      .from(manifestoDocuments)
      .innerJoin(parties, eq(manifestoDocuments.partyId, parties.id))
      .orderBy(desc(parties.seatsCongress29n));
    return c.json({ data: rows });
  });

  app.get('/api/commitments', async (c) => {
    const partySlug = c.req.query('party')?.trim();
    const policyArea = c.req.query('policyArea')?.trim();
    const actionType = c.req.query('actionType')?.trim();
    const importance = c.req.query('importance')?.trim();
    const quoteStatus = c.req.query('quoteStatus')?.trim();
    const reviewStatus = c.req.query('reviewStatus')?.trim() ?? 'all';
    const q = c.req.query('q')?.trim();
    const sort = c.req.query('sort')?.trim() ?? 'relevance_desc';
    const limit = parseBoundedInt(c.req.query('limit'), 40, 1, 200);
    const offset = parseBoundedInt(c.req.query('offset'), 0, 0, 100000);

    const conditions: SQL[] = [];
    if (partySlug && partySlug !== 'all') {
      conditions.push(eq(parties.slug, partySlug));
    }
    if (policyArea && policyArea !== 'all') {
      conditions.push(eq(manifestoCommitments.policyArea, policyArea));
    }
    if (actionType && actionType !== 'all') {
      conditions.push(eq(manifestoCommitments.actionType, actionType));
    }
    if (importance && importance !== 'all') {
      conditions.push(eq(manifestoCommitments.importanceLevel, importance));
    }
    if (quoteStatus && quoteStatus !== 'all' && VALID_QUOTE_STATUSES.has(quoteStatus)) {
      conditions.push(eq(manifestoCommitments.quoteVerificationStatus, quoteStatus));
    }
    if (reviewStatus && reviewStatus !== 'all') {
      conditions.push(eq(manifestoCommitments.reviewStatus, reviewStatus));
    }
    if (q) {
      const pattern = `%${q}%`;
      const searchCond = or(
        ilike(manifestoCommitments.summary, pattern),
        ilike(manifestoCommitments.verbatimQuote, pattern),
        ilike(manifestoCommitments.code, pattern),
      );
      if (searchCond) conditions.push(searchCond);
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const orderByClauses =
      sort === 'relevance_asc'
        ? [asc(manifestoCommitments.relevanceScore), asc(manifestoCommitments.id)]
        : sort === 'page_asc'
          ? [asc(manifestoCommitments.pageNumber), asc(manifestoCommitments.id)]
          : sort === 'recent'
            ? [desc(manifestoCommitments.updatedAt), desc(manifestoCommitments.id)]
            : [desc(manifestoCommitments.relevanceScore), asc(manifestoCommitments.id)];

    const [rows, [{ total }]] = await Promise.all([
      db
        .select({
          id: manifestoCommitments.id,
          manifestoId: manifestoCommitments.manifestoId,
          partyId: manifestoCommitments.partyId,
          partySlug: parties.slug,
          partyShortName: parties.shortName,
          partyColor: parties.colorHex,
          manifestoTitle: manifestoDocuments.title,
          localRelPath: manifestoDocuments.localRelPath,
          code: manifestoCommitments.code,
          policyArea: manifestoCommitments.policyArea,
          actionType: manifestoCommitments.actionType,
          summary: manifestoCommitments.summary,
          verbatimQuote: manifestoCommitments.verbatimQuote,
          pageNumber: manifestoCommitments.pageNumber,
          fulfillmentStatus: manifestoCommitments.fulfillmentStatus,
          reviewStatus: manifestoCommitments.reviewStatus,
          relevanceScore: manifestoCommitments.relevanceScore,
          importanceLevel: manifestoCommitments.importanceLevel,
          relevanceMeta: manifestoCommitments.relevanceMeta,
          quoteVerificationStatus: manifestoCommitments.quoteVerificationStatus,
          quoteVerificationMeta: manifestoCommitments.quoteVerificationMeta,
          createdAt: manifestoCommitments.createdAt,
          updatedAt: manifestoCommitments.updatedAt,
        })
        .from(manifestoCommitments)
        .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
        .innerJoin(manifestoDocuments, eq(manifestoCommitments.manifestoId, manifestoDocuments.id))
        .where(whereClause)
        .orderBy(...orderByClauses)
        .limit(limit)
        .offset(offset),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(manifestoCommitments)
        .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
        .where(whereClause),
    ]);

    return c.json({ data: rows, count: rows.length, total: total ?? rows.length, limit, offset });
  });

  app.get('/api/commitments/:id/similar', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID de compromiso inválido' }, 400);
    }

    const limit = parseBoundedInt(c.req.query('limit'), 8, 1, 20);
    const sameAreaOnly = c.req.query('sameAreaOnly') === 'true';
    const includeSameParty = c.req.query('includeSameParty') === 'true';
    const minSimRaw = Number(c.req.query('minSimilarity'));
    const minSimilarity = Number.isFinite(minSimRaw) ? Math.max(0, Math.min(1, minSimRaw)) : 0.4;

    const [source] = await db
      .select({
        id: manifestoCommitments.id,
        partyId: manifestoCommitments.partyId,
        partySlug: parties.slug,
        partyShortName: parties.shortName,
        partyColor: parties.colorHex,
        code: manifestoCommitments.code,
        policyArea: manifestoCommitments.policyArea,
        summary: manifestoCommitments.summary,
        embedding: manifestoCommitments.embedding,
        embeddingModel: manifestoCommitments.embeddingModel,
      })
      .from(manifestoCommitments)
      .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
      .where(eq(manifestoCommitments.id, id))
      .limit(1);

    if (!source) {
      return c.json({ error: 'Compromiso no encontrado' }, 404);
    }
    if (!source.embedding || !source.embeddingModel) {
      return c.json({
        source: {
          id: source.id,
          code: source.code,
          partySlug: source.partySlug,
          partyShortName: source.partyShortName,
          policyArea: source.policyArea,
          summary: source.summary,
        },
        embeddingModel: null,
        data: [],
      });
    }

    const vecLiteral = `[${source.embedding.join(',')}]`;
    const similarityExpr = sql<number>`(1 - (${manifestoCommitments.embedding} <=> ${vecLiteral}::vector))::float8`;

    const conditions: SQL[] = [
      eq(manifestoCommitments.reviewStatus, 'published'),
      eq(manifestoCommitments.embeddingModel, source.embeddingModel),
      sql`${manifestoCommitments.id} <> ${source.id}`,
      sql`${manifestoCommitments.embedding} IS NOT NULL`,
      sql`(1 - (${manifestoCommitments.embedding} <=> ${vecLiteral}::vector)) >= ${minSimilarity}`,
    ];
    if (!includeSameParty) {
      conditions.push(sql`${manifestoCommitments.partyId} <> ${source.partyId}`);
    }
    if (sameAreaOnly) {
      conditions.push(eq(manifestoCommitments.policyArea, source.policyArea));
    }

    const rows = await db
      .select({
        id: manifestoCommitments.id,
        code: manifestoCommitments.code,
        partySlug: parties.slug,
        partyShortName: parties.shortName,
        partyColor: parties.colorHex,
        policyArea: manifestoCommitments.policyArea,
        actionType: manifestoCommitments.actionType,
        summary: manifestoCommitments.summary,
        verbatimQuote: manifestoCommitments.verbatimQuote,
        pageNumber: manifestoCommitments.pageNumber,
        fulfillmentStatus: manifestoCommitments.fulfillmentStatus,
        importanceLevel: manifestoCommitments.importanceLevel,
        relevanceScore: manifestoCommitments.relevanceScore,
        quoteVerificationStatus: manifestoCommitments.quoteVerificationStatus,
        similarity: similarityExpr,
      })
      .from(manifestoCommitments)
      .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
      .where(and(...conditions))
      .orderBy(sql`${manifestoCommitments.embedding} <=> ${vecLiteral}::vector`)
      .limit(limit);

    return c.json({
      source: {
        id: source.id,
        code: source.code,
        partySlug: source.partySlug,
        partyShortName: source.partyShortName,
        partyColor: source.partyColor,
        policyArea: source.policyArea,
        summary: source.summary,
      },
      embeddingModel: source.embeddingModel,
      data: rows.map((r) => ({
        ...r,
        similarity: Math.round(Number(r.similarity) * 1000) / 1000,
      })),
    });
  });

  app.get('/api/compare', async (c) => {
    const rawParties = c.req.query('parties');
    const policyArea = c.req.query('policyArea')?.trim() ?? 'all';
    const actionType = c.req.query('actionType')?.trim() ?? 'all';
    const importance = c.req.query('importance')?.trim() ?? 'all';
    const q = c.req.query('q')?.trim() ?? '';
    const limitPerParty = parseBoundedInt(c.req.query('limitPerParty'), 12, 1, 30);

    const availablePartiesRows = await db
      .select({
        id: parties.id,
        slug: parties.slug,
        shortName: parties.shortName,
        fullName: parties.fullName,
        colorHex: parties.colorHex,
        seatsCongress29n: parties.seatsCongress29n,
        publishedCount: sql<number>`count(${manifestoCommitments.id})::int`,
        highCount: sql<number>`count(*) FILTER (WHERE ${manifestoCommitments.importanceLevel} = 'high')::int`,
      })
      .from(parties)
      .innerJoin(
        manifestoCommitments,
        and(
          eq(manifestoCommitments.partyId, parties.id),
          eq(manifestoCommitments.reviewStatus, 'published'),
        ),
      )
      .groupBy(parties.id)
      .orderBy(desc(parties.seatsCongress29n), asc(parties.shortName));

    const availableSlugs = availablePartiesRows.map((p) => p.slug);
    const selectedSlugs = parseComparePartiesParam(rawParties, availableSlugs, 4);
    const partyBySlug = new Map(availablePartiesRows.map((p) => [p.slug, p]));

    if (selectedSlugs.length === 0) {
      return c.json({
        availableParties: availablePartiesRows,
        selectedParties: [],
        areaBreakdown: [],
        columns: [],
      });
    }

    const selectedPartyIds = selectedSlugs
      .map((s) => partyBySlug.get(s)?.id)
      .filter((id): id is number => typeof id === 'number');

    const areaRows = await db
      .select({
        policyArea: manifestoCommitments.policyArea,
        partySlug: parties.slug,
        count: sql<number>`count(*)::int`,
        highCount: sql<number>`count(*) FILTER (WHERE ${manifestoCommitments.importanceLevel} = 'high')::int`,
      })
      .from(manifestoCommitments)
      .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
      .where(
        and(
          eq(manifestoCommitments.reviewStatus, 'published'),
          inArray(manifestoCommitments.partyId, selectedPartyIds),
        ),
      )
      .groupBy(manifestoCommitments.policyArea, parties.slug);

    const areaMap = new Map<
      string,
      { policyArea: string; total: number; countsByParty: Record<string, number> }
    >();
    for (const row of areaRows) {
      const existing = areaMap.get(row.policyArea) ?? {
        policyArea: row.policyArea,
        total: 0,
        countsByParty: Object.fromEntries(selectedSlugs.map((s) => [s, 0])),
      };
      existing.countsByParty[row.partySlug] = row.count;
      existing.total += row.count;
      areaMap.set(row.policyArea, existing);
    }
    const areaBreakdown = Array.from(areaMap.values()).sort((a, b) => b.total - a.total);

    const approvedMatchCounts = await db
      .select({
        commitmentId: commitmentLegalMatches.commitmentId,
        approvedMatches: sql<number>`count(*)::int`,
      })
      .from(commitmentLegalMatches)
      .where(eq(commitmentLegalMatches.reviewStatus, 'approved'))
      .groupBy(commitmentLegalMatches.commitmentId);
    const matchCountByCommitment = new Map(
      approvedMatchCounts.map((r) => [r.commitmentId, r.approvedMatches]),
    );

    const columns = await Promise.all(
      selectedSlugs.map(async (slug) => {
        const party = partyBySlug.get(slug)!;
        const conditions: SQL[] = [
          eq(manifestoCommitments.partyId, party.id),
          eq(manifestoCommitments.reviewStatus, 'published'),
        ];
        if (policyArea !== 'all') {
          conditions.push(eq(manifestoCommitments.policyArea, policyArea));
        }
        if (actionType !== 'all') {
          conditions.push(eq(manifestoCommitments.actionType, actionType));
        }
        if (importance !== 'all') {
          conditions.push(eq(manifestoCommitments.importanceLevel, importance));
        }
        if (q) {
          const pattern = `%${q}%`;
          const searchCond = or(
            ilike(manifestoCommitments.summary, pattern),
            ilike(manifestoCommitments.verbatimQuote, pattern),
            ilike(manifestoCommitments.code, pattern),
          );
          if (searchCond) conditions.push(searchCond);
        }

        const whereClause = and(...conditions);
        const [items, [stats]] = await Promise.all([
          db
            .select({
              id: manifestoCommitments.id,
              code: manifestoCommitments.code,
              policyArea: manifestoCommitments.policyArea,
              actionType: manifestoCommitments.actionType,
              summary: manifestoCommitments.summary,
              verbatimQuote: manifestoCommitments.verbatimQuote,
              pageNumber: manifestoCommitments.pageNumber,
              fulfillmentStatus: manifestoCommitments.fulfillmentStatus,
              relevanceScore: manifestoCommitments.relevanceScore,
              importanceLevel: manifestoCommitments.importanceLevel,
              quoteVerificationStatus: manifestoCommitments.quoteVerificationStatus,
              hasEmbedding: sql<boolean>`${manifestoCommitments.embedding} IS NOT NULL`,
            })
            .from(manifestoCommitments)
            .where(whereClause)
            .orderBy(desc(manifestoCommitments.relevanceScore), asc(manifestoCommitments.id))
            .limit(limitPerParty),
          db
            .select({
              totalMatching: sql<number>`count(*)::int`,
              highCount: sql<number>`count(*) FILTER (WHERE ${manifestoCommitments.importanceLevel} = 'high')::int`,
            })
            .from(manifestoCommitments)
            .where(whereClause),
        ]);

        return {
          party: {
            id: party.id,
            slug: party.slug,
            shortName: party.shortName,
            fullName: party.fullName,
            colorHex: party.colorHex,
            seatsCongress29n: party.seatsCongress29n,
            publishedCount: party.publishedCount,
          },
          totalMatching: stats?.totalMatching ?? 0,
          highCount: stats?.highCount ?? 0,
          commitments: items.map((item) => ({
            ...item,
            approvedMatchesCount: matchCountByCommitment.get(item.id) ?? 0,
          })),
        };
      }),
    );

    return c.json({
      availableParties: availablePartiesRows,
      selectedParties: selectedSlugs,
      areaBreakdown,
      columns,
    });
  });

  app.get('/api/fulfillment', async (c) => {
    const termSlug = c.req.query('term')?.trim() ?? 'all';

    const [allTerms, partyRows, commitmentStatusRows, commitmentAreaRows] = await Promise.all([
      db.select().from(governmentTerms).orderBy(desc(governmentTerms.startsAt)),
      db.select().from(parties).orderBy(desc(parties.seatsCongress29n), asc(parties.shortName)),
      db
        .select({
          partyId: manifestoCommitments.partyId,
          fulfillmentStatus: manifestoCommitments.fulfillmentStatus,
          count: sql<number>`count(*)::int`,
          highCount: sql<number>`count(*) FILTER (WHERE ${manifestoCommitments.importanceLevel} = 'high')::int`,
          quoteVerifiedCount: sql<number>`count(*) FILTER (WHERE ${manifestoCommitments.quoteVerificationStatus} = 'verified')::int`,
        })
        .from(manifestoCommitments)
        .where(eq(manifestoCommitments.reviewStatus, 'published'))
        .groupBy(manifestoCommitments.partyId, manifestoCommitments.fulfillmentStatus),
      db
        .select({
          partyId: manifestoCommitments.partyId,
          policyArea: manifestoCommitments.policyArea,
          total: sql<number>`count(*)::int`,
          activeCount: sql<number>`count(*) FILTER (WHERE ${manifestoCommitments.fulfillmentStatus} IN ('enacted', 'in_progress', 'partial'))::int`,
        })
        .from(manifestoCommitments)
        .where(eq(manifestoCommitments.reviewStatus, 'published'))
        .groupBy(manifestoCommitments.partyId, manifestoCommitments.policyArea),
    ]);

    const selectedTerm =
      termSlug !== 'all' ? allTerms.find((t) => t.slug === termSlug) ?? null : null;

    const actWindowConditions: SQL[] = [];
    if (selectedTerm) {
      actWindowConditions.push(gte(legalActs.publishedAt, selectedTerm.startsAt));
      if (selectedTerm.endsAt) {
        actWindowConditions.push(lte(legalActs.publishedAt, selectedTerm.endsAt));
      }
    }
    const actWindowWhere = actWindowConditions.length > 0 ? and(...actWindowConditions) : undefined;

    const [boeWindowStats] = await db
      .select({
        total: sql<number>`count(*)::int`,
        relevant: sql<number>`count(*) FILTER (WHERE ${legalActs.isRelevant} = true)::int`,
      })
      .from(legalActs)
      .where(actWindowWhere);

    const approvedMatchConditions: SQL[] = [
      eq(commitmentLegalMatches.reviewStatus, 'approved'),
      ...actWindowConditions,
    ];

    const approvedMatches = await db
      .select({
        id: commitmentLegalMatches.id,
        relationType: commitmentLegalMatches.relationType,
        score: commitmentLegalMatches.score,
        rationale: commitmentLegalMatches.rationale,
        boeArticle: commitmentLegalMatches.boeArticle,
        boeQuote: commitmentLegalMatches.boeQuote,
        boeQuoteStatus: commitmentLegalMatches.boeQuoteStatus,
        analysisProvider: commitmentLegalMatches.analysisProvider,
        analysisModel: commitmentLegalMatches.analysisModel,
        commitmentId: manifestoCommitments.id,
        commitmentCode: manifestoCommitments.code,
        commitmentSummary: manifestoCommitments.summary,
        commitmentPolicyArea: manifestoCommitments.policyArea,
        commitmentFulfillmentStatus: manifestoCommitments.fulfillmentStatus,
        partyId: parties.id,
        partySlug: parties.slug,
        partyShortName: parties.shortName,
        partyColor: parties.colorHex,
        boeId: legalActs.boeId,
        boeTitle: legalActs.title,
        boeRank: legalActs.rank,
        boePublishedAt: legalActs.publishedAt,
        boeSourceUrl: legalActs.sourceUrl,
        boeXmlUrl: legalActs.xmlUrl,
      })
      .from(commitmentLegalMatches)
      .innerJoin(
        manifestoCommitments,
        eq(commitmentLegalMatches.commitmentId, manifestoCommitments.id),
      )
      .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
      .innerJoin(legalActs, eq(commitmentLegalMatches.legalActId, legalActs.id))
      .where(and(...approvedMatchConditions))
      .orderBy(desc(legalActs.publishedAt), desc(commitmentLegalMatches.score));

    const statusRowsByParty = new Map<number, typeof commitmentStatusRows>();
    for (const r of commitmentStatusRows) {
      const list = statusRowsByParty.get(r.partyId) ?? [];
      list.push(r);
      statusRowsByParty.set(r.partyId, list);
    }

    const areaRowsByParty = new Map<number, typeof commitmentAreaRows>();
    for (const r of commitmentAreaRows) {
      const list = areaRowsByParty.get(r.partyId) ?? [];
      list.push(r);
      areaRowsByParty.set(r.partyId, list);
    }

    const matchesByParty = new Map<number, typeof approvedMatches>();
    for (const m of approvedMatches) {
      const list = matchesByParty.get(m.partyId) ?? [];
      list.push(m);
      matchesByParty.set(m.partyId, list);
    }

    const activeGoverningSlugs = new Set(
      selectedTerm
        ? selectedTerm.governingPartySlugs
        : allTerms.flatMap((t) => t.governingPartySlugs),
    );

    const byParty = partyRows
      .map((party) => {
        const pStatusRows = statusRowsByParty.get(party.id) ?? [];
        const summary = buildFulfillmentStatusCounts(pStatusRows);
        const highImportanceCount = pStatusRows.reduce((acc, r) => acc + r.highCount, 0);
        const quoteVerifiedCount = pStatusRows.reduce((acc, r) => acc + r.quoteVerifiedCount, 0);
        const pMatches = matchesByParty.get(party.id) ?? [];
        const verifiedBoeQuotes = pMatches.filter((m) => m.boeQuoteStatus === 'verified').length;

        const matchCountByArea = new Map<string, number>();
        for (const m of pMatches) {
          matchCountByArea.set(
            m.commitmentPolicyArea,
            (matchCountByArea.get(m.commitmentPolicyArea) ?? 0) + 1,
          );
        }

        const byArea = (areaRowsByParty.get(party.id) ?? [])
          .map((a) => ({
            policyArea: a.policyArea,
            total: a.total,
            activeCount: a.activeCount,
            approvedMatches: matchCountByArea.get(a.policyArea) ?? 0,
          }))
          .sort((a, b) => b.activeCount - a.activeCount || b.total - a.total);

        return {
          party: {
            id: party.id,
            slug: party.slug,
            shortName: party.shortName,
            fullName: party.fullName,
            colorHex: party.colorHex,
            seatsCongress29n: party.seatsCongress29n,
            roleStatus: party.roleStatus,
          },
          isGoverningInTerm: activeGoverningSlugs.has(party.slug),
          totalCommitments: summary.total,
          highImportanceCount,
          quoteVerifiedCount,
          statusCounts: {
            enacted: summary.enacted,
            in_progress: summary.in_progress,
            partial: summary.partial,
            pending: summary.pending,
            contradicted: summary.contradicted,
            abandoned: summary.abandoned,
          },
          activeCount: summary.activeCount,
          progressRatePct: summary.progressRatePct,
          approvedBoeMatches: pMatches.length,
          verifiedBoeQuotes,
          byArea,
        };
      })
      .filter((entry) => entry.totalCommitments > 0);

    const globalSummary = buildFulfillmentStatusCounts(commitmentStatusRows);

    return c.json({
      terms: allTerms,
      selectedTerm,
      totals: {
        commitmentsPublished: globalSummary.total,
        activeCount: globalSummary.activeCount,
        progressRatePct: globalSummary.progressRatePct,
        statusCounts: {
          enacted: globalSummary.enacted,
          in_progress: globalSummary.in_progress,
          partial: globalSummary.partial,
          pending: globalSummary.pending,
          contradicted: globalSummary.contradicted,
          abandoned: globalSummary.abandoned,
        },
        approvedBoeMatches: approvedMatches.length,
        verifiedBoeQuotes: approvedMatches.filter((m) => m.boeQuoteStatus === 'verified').length,
        boeActsCount: boeWindowStats?.total ?? 0,
        boeRelevantCount: boeWindowStats?.relevant ?? 0,
      },
      byParty,
      recentApprovedMatches: approvedMatches.slice(0, 20),
    });
  });

  app.get('/api/sources', async (c) => {
    const rows = await db.select().from(sources).orderBy(sources.name);
    return c.json({ data: rows });
  });

  app.get('/api/boe', async (c) => {
    const section = c.req.query('section')?.trim();
    const rank = c.req.query('rank')?.trim();
    const policyArea = c.req.query('policyArea')?.trim();
    const termSlug = c.req.query('term')?.trim();
    const relevantOnly = c.req.query('relevantOnly') === 'true';
    const q = c.req.query('q')?.trim();
    const from = c.req.query('from')?.trim();
    const to = c.req.query('to')?.trim();
    const limit = parseBoundedInt(c.req.query('limit'), 30, 1, 100);
    const offset = parseBoundedInt(c.req.query('offset'), 0, 0, 100000);

    const allTerms = await db
      .select()
      .from(governmentTerms)
      .orderBy(desc(governmentTerms.startsAt));

    const conditions: SQL[] = [];
    if (section && section !== 'all') {
      conditions.push(eq(legalActs.sectionCode, section));
    }
    if (rank && rank !== 'all') {
      conditions.push(eq(legalActs.rank, rank));
    }
    if (policyArea && policyArea !== 'all') {
      conditions.push(eq(legalActs.policyArea, policyArea));
    }
    if (relevantOnly) {
      conditions.push(eq(legalActs.isRelevant, true));
    }
    if (termSlug && termSlug !== 'all') {
      const matchedTerm = allTerms.find((t) => t.slug === termSlug);
      if (matchedTerm) {
        conditions.push(gte(legalActs.publishedAt, matchedTerm.startsAt));
        if (matchedTerm.endsAt) {
          conditions.push(lte(legalActs.publishedAt, matchedTerm.endsAt));
        }
      }
    }
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) {
      conditions.push(gte(legalActs.publishedAt, new Date(`${from}T00:00:00Z`)));
    }
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
      conditions.push(lte(legalActs.publishedAt, new Date(`${to}T23:59:59Z`)));
    }
    if (q) {
      const pattern = `%${q}%`;
      const searchCond = or(
        ilike(legalActs.title, pattern),
        ilike(legalActs.boeId, pattern),
        ilike(legalActs.department, pattern),
        ilike(legalActs.epigraph, pattern),
      );
      if (searchCond) conditions.push(searchCond);
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [acts, [{ total }], rankRows] = await Promise.all([
      db
        .select()
        .from(legalActs)
        .where(whereClause)
        .orderBy(desc(legalActs.publishedAt), asc(legalActs.boeId))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(legalActs)
        .where(whereClause),
      db
        .selectDistinct({ rank: legalActs.rank })
        .from(legalActs)
        .orderBy(asc(legalActs.rank)),
    ]);

    const actIds = acts.map((a) => a.id);
    const matchRows =
      actIds.length > 0
        ? await db
            .select({
              id: commitmentLegalMatches.id,
              legalActId: commitmentLegalMatches.legalActId,
              commitmentId: commitmentLegalMatches.commitmentId,
              relationType: commitmentLegalMatches.relationType,
              score: commitmentLegalMatches.score,
              rationale: commitmentLegalMatches.rationale,
              boeArticle: commitmentLegalMatches.boeArticle,
              boeQuote: commitmentLegalMatches.boeQuote,
              boeQuoteStatus: commitmentLegalMatches.boeQuoteStatus,
              boeQuoteMeta: commitmentLegalMatches.boeQuoteMeta,
              analysisProvider: commitmentLegalMatches.analysisProvider,
              analysisModel: commitmentLegalMatches.analysisModel,
              reviewStatus: commitmentLegalMatches.reviewStatus,
              code: manifestoCommitments.code,
              summary: manifestoCommitments.summary,
              partySlug: parties.slug,
              partyShortName: parties.shortName,
              partyColor: parties.colorHex,
            })
            .from(commitmentLegalMatches)
            .innerJoin(
              manifestoCommitments,
              eq(commitmentLegalMatches.commitmentId, manifestoCommitments.id),
            )
            .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
            .where(inArray(commitmentLegalMatches.legalActId, actIds))
            .orderBy(desc(commitmentLegalMatches.score))
        : [];

    const matchesByActId = new Map<number, typeof matchRows>();
    for (const m of matchRows) {
      const list = matchesByActId.get(m.legalActId) ?? [];
      list.push(m);
      matchesByActId.set(m.legalActId, list);
    }

    const enriched = acts.map((act) => {
      const term = resolveGovernmentTermForDate(act.publishedAt, allTerms);
      return {
        ...act,
        governmentTerm: term
          ? {
              slug: term.slug,
              name: term.name,
              status: term.status,
              governingPartySlugs: term.governingPartySlugs,
            }
          : null,
        matches: matchesByActId.get(act.id) ?? [],
      };
    });

    return c.json({
      data: enriched,
      count: enriched.length,
      total: total ?? enriched.length,
      limit,
      offset,
      ranks: rankRows.map((r) => r.rank).filter((r): r is string => Boolean(r)),
    });
  });

  app.get('/api/matches', async (c) => {
    const reviewStatus = c.req.query('reviewStatus')?.trim() ?? 'approved';
    const partySlug = c.req.query('party')?.trim();
    const limit = parseBoundedInt(c.req.query('limit'), 50, 1, 200);
    const offset = parseBoundedInt(c.req.query('offset'), 0, 0, 100000);

    const conditions: SQL[] = [];
    if (reviewStatus && reviewStatus !== 'all') {
      conditions.push(eq(commitmentLegalMatches.reviewStatus, reviewStatus));
    }
    if (partySlug && partySlug !== 'all') {
      conditions.push(eq(parties.slug, partySlug));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const [rows, [{ total }]] = await Promise.all([
      db
        .select({
          id: commitmentLegalMatches.id,
          relationType: commitmentLegalMatches.relationType,
          score: commitmentLegalMatches.score,
          rationale: commitmentLegalMatches.rationale,
          boeArticle: commitmentLegalMatches.boeArticle,
          boeQuote: commitmentLegalMatches.boeQuote,
          boeQuoteStatus: commitmentLegalMatches.boeQuoteStatus,
          boeQuoteMeta: commitmentLegalMatches.boeQuoteMeta,
          analysisProvider: commitmentLegalMatches.analysisProvider,
          analysisModel: commitmentLegalMatches.analysisModel,
          matchSource: commitmentLegalMatches.matchSource,
          reviewStatus: commitmentLegalMatches.reviewStatus,
          createdAt: commitmentLegalMatches.createdAt,
          commitmentId: manifestoCommitments.id,
          commitmentCode: manifestoCommitments.code,
          commitmentSummary: manifestoCommitments.summary,
          commitmentPolicyArea: manifestoCommitments.policyArea,
          commitmentFulfillmentStatus: manifestoCommitments.fulfillmentStatus,
          partySlug: parties.slug,
          partyShortName: parties.shortName,
          partyColor: parties.colorHex,
          legalActId: legalActs.id,
          boeId: legalActs.boeId,
          boeTitle: legalActs.title,
          boeRank: legalActs.rank,
          boePublishedAt: legalActs.publishedAt,
          boeSourceUrl: legalActs.sourceUrl,
        })
        .from(commitmentLegalMatches)
        .innerJoin(
          manifestoCommitments,
          eq(commitmentLegalMatches.commitmentId, manifestoCommitments.id),
        )
        .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
        .innerJoin(legalActs, eq(commitmentLegalMatches.legalActId, legalActs.id))
        .where(whereClause)
        .orderBy(desc(commitmentLegalMatches.score), desc(legalActs.publishedAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(commitmentLegalMatches)
        .innerJoin(
          manifestoCommitments,
          eq(commitmentLegalMatches.commitmentId, manifestoCommitments.id),
        )
        .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
        .where(whereClause),
    ]);

    return c.json({ data: rows, count: rows.length, total: total ?? rows.length, limit, offset });
  });

  app.get('/api/admin/review-queue', async (c) => {
    const status = c.req.query('status')?.trim() ?? 'pending';
    const taskType = c.req.query('taskType')?.trim();
    const partySlug = c.req.query('party')?.trim();
    const policyArea = c.req.query('policyArea')?.trim();
    const actionType = c.req.query('actionType')?.trim();
    const importance = c.req.query('importance')?.trim();
    const quoteStatus = c.req.query('quoteStatus')?.trim();
    const q = c.req.query('q')?.trim();
    const minConfRaw = c.req.query('minConfidence')?.trim();
    const maxConfRaw = c.req.query('maxConfidence')?.trim();
    const sort = c.req.query('sort')?.trim() ?? 'relevance_desc';
    const limit = parseBoundedInt(c.req.query('limit'), 25, 1, 100);
    const offset = parseBoundedInt(c.req.query('offset'), 0, 0, 100000);

    const conditions: SQL[] = [];
    if (status && status !== 'all') {
      conditions.push(eq(aiReviewQueue.status, status));
    }
    if (taskType && taskType !== 'all') {
      conditions.push(eq(aiReviewQueue.taskType, taskType));
    }
    if (partySlug && partySlug !== 'all') {
      conditions.push(eq(parties.slug, partySlug));
    }
    if (policyArea && policyArea !== 'all') {
      conditions.push(eq(manifestoCommitments.policyArea, policyArea));
    }
    if (actionType && actionType !== 'all') {
      conditions.push(eq(manifestoCommitments.actionType, actionType));
    }
    if (importance && importance !== 'all') {
      conditions.push(eq(manifestoCommitments.importanceLevel, importance));
    }
    if (quoteStatus && quoteStatus !== 'all' && VALID_QUOTE_STATUSES.has(quoteStatus)) {
      conditions.push(eq(manifestoCommitments.quoteVerificationStatus, quoteStatus));
    }
    if (minConfRaw && Number.isFinite(Number(minConfRaw))) {
      conditions.push(gte(aiReviewQueue.confidence, Number(minConfRaw).toFixed(3)));
    }
    if (maxConfRaw && Number.isFinite(Number(maxConfRaw))) {
      conditions.push(lte(aiReviewQueue.confidence, Number(maxConfRaw).toFixed(3)));
    }
    if (q) {
      const pattern = `%${q}%`;
      const searchCond = or(
        ilike(manifestoCommitments.summary, pattern),
        ilike(manifestoCommitments.verbatimQuote, pattern),
        ilike(manifestoCommitments.code, pattern),
        sql`${aiReviewQueue.proposedPayload}::text ILIKE ${pattern}`,
      );
      if (searchCond) conditions.push(searchCond);
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const orderByClauses =
      sort === 'relevance_asc'
        ? [asc(manifestoCommitments.relevanceScore), asc(aiReviewQueue.id)]
        : sort === 'confidence_asc'
          ? [asc(aiReviewQueue.confidence), desc(manifestoCommitments.relevanceScore)]
          : sort === 'confidence_desc'
            ? [desc(aiReviewQueue.confidence), desc(manifestoCommitments.relevanceScore)]
            : sort === 'page_asc'
              ? [asc(manifestoCommitments.pageNumber), asc(aiReviewQueue.id)]
              : sort === 'recent'
                ? [desc(aiReviewQueue.createdAt), desc(aiReviewQueue.id)]
                : [desc(manifestoCommitments.relevanceScore), desc(aiReviewQueue.confidence), asc(aiReviewQueue.id)];

    const [rows, [{ total }]] = await Promise.all([
      db
        .select({
          id: aiReviewQueue.id,
          taskType: aiReviewQueue.taskType,
          targetTable: aiReviewQueue.targetTable,
          targetId: aiReviewQueue.targetId,
          proposedPayload: aiReviewQueue.proposedPayload,
          evidenceCitations: aiReviewQueue.evidenceCitations,
          provider: aiReviewQueue.provider,
          model: aiReviewQueue.model,
          confidence: aiReviewQueue.confidence,
          status: aiReviewQueue.status,
          reviewerNotes: aiReviewQueue.reviewerNotes,
          createdAt: aiReviewQueue.createdAt,
          reviewedAt: aiReviewQueue.reviewedAt,
          partySlug: parties.slug,
          partyShortName: parties.shortName,
          partyColor: parties.colorHex,
          relevanceScore: manifestoCommitments.relevanceScore,
          importanceLevel: manifestoCommitments.importanceLevel,
          relevanceMeta: manifestoCommitments.relevanceMeta,
          quoteVerificationStatus: manifestoCommitments.quoteVerificationStatus,
          quoteVerificationMeta: manifestoCommitments.quoteVerificationMeta,
          boeArticle: commitmentLegalMatches.boeArticle,
          boeQuote: commitmentLegalMatches.boeQuote,
          boeQuoteStatus: commitmentLegalMatches.boeQuoteStatus,
          boeQuoteMeta: commitmentLegalMatches.boeQuoteMeta,
          analysisProvider: commitmentLegalMatches.analysisProvider,
          analysisModel: commitmentLegalMatches.analysisModel,
        })
        .from(aiReviewQueue)
        .leftJoin(
          commitmentLegalMatches,
          and(
            eq(aiReviewQueue.targetTable, 'commitment_legal_matches'),
            eq(aiReviewQueue.targetId, commitmentLegalMatches.id),
          ),
        )
        .leftJoin(
          manifestoCommitments,
          or(
            and(
              eq(aiReviewQueue.targetTable, 'manifesto_commitments'),
              eq(aiReviewQueue.targetId, manifestoCommitments.id),
            ),
            eq(commitmentLegalMatches.commitmentId, manifestoCommitments.id),
          ),
        )
        .leftJoin(parties, eq(manifestoCommitments.partyId, parties.id))
        .where(whereClause)
        .orderBy(...orderByClauses)
        .limit(limit)
        .offset(offset),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(aiReviewQueue)
        .leftJoin(
          commitmentLegalMatches,
          and(
            eq(aiReviewQueue.targetTable, 'commitment_legal_matches'),
            eq(aiReviewQueue.targetId, commitmentLegalMatches.id),
          ),
        )
        .leftJoin(
          manifestoCommitments,
          or(
            and(
              eq(aiReviewQueue.targetTable, 'manifesto_commitments'),
              eq(aiReviewQueue.targetId, manifestoCommitments.id),
            ),
            eq(commitmentLegalMatches.commitmentId, manifestoCommitments.id),
          ),
        )
        .leftJoin(parties, eq(manifestoCommitments.partyId, parties.id))
        .where(whereClause),
    ]);

    return c.json({ data: rows, count: rows.length, total: total ?? rows.length, limit, offset });
  });

  app.post('/api/admin/review-queue/bulk-decision', async (c) => {
    if (!isAuthorizedAdmin(c)) {
      return c.json({ ok: false, error: 'Token de administración inválido o ausente' }, 401);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'JSON inválido en el cuerpo de la petición' }, 400);
    }

    const parsed = validateBulkDecisionBody(rawBody);
    if (!parsed.ok) {
      return c.json({ ok: false, error: parsed.error }, 400);
    }

    const { ids, action, reviewerNotes } = parsed.value;
    const newQueueStatus = action === 'approve' ? 'approved' : 'rejected';
    const targetReviewStatus = action === 'approve' ? 'published' : 'rejected';
    const now = new Date();

    const updatedCount = await db.transaction(async (tx) => {
      const items = await tx
        .select({
          id: aiReviewQueue.id,
          targetTable: aiReviewQueue.targetTable,
          targetId: aiReviewQueue.targetId,
        })
        .from(aiReviewQueue)
        .where(inArray(aiReviewQueue.id, ids));

      if (items.length === 0) return 0;

      const foundIds = items.map((i) => i.id);
      await tx
        .update(aiReviewQueue)
        .set({
          status: newQueueStatus,
          ...(reviewerNotes ? { reviewerNotes } : {}),
          reviewedAt: now,
        })
        .where(inArray(aiReviewQueue.id, foundIds));

      const commitmentIds = items
        .filter((i) => i.targetTable === 'manifesto_commitments' && i.targetId !== null)
        .map((i) => i.targetId as number);

      if (commitmentIds.length > 0) {
        await tx
          .update(manifestoCommitments)
          .set({
            reviewStatus: targetReviewStatus,
            updatedAt: now,
          })
          .where(inArray(manifestoCommitments.id, commitmentIds));
      }

      const matchIds = items
        .filter((i) => i.targetTable === 'commitment_legal_matches' && i.targetId !== null)
        .map((i) => i.targetId as number);

      if (matchIds.length > 0) {
        await tx
          .update(commitmentLegalMatches)
          .set({
            reviewStatus: action === 'approve' ? 'approved' : 'rejected',
            ...(reviewerNotes ? { reviewerNotes } : {}),
            reviewedAt: now,
          })
          .where(inArray(commitmentLegalMatches.id, matchIds));
      }

      const caseEventIds = items
        .filter((i) => i.targetTable === 'case_events' && i.targetId !== null)
        .map((i) => i.targetId as number);

      const statementLinkIds = items
        .filter((i) => i.targetTable === 'statement_commitment_links' && i.targetId !== null)
        .map((i) => i.targetId as number);

      if (statementLinkIds.length > 0) {
        const updatedLinks = await tx
          .update(statementCommitmentLinks)
          .set({ reviewStatus: action === 'approve' ? 'approved' : 'rejected', reviewedAt: now })
          .where(inArray(statementCommitmentLinks.id, statementLinkIds))
          .returning({ statementId: statementCommitmentLinks.statementId });

        if (action === 'approve' && updatedLinks.length > 0) {
          await tx
            .update(publicStatements)
            .set({ reviewStatus: 'published', updatedAt: now })
            .where(
              and(
                inArray(publicStatements.id, [...new Set(updatedLinks.map((l) => l.statementId))]),
                eq(publicStatements.reviewStatus, 'draft_ai'),
                sql`${publicStatements.urlStatus} <> 'pending_url'`,
              ),
            );
        }
      }

      if (caseEventIds.length > 0) {
        const updatedEvents = await tx
          .update(caseEvents)
          .set({
            reviewStatus: targetReviewStatus,
            updatedAt: now,
          })
          .where(inArray(caseEvents.id, caseEventIds))
          .returning({ id: caseEvents.id, caseId: caseEvents.caseId });

        await tx
          .update(caseLinks)
          .set({ reviewStatus: targetReviewStatus })
          .where(inArray(caseLinks.eventId, caseEventIds));

        if (action === 'approve') {
          const parentCaseIds = [
            ...new Set(
              updatedEvents
                .map((ev) => ev.caseId)
                .filter((cid): cid is number => cid !== null),
            ),
          ];
          if (parentCaseIds.length > 0) {
            await tx
              .update(trackedCases)
              .set({ reviewStatus: 'published', updatedAt: now })
              .where(
                and(
                  inArray(trackedCases.id, parentCaseIds),
                  eq(trackedCases.reviewStatus, 'draft_ai'),
                ),
              );
          }
        }
      }

      return foundIds.length;
    });

    return c.json({
      ok: true,
      updatedCount,
      action,
      targetReviewStatus,
    });
  });

  app.post('/api/admin/review-queue/approve-by-filter', async (c) => {
    if (!isAuthorizedAdmin(c)) {
      return c.json({ ok: false, error: 'Token de administración inválido o ausente' }, 401);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'JSON inválido en el cuerpo de la petición' }, 400);
    }

    const parsed = validateApproveByFilterBody(rawBody);
    if (!parsed.ok) {
      return c.json({ ok: false, error: parsed.error }, 400);
    }

    const f = parsed.value;
    const conditions: SQL[] = [
      eq(aiReviewQueue.status, 'pending'),
      eq(aiReviewQueue.targetTable, 'manifesto_commitments'),
      eq(manifestoCommitments.quoteVerificationStatus, 'verified'),
    ];
    if (f.party) conditions.push(eq(parties.slug, f.party));
    if (f.policyArea) conditions.push(eq(manifestoCommitments.policyArea, f.policyArea));
    if (f.actionType) conditions.push(eq(manifestoCommitments.actionType, f.actionType));
    if (f.importance) conditions.push(eq(manifestoCommitments.importanceLevel, f.importance));
    if (f.minConfidence !== undefined) {
      conditions.push(gte(aiReviewQueue.confidence, f.minConfidence.toFixed(3)));
    }
    if (f.maxConfidence !== undefined) {
      conditions.push(lte(aiReviewQueue.confidence, f.maxConfidence.toFixed(3)));
    }
    if (f.q) {
      const pattern = `%${f.q}%`;
      const searchCond = or(
        ilike(manifestoCommitments.summary, pattern),
        ilike(manifestoCommitments.verbatimQuote, pattern),
        ilike(manifestoCommitments.code, pattern),
      );
      if (searchCond) conditions.push(searchCond);
    }

    const now = new Date();
    const note =
      f.reviewerNotes ?? 'Aprobado por filtro tras verificación literal de cita en PDF';

    const updatedCount = await db.transaction(async (tx) => {
      const matches = await tx
        .select({
          queueId: aiReviewQueue.id,
          commitmentId: manifestoCommitments.id,
        })
        .from(aiReviewQueue)
        .innerJoin(manifestoCommitments, eq(aiReviewQueue.targetId, manifestoCommitments.id))
        .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
        .where(and(...conditions));

      if (matches.length === 0) return 0;

      const queueIds = matches.map((m) => m.queueId);
      const commitmentIds = matches.map((m) => m.commitmentId);

      await tx
        .update(aiReviewQueue)
        .set({
          status: 'approved',
          reviewerNotes: note,
          reviewedAt: now,
        })
        .where(inArray(aiReviewQueue.id, queueIds));

      await tx
        .update(manifestoCommitments)
        .set({
          reviewStatus: 'published',
          updatedAt: now,
        })
        .where(inArray(manifestoCommitments.id, commitmentIds));

      return matches.length;
    });

    return c.json({ ok: true, updatedCount });
  });

  app.post('/api/admin/review-queue/:id/decision', async (c) => {
    if (!isAuthorizedAdmin(c)) {
      return c.json({ ok: false, error: 'Token de administración inválido o ausente' }, 401);
    }

    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ ok: false, error: 'ID de revisión inválido' }, 400);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'JSON inválido en el cuerpo de la petición' }, 400);
    }

    const parsed = validateReviewDecisionBody(rawBody);
    if (!parsed.ok) {
      return c.json({ ok: false, error: parsed.error }, 400);
    }

    const { action, reviewerNotes, editedPayload } = parsed.value;
    const newQueueStatus =
      action === 'approve' ? 'approved' : action === 'edit' ? 'edited' : 'rejected';
    const targetReviewStatus = action === 'reject' ? 'rejected' : 'published';

    const result = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(aiReviewQueue)
        .where(eq(aiReviewQueue.id, id))
        .limit(1);

      if (!existing) return null;

      let nextImportance: ImportanceLevel | undefined = editedPayload?.importanceLevel;
      let nextScore: number | undefined = editedPayload?.relevanceScore;
      let nextMeta: { reasons: string[]; source: 'heuristic' | 'ai' | 'manual' } | undefined;

      if (existing.targetTable === 'manifesto_commitments' && existing.targetId) {
        const [currentCommitment] = await tx
          .select()
          .from(manifestoCommitments)
          .where(eq(manifestoCommitments.id, existing.targetId))
          .limit(1);

        if (currentCommitment && editedPayload) {
          if (editedPayload.importanceLevel || editedPayload.relevanceScore !== undefined) {
            nextImportance = editedPayload.importanceLevel ?? (currentCommitment.importanceLevel as ImportanceLevel);
            nextScore =
              editedPayload.relevanceScore ??
              (editedPayload.importanceLevel && editedPayload.importanceLevel !== currentCommitment.importanceLevel
                ? defaultScoreForImportance(editedPayload.importanceLevel)
                : currentCommitment.relevanceScore);
            nextMeta = {
              reasons: currentCommitment.relevanceMeta?.reasons ?? [],
              source: 'manual',
            };
          } else if (
            editedPayload.actionType !== undefined ||
            editedPayload.summary !== undefined ||
            editedPayload.verbatimQuote !== undefined
          ) {
            const rescored = scoreCommitmentRelevance({
              actionType: editedPayload.actionType ?? currentCommitment.actionType,
              policyArea: editedPayload.policyArea ?? currentCommitment.policyArea,
              summary: editedPayload.summary ?? currentCommitment.summary,
              verbatimQuote: editedPayload.verbatimQuote ?? currentCommitment.verbatimQuote,
              confidence: existing.confidence,
            });
            nextImportance = rescored.importanceLevel;
            nextScore = rescored.relevanceScore;
            nextMeta = rescored.relevanceMeta;
          }
        }

        const commitmentPatch: Partial<typeof manifestoCommitments.$inferInsert> = {
          reviewStatus: targetReviewStatus,
          updatedAt: new Date(),
        };
        if (editedPayload) {
          if (editedPayload.policyArea !== undefined) {
            commitmentPatch.policyArea = editedPayload.policyArea;
          }
          if (editedPayload.actionType !== undefined) {
            commitmentPatch.actionType = editedPayload.actionType;
          }
          if (editedPayload.summary !== undefined) {
            commitmentPatch.summary = editedPayload.summary;
          }
          if (editedPayload.verbatimQuote !== undefined) {
            commitmentPatch.verbatimQuote = editedPayload.verbatimQuote;
          }
          if (editedPayload.pageNumber !== undefined) {
            commitmentPatch.pageNumber = editedPayload.pageNumber;
          }
          if (editedPayload.fulfillmentStatus !== undefined) {
            commitmentPatch.fulfillmentStatus = editedPayload.fulfillmentStatus;
          }
          if (nextImportance !== undefined) {
            commitmentPatch.importanceLevel = nextImportance;
          }
          if (nextScore !== undefined) {
            commitmentPatch.relevanceScore = nextScore;
          }
          if (nextMeta !== undefined) {
            commitmentPatch.relevanceMeta = nextMeta;
          }
        }
        await tx
          .update(manifestoCommitments)
          .set(commitmentPatch)
          .where(eq(manifestoCommitments.id, existing.targetId));
      }

      if (existing.targetTable === 'commitment_legal_matches' && existing.targetId) {
        const [matchRow] = await tx
          .select()
          .from(commitmentLegalMatches)
          .where(eq(commitmentLegalMatches.id, existing.targetId))
          .limit(1);

        if (matchRow) {
          const finalRelation =
            editedPayload?.relationType && VALID_BOE_RELATION_TYPES.has(editedPayload.relationType)
              ? editedPayload.relationType
              : matchRow.relationType;
          const matchStatus = action === 'reject' ? 'rejected' : 'approved';
          await tx
            .update(commitmentLegalMatches)
            .set({
              reviewStatus: matchStatus,
              relationType: finalRelation,
              reviewerNotes: reviewerNotes ?? matchRow.reviewerNotes,
              reviewedAt: new Date(),
            })
            .where(eq(commitmentLegalMatches.id, matchRow.id));

          if (matchStatus === 'approved') {
            const nextFulfillment =
              finalRelation === 'enacts'
                ? 'enacted'
                : finalRelation === 'partial'
                  ? 'partial'
                  : finalRelation === 'contradicts'
                    ? 'contradicted'
                    : finalRelation === 'advances'
                      ? 'in_progress'
                      : null;

            if (nextFulfillment) {
              await tx
                .update(manifestoCommitments)
                .set({
                  fulfillmentStatus: nextFulfillment,
                  updatedAt: new Date(),
                })
                .where(eq(manifestoCommitments.id, matchRow.commitmentId));
            }
          }
        }
      }

      if (existing.targetTable === 'case_events' && existing.targetId) {
        const [eventRow] = await tx
          .select()
          .from(caseEvents)
          .where(eq(caseEvents.id, existing.targetId))
          .limit(1);

        if (eventRow) {
          const eventPatch: Partial<typeof caseEvents.$inferInsert> = {
            reviewStatus: targetReviewStatus,
            updatedAt: new Date(),
          };
          if (editedPayload?.title !== undefined) {
            eventPatch.title = editedPayload.title;
          }
          if (editedPayload?.summary !== undefined) {
            eventPatch.summary = editedPayload.summary;
          }
          if (editedPayload?.verificationTier !== undefined) {
            eventPatch.verificationTier = editedPayload.verificationTier;
          }

          await tx
            .update(caseEvents)
            .set(eventPatch)
            .where(eq(caseEvents.id, eventRow.id));

          // Publicar/rechazar vínculos contextuales del hito sin alterar jamás fulfillment_status
          await tx
            .update(caseLinks)
            .set({ reviewStatus: targetReviewStatus })
            .where(eq(caseLinks.eventId, eventRow.id));

          if (action !== 'reject' && eventRow.caseId) {
            const casePatch: Partial<typeof trackedCases.$inferInsert> = {
              updatedAt: new Date(),
            };
            if (editedPayload?.policyArea !== undefined) {
              casePatch.policyArea = editedPayload.policyArea;
            }
            const [parentCase] = await tx
              .select({ id: trackedCases.id, reviewStatus: trackedCases.reviewStatus })
              .from(trackedCases)
              .where(eq(trackedCases.id, eventRow.caseId))
              .limit(1);
            if (parentCase && parentCase.reviewStatus === 'draft_ai') {
              casePatch.reviewStatus = 'published';
            }
            await tx
              .update(trackedCases)
              .set(casePatch)
              .where(eq(trackedCases.id, eventRow.caseId));
          }
        }
      }

      if (existing.targetTable === 'statement_commitment_links' && existing.targetId) {
        const [linkRow] = await tx
          .select()
          .from(statementCommitmentLinks)
          .where(eq(statementCommitmentLinks.id, existing.targetId))
          .limit(1);

        if (linkRow) {
          const linkStatus = action === 'reject' ? 'rejected' : 'approved';
          const finalRelation =
            editedPayload?.relationType && STATEMENT_RELATION_TYPES.has(editedPayload.relationType)
              ? editedPayload.relationType
              : linkRow.relationType;
          await tx
            .update(statementCommitmentLinks)
            .set({ reviewStatus: linkStatus, relationType: finalRelation, reviewedAt: new Date() })
            .where(eq(statementCommitmentLinks.id, linkRow.id));

          // Contraste discursivo: JAMÁS altera fulfillment_status. Solo publica la declaración madre
          // si ya tiene URL localizada (las pistas con url_status=pending_url requieren aprobación manual).
          if (linkStatus === 'approved') {
            await tx
              .update(publicStatements)
              .set({ reviewStatus: 'published', updatedAt: new Date() })
              .where(
                and(
                  eq(publicStatements.id, linkRow.statementId),
                  eq(publicStatements.reviewStatus, 'draft_ai'),
                  sql`${publicStatements.urlStatus} <> 'pending_url'`,
                ),
              );
          }
        }
      }

      if (existing.targetTable === 'commitment_parliament_links' && existing.targetId) {
        const [linkRow] = await tx
          .select()
          .from(commitmentParliamentLinks)
          .where(eq(commitmentParliamentLinks.id, existing.targetId))
          .limit(1);

        if (linkRow) {
          const linkStatus = action === 'reject' ? 'rejected' : 'approved';
          const finalRelation =
            editedPayload?.relationType &&
            PARLIAMENT_RELATION_TYPES.has(editedPayload.relationType as never)
              ? editedPayload.relationType
              : linkRow.relationType;
          await tx
            .update(commitmentParliamentLinks)
            .set({
              reviewStatus: linkStatus,
              relationType: finalRelation,
              reviewerNotes: reviewerNotes ?? linkRow.reviewerNotes,
              reviewedAt: new Date(),
            })
            .where(eq(commitmentParliamentLinks.id, linkRow.id));
        }
      }

      if (existing.targetTable === 'organization_aliases' && existing.targetId) {
        const [aliasRow] = await tx
          .select()
          .from(organizationAliases)
          .where(eq(organizationAliases.id, existing.targetId))
          .limit(1);

        if (aliasRow) {
          const aliasStatus = action === 'reject' ? 'rejected' : 'approved';
          await tx
            .update(organizationAliases)
            .set({ reviewStatus: aliasStatus, reviewedAt: new Date() })
            .where(eq(organizationAliases.id, aliasRow.id));

          // Si se aprueba un alias de fusión de entidad, reasignar referencias del candidato a la entidad canónica
          const candidateOrgId = Number(existing.proposedPayload.candidateOrgId ?? 0);
          if (
            aliasStatus === 'approved' &&
            Number.isInteger(candidateOrgId) &&
            candidateOrgId > 0 &&
            candidateOrgId !== aliasRow.organizationId
          ) {
            await tx
              .update(publicContracts)
              .set({ awardeeOrgId: aliasRow.organizationId })
              .where(eq(publicContracts.awardeeOrgId, candidateOrgId));
            await tx
              .update(subsidyGrants)
              .set({ beneficiaryOrgId: aliasRow.organizationId })
              .where(eq(subsidyGrants.beneficiaryOrgId, candidateOrgId));
          }
        }
      }

      const mergedPayload = editedPayload
        ? {
            ...existing.proposedPayload,
            ...editedPayload,
            ...(nextImportance ? { importanceLevel: nextImportance } : {}),
            ...(nextScore !== undefined ? { relevanceScore: nextScore } : {}),
            ...(nextMeta ? { relevanceReasons: nextMeta.reasons } : {}),
          }
        : existing.proposedPayload;

      const [updatedItem] = await tx
        .update(aiReviewQueue)
        .set({
          status: newQueueStatus,
          proposedPayload: mergedPayload,
          reviewerNotes: reviewerNotes ?? existing.reviewerNotes,
          reviewedAt: new Date(),
        })
        .where(eq(aiReviewQueue.id, id))
        .returning();

      return updatedItem;
    });

    if (!result) {
      return c.json({ ok: false, error: 'Elemento no encontrado en la cola de curación' }, 404);
    }

    return c.json({
      ok: true,
      reviewItem: result,
      targetReviewStatus,
    });
  });

  // --- Fase 1.5: Casos en seguimiento, organizaciones y entrada manual asistida ---

  app.get('/api/organizations', async (c) => {
    const orgType = c.req.query('orgType')?.trim();
    const isStateOwned = c.req.query('isStateOwned')?.trim();
    const isIbex35 = c.req.query('isIbex35')?.trim();
    const q = c.req.query('q')?.trim();
    const limit = parseBoundedInt(c.req.query('limit'), 60, 1, 200);

    const conditions: SQL[] = [];
    if (orgType && orgType !== 'all') {
      conditions.push(eq(organizations.orgType, orgType));
    }
    if (isStateOwned === 'true') {
      conditions.push(eq(organizations.isStateOwned, true));
    }
    if (isIbex35 === 'true') {
      conditions.push(eq(organizations.isIbex35, true));
    }
    if (q) {
      const pattern = `%${q}%`;
      const cond = or(
        ilike(organizations.name, pattern),
        ilike(organizations.taxId, pattern),
        ilike(organizations.bmeTicker, pattern),
      );
      if (cond) conditions.push(cond);
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const rows = await db
      .select()
      .from(organizations)
      .where(whereClause)
      .orderBy(asc(organizations.name))
      .limit(limit);

    const orgIds = rows.map((r) => r.id);
    const linkCounts = new Map<number, number>();
    if (orgIds.length > 0) {
      const counts = await db
        .select({
          organizationId: caseLinks.organizationId,
          casesCount: sql<number>`count(DISTINCT ${caseLinks.caseId})::int`,
        })
        .from(caseLinks)
        .where(inArray(caseLinks.organizationId, orgIds))
        .groupBy(caseLinks.organizationId);
      for (const row of counts) {
        if (row.organizationId !== null) linkCounts.set(row.organizationId, row.casesCount);
      }
    }

    return c.json({
      data: rows.map((r) => ({
        ...r,
        casesCount: linkCounts.get(r.id) ?? 0,
      })),
      count: rows.length,
    });
  });

  app.get('/api/cases', async (c) => {
    const status = c.req.query('status')?.trim();
    const policyArea = c.req.query('policyArea')?.trim();
    const reviewStatus = c.req.query('reviewStatus')?.trim() ?? 'all';
    const q = c.req.query('q')?.trim();
    const limit = parseBoundedInt(c.req.query('limit'), 30, 1, 100);
    const offset = parseBoundedInt(c.req.query('offset'), 0, 0, 10000);

    const conditions: SQL[] = [];
    if (status && status !== 'all') {
      conditions.push(eq(trackedCases.status, status));
    }
    if (policyArea && policyArea !== 'all') {
      conditions.push(eq(trackedCases.policyArea, policyArea));
    }
    if (reviewStatus && reviewStatus !== 'all') {
      conditions.push(eq(trackedCases.reviewStatus, reviewStatus));
    } else {
      conditions.push(or(eq(trackedCases.reviewStatus, 'published'), eq(trackedCases.reviewStatus, 'draft_ai'))!);
    }
    if (q) {
      const pattern = `%${q}%`;
      const cond = or(
        ilike(trackedCases.title, pattern),
        ilike(trackedCases.summary, pattern),
        ilike(trackedCases.slug, pattern),
      );
      if (cond) conditions.push(cond);
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const [rows, [{ total }]] = await Promise.all([
      db
        .select()
        .from(trackedCases)
        .where(whereClause)
        .orderBy(desc(trackedCases.updatedAt), desc(trackedCases.id))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(trackedCases)
        .where(whereClause),
    ]);

    const caseIds = rows.map((r) => r.id);
    const eventStatsByCase = new Map<
      number,
      {
        total: number;
        officialCount: number;
        pressCount: number;
        classifiedCount: number;
        latestEventAt: Date | null;
      }
    >();
    const orgsByCase = new Map<
      number,
      Array<{
        id: number;
        name: string;
        taxId: string | null;
        orgType: string;
        isStateOwned: boolean;
        isIbex35: boolean;
        bmeTicker: string | null;
        role: string;
      }>
    >();
    const commitmentsCountByCase = new Map<number, number>();

    if (caseIds.length > 0) {
      const [evAggs, orgLinks, commAggs] = await Promise.all([
        db
          .select({
            caseId: caseEvents.caseId,
            total: sql<number>`count(*)::int`,
            officialCount: sql<number>`count(*) FILTER (WHERE ${caseEvents.entryKind} = 'official_record')::int`,
            pressCount: sql<number>`count(*) FILTER (WHERE ${caseEvents.entryKind} = 'press_report')::int`,
            classifiedCount: sql<number>`count(*) FILTER (WHERE ${caseEvents.verificationTier} = 'classified_no_public_record')::int`,
            latestEventAt: sql<Date | null>`max(${caseEvents.eventDate})`,
          })
          .from(caseEvents)
          .where(inArray(caseEvents.caseId, caseIds))
          .groupBy(caseEvents.caseId),
        db
          .select({
            caseId: caseLinks.caseId,
            id: organizations.id,
            name: organizations.name,
            taxId: organizations.taxId,
            orgType: organizations.orgType,
            isStateOwned: organizations.isStateOwned,
            isIbex35: organizations.isIbex35,
            bmeTicker: organizations.bmeTicker,
            role: caseLinks.role,
          })
          .from(caseLinks)
          .innerJoin(organizations, eq(caseLinks.organizationId, organizations.id))
          .where(
            and(inArray(caseLinks.caseId, caseIds), eq(caseLinks.targetType, 'organization')),
          ),
        db
          .select({
            caseId: caseLinks.caseId,
            total: sql<number>`count(DISTINCT ${caseLinks.commitmentId})::int`,
          })
          .from(caseLinks)
          .where(and(inArray(caseLinks.caseId, caseIds), eq(caseLinks.targetType, 'commitment')))
          .groupBy(caseLinks.caseId),
      ]);

      for (const agg of evAggs) {
        if (agg.caseId !== null) {
          eventStatsByCase.set(agg.caseId, {
            total: agg.total,
            officialCount: agg.officialCount,
            pressCount: agg.pressCount,
            classifiedCount: agg.classifiedCount,
            latestEventAt: agg.latestEventAt,
          });
        }
      }
      for (const ol of orgLinks) {
        const list = orgsByCase.get(ol.caseId) ?? [];
        if (!list.some((x) => x.id === ol.id)) {
          list.push({
            id: ol.id,
            name: ol.name,
            taxId: ol.taxId,
            orgType: ol.orgType,
            isStateOwned: ol.isStateOwned,
            isIbex35: ol.isIbex35,
            bmeTicker: ol.bmeTicker,
            role: ol.role,
          });
          orgsByCase.set(ol.caseId, list);
        }
      }
      for (const ca of commAggs) {
        commitmentsCountByCase.set(ca.caseId, ca.total);
      }
    }

    return c.json({
      data: rows.map((r) => {
        const stats = eventStatsByCase.get(r.id);
        return {
          id: r.id,
          slug: r.slug,
          title: r.title,
          summary: r.summary,
          policyArea: r.policyArea,
          status: r.status,
          reviewStatus: r.reviewStatus,
          nextMilestoneAt: r.nextMilestoneAt,
          nextMilestoneLabel: r.nextMilestoneLabel,
          metadata: r.metadata,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
          eventsCount: stats?.total ?? 0,
          officialEventsCount: stats?.officialCount ?? 0,
          pressEventsCount: stats?.pressCount ?? 0,
          classifiedEventsCount: stats?.classifiedCount ?? 0,
          latestEventAt: stats?.latestEventAt ?? null,
          organizations: orgsByCase.get(r.id) ?? [],
          commitmentsCount: commitmentsCountByCase.get(r.id) ?? 0,
        };
      }),
      count: rows.length,
      total: total ?? rows.length,
      limit,
      offset,
    });
  });

  app.get('/api/cases/:slug', async (c) => {
    const slug = c.req.param('slug')?.trim();
    if (!slug) {
      return c.json({ ok: false, error: 'Slug de caso requerido' }, 400);
    }

    const [caseRow] = await db
      .select()
      .from(trackedCases)
      .where(eq(trackedCases.slug, slug))
      .limit(1);

    if (!caseRow) {
      return c.json({ ok: false, error: 'Caso no encontrado' }, 404);
    }

    const [events, orgLinks, partyLinks, commitmentLinks] = await Promise.all([
      db
        .select({
          id: caseEvents.id,
          caseId: caseEvents.caseId,
          entryKind: caseEvents.entryKind,
          verificationTier: caseEvents.verificationTier,
          eventDate: caseEvents.eventDate,
          title: caseEvents.title,
          summary: caseEvents.summary,
          sourceId: caseEvents.sourceId,
          sourceName: caseEvents.sourceName,
          canonicalUrl: caseEvents.canonicalUrl,
          author: caseEvents.author,
          additionalSources: caseEvents.additionalSources,
          officialAnchors: caseEvents.officialAnchors,
          legalActId: caseEvents.legalActId,
          reviewStatus: caseEvents.reviewStatus,
          intakeOrigin: caseEvents.intakeOrigin,
          createdAt: caseEvents.createdAt,
        })
        .from(caseEvents)
        .where(eq(caseEvents.caseId, caseRow.id))
        .orderBy(asc(caseEvents.eventDate), asc(caseEvents.id)),
      db
        .select({
          linkId: caseLinks.id,
          role: caseLinks.role,
          rationale: caseLinks.rationale,
          reviewStatus: caseLinks.reviewStatus,
          id: organizations.id,
          slug: organizations.slug,
          name: organizations.name,
          taxId: organizations.taxId,
          orgType: organizations.orgType,
          countryCode: organizations.countryCode,
          isStateOwned: organizations.isStateOwned,
          isIbex35: organizations.isIbex35,
          bmeTicker: organizations.bmeTicker,
          metadata: organizations.metadata,
        })
        .from(caseLinks)
        .innerJoin(organizations, eq(caseLinks.organizationId, organizations.id))
        .where(and(eq(caseLinks.caseId, caseRow.id), eq(caseLinks.targetType, 'organization'))),
      db
        .select({
          linkId: caseLinks.id,
          role: caseLinks.role,
          rationale: caseLinks.rationale,
          id: parties.id,
          slug: parties.slug,
          shortName: parties.shortName,
          fullName: parties.fullName,
          colorHex: parties.colorHex,
        })
        .from(caseLinks)
        .innerJoin(parties, eq(caseLinks.partyId, parties.id))
        .where(and(eq(caseLinks.caseId, caseRow.id), eq(caseLinks.targetType, 'party'))),
      db
        .select({
          linkId: caseLinks.id,
          role: caseLinks.role,
          rationale: caseLinks.rationale,
          score: caseLinks.score,
          reviewStatus: caseLinks.reviewStatus,
          commitmentId: manifestoCommitments.id,
          code: manifestoCommitments.code,
          policyArea: manifestoCommitments.policyArea,
          summary: manifestoCommitments.summary,
          fulfillmentStatus: manifestoCommitments.fulfillmentStatus,
          partySlug: parties.slug,
          partyShortName: parties.shortName,
          partyColor: parties.colorHex,
        })
        .from(caseLinks)
        .innerJoin(manifestoCommitments, eq(caseLinks.commitmentId, manifestoCommitments.id))
        .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
        .where(and(eq(caseLinks.caseId, caseRow.id), eq(caseLinks.targetType, 'commitment')))
        .orderBy(desc(caseLinks.score)),
    ]);

    return c.json({
      case: {
        id: caseRow.id,
        slug: caseRow.slug,
        title: caseRow.title,
        summary: caseRow.summary,
        policyArea: caseRow.policyArea,
        status: caseRow.status,
        reviewStatus: caseRow.reviewStatus,
        nextMilestoneAt: caseRow.nextMilestoneAt,
        nextMilestoneLabel: caseRow.nextMilestoneLabel,
        metadata: caseRow.metadata,
        createdAt: caseRow.createdAt,
        updatedAt: caseRow.updatedAt,
      },
      events,
      organizations: orgLinks,
      parties: partyLinks,
      commitments: commitmentLinks,
    });
  });

  app.post('/api/admin/cases/verify-boe', async (c) => {
    if (!isAuthorizedAdmin(c)) {
      return c.json({ ok: false, error: 'Token de administración inválido o ausente' }, 401);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'JSON inválido en el cuerpo de la petición' }, 400);
    }

    const boeId =
      rawBody && typeof rawBody === 'object' && typeof (rawBody as Record<string, unknown>).boeId === 'string'
        ? ((rawBody as Record<string, unknown>).boeId as string).trim().toUpperCase()
        : '';

    if (!/^BOE-[AB]-\d{4}-\d{1,6}$/.test(boeId)) {
      return c.json(
        { ok: false, error: 'boeId debe tener formato BOE-B-YYYY-NNNNN o BOE-A-YYYY-NNNNN' },
        400,
      );
    }

    const anchor = await verifyBoeIdWithAeboe(boeId);
    return c.json({ ok: true, anchor });
  });

  app.post('/api/admin/cases/intake', async (c) => {
    if (!isAuthorizedAdmin(c)) {
      return c.json({ ok: false, error: 'Token de administración inválido o ausente' }, 401);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'JSON inválido en el cuerpo de la petición' }, 400);
    }

    const parsed = validateCaseIntakeBody(rawBody);
    if (!parsed.ok) {
      return c.json({ ok: false, error: parsed.error }, 400);
    }
    const input = parsed.value;

    // Verify any BOE-B / BOE-A anchors live against AEBOE XML before saving
    const verifiedAnchors: OfficialAnchor[] = [];
    for (const boeId of input.boeIds) {
      verifiedAnchors.push(await verifyBoeIdWithAeboe(boeId));
    }
    for (const exp of input.expedientes) {
      verifiedAnchors.push({
        kind: 'placsp',
        externalId: exp,
        url: 'https://contrataciondelestado.es',
        verificationStatus: 'linked_external',
        note: 'Referencia de expediente pendiente de reconciliación en Fase 3 (PLACSP)',
      });
    }

    const reviewStatus: 'draft_ai' | 'published' = input.autoPublish ? 'published' : 'draft_ai';
    const targetCaseSlug = input.caseSlug ?? slugifyCaseText(input.caseTitle || input.title);

    // Resolve source from sources table if slug matches
    let sourceId: number | null = null;
    let resolvedSourceName = input.sourceName ?? null;
    if (input.sourceSlug) {
      const [srcRow] = await db
        .select({ id: sources.id, name: sources.name })
        .from(sources)
        .where(eq(sources.slug, input.sourceSlug))
        .limit(1);
      if (srcRow) {
        sourceId = srcRow.id;
        resolvedSourceName = resolvedSourceName ?? srcRow.name;
      }
    }
    if (!resolvedSourceName) {
      try {
        resolvedSourceName = new URL(input.canonicalUrl).hostname.replace(/^www\./i, '');
      } catch {
        resolvedSourceName = 'Fuente externa';
      }
    }

    const result = await db.transaction(async (tx) => {
      let [caseRow] = await tx
        .select()
        .from(trackedCases)
        .where(eq(trackedCases.slug, targetCaseSlug))
        .limit(1);

      if (!caseRow) {
        [caseRow] = await tx
          .insert(trackedCases)
          .values({
            slug: targetCaseSlug,
            title: input.caseTitle ?? input.title,
            summary: input.caseSummary ?? input.summary,
            policyArea: input.policyArea ?? 'otros',
            status: input.caseStatus ?? 'monitoring',
            reviewStatus,
            nextMilestoneAt: input.nextMilestoneAt ? new Date(input.nextMilestoneAt) : null,
            nextMilestoneLabel: input.nextMilestoneLabel ?? null,
            metadata: { tags: [input.policyArea ?? 'otros'] },
          })
          .returning();
      } else {
        await tx
          .update(trackedCases)
          .set({ updatedAt: new Date() })
          .where(eq(trackedCases.id, caseRow.id));
      }

      const [eventRow] = await tx
        .insert(caseEvents)
        .values({
          caseId: caseRow.id,
          entryKind: input.entryKind,
          verificationTier: input.verificationTier,
          eventDate: new Date(input.eventDate),
          title: input.title,
          summary: input.summary,
          sourceId,
          sourceName: resolvedSourceName,
          canonicalUrl: input.canonicalUrl,
          author: input.author ?? null,
          additionalSources: input.additionalSources,
          officialAnchors: verifiedAnchors,
          reviewStatus,
          intakeOrigin: 'manual',
        })
        .returning();

      // Upsert & link organizations (from input + any contractor discovered in AEBOE XML)
      const orgQueue = [...input.organizations];
      for (const a of verifiedAnchors) {
        if (a.contractorName) {
          orgQueue.push({
            name: a.contractorName,
            taxId: a.contractorTaxId ?? null,
            orgType: 'company',
            role: 'contractor',
          });
        }
      }

      for (const org of orgQueue) {
        const orgSlug = slugifyCaseText(org.name);
        if (!orgSlug) continue;
        let existingOrg: { id: number } | undefined;
        if (org.taxId) {
          [existingOrg] = await tx
            .select({ id: organizations.id })
            .from(organizations)
            .where(eq(organizations.taxId, org.taxId))
            .limit(1);
        }
        if (!existingOrg) {
          [existingOrg] = await tx
            .select({ id: organizations.id })
            .from(organizations)
            .where(eq(organizations.slug, orgSlug))
            .limit(1);
        }
        let orgId: number;
        if (existingOrg) {
          orgId = existingOrg.id;
        } else {
          const [createdOrg] = await tx
            .insert(organizations)
            .values({
              slug: orgSlug,
              name: org.name,
              taxId: org.taxId ?? null,
              orgType: org.orgType ?? 'company',
              isStateOwned: org.isStateOwned ?? false,
              isIbex35: org.isIbex35 ?? false,
              bmeTicker: org.bmeTicker ?? null,
            })
            .returning({ id: organizations.id });
          orgId = createdOrg.id;
        }

        const [existingLink] = await tx
          .select({ id: caseLinks.id })
          .from(caseLinks)
          .where(
            and(
              eq(caseLinks.caseId, caseRow.id),
              eq(caseLinks.targetType, 'organization'),
              eq(caseLinks.organizationId, orgId),
            ),
          )
          .limit(1);
        if (!existingLink) {
          await tx.insert(caseLinks).values({
            caseId: caseRow.id,
            eventId: eventRow.id,
            targetType: 'organization',
            organizationId: orgId,
            role: org.role ?? 'mentioned',
            reviewStatus,
          });
        }
      }

      for (const partySlug of input.partySlugs) {
        const [pRow] = await tx
          .select({ id: parties.id })
          .from(parties)
          .where(eq(parties.slug, partySlug))
          .limit(1);
        if (!pRow) continue;
        const [existingLink] = await tx
          .select({ id: caseLinks.id })
          .from(caseLinks)
          .where(
            and(
              eq(caseLinks.caseId, caseRow.id),
              eq(caseLinks.targetType, 'party'),
              eq(caseLinks.partyId, pRow.id),
            ),
          )
          .limit(1);
        if (!existingLink) {
          await tx.insert(caseLinks).values({
            caseId: caseRow.id,
            eventId: eventRow.id,
            targetType: 'party',
            partyId: pRow.id,
            role: 'mentioned',
            reviewStatus,
          });
        }
      }

      let queueId: number | null = null;
      if (!input.autoPublish) {
        const [qRow] = await tx
          .insert(aiReviewQueue)
          .values({
            taskType: 'news_linking',
            targetTable: 'case_events',
            targetId: eventRow.id,
            proposedPayload: {
              caseId: caseRow.id,
              caseSlug: caseRow.slug,
              caseTitle: caseRow.title,
              policyArea: caseRow.policyArea,
              entryKind: eventRow.entryKind,
              verificationTier: eventRow.verificationTier,
              eventDate: eventRow.eventDate.toISOString(),
              title: eventRow.title,
              summary: eventRow.summary,
              sourceName: eventRow.sourceName,
              canonicalUrl: eventRow.canonicalUrl,
              author: eventRow.author,
              officialAnchors: verifiedAnchors,
            },
            evidenceCitations: [
              {
                source: resolvedSourceName,
                url: eventRow.canonicalUrl,
                verificationTier: eventRow.verificationTier,
              },
              ...verifiedAnchors.map((a) => ({
                source: a.kind.toUpperCase(),
                externalId: a.externalId,
                url: a.url,
                verificationStatus: a.verificationStatus,
                xmlSha256: a.xmlSha256,
              })),
            ],
            provider: 'manual-web',
            model: 'assisted-intake-v1',
            confidence: verifiedAnchors.some((a) => a.verificationStatus === 'verified_aeboe')
              ? '0.950'
              : '0.800',
            status: 'pending',
          })
          .returning({ id: aiReviewQueue.id });
        queueId = qRow.id;
      }

      return { caseRow, eventRow, queueId };
    });

    return c.json(
      {
        ok: true,
        case: result.caseRow,
        event: result.eventRow,
        queueId: result.queueId,
        verifiedAnchorsCount: verifiedAnchors.filter(
          (a) => a.verificationStatus === 'verified_aeboe',
        ).length,
      },
      201,
    );
  });

  // --- Fase 1.6: Comparecencias, declaraciones públicas y contraste discursivo ---
  // Regla de diseño: ninguna de estas rutas modifica manifesto_commitments.fulfillment_status.

  app.get('/api/statements', async (c) => {
    const partySlug = c.req.query('party')?.trim();
    const tier = c.req.query('tier')?.trim();
    const kind = c.req.query('kind')?.trim();
    const policyArea = c.req.query('policyArea')?.trim();
    const quoteStatus = c.req.query('quoteStatus')?.trim();
    const reviewStatus = c.req.query('reviewStatus')?.trim() ?? 'all';
    const from = c.req.query('from')?.trim();
    const to = c.req.query('to')?.trim();
    const q = c.req.query('q')?.trim();
    const limit = parseBoundedInt(c.req.query('limit'), 30, 1, 100);
    const offset = parseBoundedInt(c.req.query('offset'), 0, 0, 100000);

    const conditions: SQL[] = [];
    if (reviewStatus && reviewStatus !== 'all') {
      conditions.push(eq(publicStatements.reviewStatus, reviewStatus));
    } else {
      conditions.push(
        or(eq(publicStatements.reviewStatus, 'published'), eq(publicStatements.reviewStatus, 'draft_ai'))!,
      );
    }
    if (partySlug && partySlug !== 'all') conditions.push(eq(parties.slug, partySlug));
    if (tier && tier !== 'all') conditions.push(eq(publicStatements.verificationTier, tier));
    if (kind && kind !== 'all') conditions.push(eq(publicStatements.statementKind, kind));
    if (policyArea && policyArea !== 'all') conditions.push(eq(publicStatements.policyArea, policyArea));
    if (quoteStatus && quoteStatus !== 'all') {
      conditions.push(eq(publicStatements.quoteVerificationStatus, quoteStatus));
    }
    if (from && !Number.isNaN(new Date(from).getTime())) {
      conditions.push(gte(publicStatements.eventDate, new Date(from)));
    }
    if (to && !Number.isNaN(new Date(to).getTime())) {
      conditions.push(lte(publicStatements.eventDate, new Date(`${to}T23:59:59.999Z`)));
    }
    if (q) {
      const pattern = `%${q}%`;
      const cond = or(
        ilike(publicStatements.speaker, pattern),
        ilike(publicStatements.title, pattern),
        ilike(publicStatements.summary, pattern),
        ilike(publicStatements.verbatimQuote, pattern),
      );
      if (cond) conditions.push(cond);
    }

    const whereClause = and(...conditions);
    const [rows, [{ total }], facetParty, facetTier] = await Promise.all([
      db
        .select({
          id: publicStatements.id,
          speaker: publicStatements.speaker,
          speakerRole: publicStatements.speakerRole,
          partySlug: parties.slug,
          partyShortName: parties.shortName,
          partyColor: parties.colorHex,
          statementKind: publicStatements.statementKind,
          verificationTier: publicStatements.verificationTier,
          eventDate: publicStatements.eventDate,
          title: publicStatements.title,
          summary: publicStatements.summary,
          verbatimQuote: publicStatements.verbatimQuote,
          quoteVerificationStatus: publicStatements.quoteVerificationStatus,
          policyArea: publicStatements.policyArea,
          canonicalUrl: publicStatements.canonicalUrl,
          urlStatus: publicStatements.urlStatus,
          mediaUrl: publicStatements.mediaUrl,
          mediaTimestampSec: publicStatements.mediaTimestampSec,
          transcriptSha256: publicStatements.transcriptSha256,
          sourceName: publicStatements.sourceName,
          additionalSources: publicStatements.additionalSources,
          reviewStatus: publicStatements.reviewStatus,
          intakeOrigin: publicStatements.intakeOrigin,
        })
        .from(publicStatements)
        .leftJoin(parties, eq(publicStatements.partyId, parties.id))
        .where(whereClause)
        .orderBy(desc(publicStatements.eventDate), desc(publicStatements.id))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(publicStatements)
        .leftJoin(parties, eq(publicStatements.partyId, parties.id))
        .where(whereClause),
      db
        .select({
          slug: parties.slug,
          shortName: parties.shortName,
          colorHex: parties.colorHex,
          count: sql<number>`count(*)::int`,
        })
        .from(publicStatements)
        .innerJoin(parties, eq(publicStatements.partyId, parties.id))
        .where(sql`${publicStatements.reviewStatus} <> 'rejected'`)
        .groupBy(parties.slug, parties.shortName, parties.colorHex)
        .orderBy(desc(sql`count(*)`)),
      db
        .select({
          tier: publicStatements.verificationTier,
          count: sql<number>`count(*)::int`,
        })
        .from(publicStatements)
        .where(sql`${publicStatements.reviewStatus} <> 'rejected'`)
        .groupBy(publicStatements.verificationTier),
    ]);

    const ids = rows.map((r) => r.id);
    const linkCounts = new Map<number, { total: number; approved: number }>();
    if (ids.length > 0) {
      const aggs = await db
        .select({
          statementId: statementCommitmentLinks.statementId,
          total: sql<number>`count(*) FILTER (WHERE ${statementCommitmentLinks.reviewStatus} <> 'rejected')::int`,
          approved: sql<number>`count(*) FILTER (WHERE ${statementCommitmentLinks.reviewStatus} = 'approved')::int`,
        })
        .from(statementCommitmentLinks)
        .where(inArray(statementCommitmentLinks.statementId, ids))
        .groupBy(statementCommitmentLinks.statementId);
      for (const a of aggs) linkCounts.set(a.statementId, { total: a.total, approved: a.approved });
    }

    return c.json({
      data: rows.map((r) => ({
        ...r,
        contrastLinksCount: linkCounts.get(r.id)?.total ?? 0,
        contrastLinksApprovedCount: linkCounts.get(r.id)?.approved ?? 0,
      })),
      total,
      limit,
      offset,
      facets: { byParty: facetParty, byTier: facetTier },
    });
  });

  app.get('/api/statements/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ ok: false, error: 'ID de declaración inválido' }, 400);
    }

    const [row] = await db
      .select({
        statement: publicStatements,
        partySlug: parties.slug,
        partyShortName: parties.shortName,
        partyColor: parties.colorHex,
      })
      .from(publicStatements)
      .leftJoin(parties, eq(publicStatements.partyId, parties.id))
      .where(eq(publicStatements.id, id))
      .limit(1);

    if (!row) return c.json({ ok: false, error: 'Declaración no encontrada' }, 404);

    const { embedding: _embedding, ...statement } = row.statement;
    void _embedding;

    const commitmentParty = alias(parties, 'commitment_party');
    const links = await db
      .select({
        id: statementCommitmentLinks.id,
        relationType: statementCommitmentLinks.relationType,
        score: statementCommitmentLinks.score,
        rationale: statementCommitmentLinks.rationale,
        reviewStatus: statementCommitmentLinks.reviewStatus,
        analysisProvider: statementCommitmentLinks.analysisProvider,
        analysisModel: statementCommitmentLinks.analysisModel,
        commitmentId: manifestoCommitments.id,
        commitmentCode: manifestoCommitments.code,
        commitmentSummary: manifestoCommitments.summary,
        commitmentQuote: manifestoCommitments.verbatimQuote,
        commitmentPage: manifestoCommitments.pageNumber,
        commitmentPolicyArea: manifestoCommitments.policyArea,
        fulfillmentStatus: manifestoCommitments.fulfillmentStatus,
        commitmentPartySlug: commitmentParty.slug,
        commitmentPartyShortName: commitmentParty.shortName,
        commitmentPartyColor: commitmentParty.colorHex,
      })
      .from(statementCommitmentLinks)
      .innerJoin(manifestoCommitments, eq(statementCommitmentLinks.commitmentId, manifestoCommitments.id))
      .innerJoin(commitmentParty, eq(manifestoCommitments.partyId, commitmentParty.id))
      .where(
        and(
          eq(statementCommitmentLinks.statementId, id),
          sql`${statementCommitmentLinks.reviewStatus} <> 'rejected'`,
        ),
      )
      .orderBy(desc(statementCommitmentLinks.score));

    return c.json({
      statement: {
        ...statement,
        partySlug: row.partySlug,
        partyShortName: row.partyShortName,
        partyColor: row.partyColor,
      },
      links,
    });
  });

  app.post('/api/admin/statements/intake', async (c) => {
    if (!isAuthorizedAdmin(c)) {
      return c.json({ ok: false, error: 'Token de administración inválido o ausente' }, 401);
    }
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'JSON inválido en el cuerpo de la petición' }, 400);
    }
    const parsed = validateStatementIntakeBody(rawBody);
    if (!parsed.ok) return c.json({ ok: false, error: parsed.error }, 400);
    const input = parsed.value;

    const [partyRow] = input.partySlug
      ? await db.select({ id: parties.id }).from(parties).where(eq(parties.slug, input.partySlug)).limit(1)
      : [];
    if (input.partySlug && !partyRow) {
      return c.json({ ok: false, error: `Partido desconocido: ${input.partySlug}` }, 400);
    }
    const [sourceRow] = input.sourceSlug
      ? await db.select().from(sources).where(eq(sources.slug, input.sourceSlug)).limit(1)
      : [];
    if (input.sourceSlug && !sourceRow) {
      return c.json({ ok: false, error: `Fuente desconocida: ${input.sourceSlug}` }, 400);
    }

    const tierBySourceType: Record<string, string> = {
      official_primary: 'institutional_transcript',
      institutional_audit: 'institutional_transcript',
      party_official: 'party_primary_record',
      press_agency: 'press_agency_quote',
    };
    // Sin URL localizada nunca se eleva por encima de media_report.
    const verificationTier =
      input.canonicalUrl && sourceRow ? (tierBySourceType[sourceRow.sourceType] ?? 'media_report') : 'media_report';

    const [created] = await db
      .insert(publicStatements)
      .values({
        speaker: input.speaker,
        speakerRole: input.speakerRole ?? null,
        partyId: partyRow?.id ?? null,
        statementKind: input.statementKind,
        verificationTier,
        eventDate: new Date(input.eventDate),
        title: input.title,
        summary: input.summary,
        verbatimQuote: input.verbatimQuote ?? null,
        quoteVerificationStatus: input.verbatimQuote ? 'pending' : 'no_quote',
        policyArea: input.policyArea,
        canonicalUrl: input.canonicalUrl ?? null,
        urlStatus: input.canonicalUrl ? 'verified' : 'pending_url',
        mediaUrl: input.mediaUrl ?? null,
        mediaTimestampSec: input.mediaTimestampSec ?? null,
        sourceId: sourceRow?.id ?? null,
        sourceName: sourceRow?.name ?? null,
        reviewStatus: input.autoPublish ? 'published' : 'draft_ai',
        intakeOrigin: 'manual',
      })
      .returning();

    const { embedding: _embedding, ...safe } = created;
    void _embedding;
    return c.json(
      {
        ok: true,
        statement: safe,
        nextStep: `npm run worker -- analyze-statement --statement=${created.id} --contrast-only`,
      },
      201,
    );
  });

  app.post('/api/admin/statements/:id/decision', async (c) => {
    if (!isAuthorizedAdmin(c)) {
      return c.json({ ok: false, error: 'Token de administración inválido o ausente' }, 401);
    }
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ ok: false, error: 'ID de declaración inválido' }, 400);
    }
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'JSON inválido en el cuerpo de la petición' }, 400);
    }
    const parsed = validateStatementDecisionBody(rawBody);
    if (!parsed.ok) return c.json({ ok: false, error: parsed.error }, 400);
    const { action, quoteVerificationStatus, canonicalUrl, mediaUrl } = parsed.value;

    const result = await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(publicStatements).where(eq(publicStatements.id, id)).limit(1);
      if (!existing) return null;

      const effectiveUrl = canonicalUrl ?? existing.canonicalUrl;
      if (action === 'approve' && !effectiveUrl) {
        return { error: 'No se puede publicar sin localizar la URL de la fuente (envía canonicalUrl).' } as const;
      }

      const now = new Date();
      const [updated] = await tx
        .update(publicStatements)
        .set({
          reviewStatus: action === 'approve' ? 'published' : 'rejected',
          ...(quoteVerificationStatus ? { quoteVerificationStatus } : {}),
          ...(canonicalUrl ? { canonicalUrl, urlStatus: 'verified' } : {}),
          ...(mediaUrl ? { mediaUrl } : {}),
          updatedAt: now,
        })
        .where(eq(publicStatements.id, id))
        .returning();

      if (action === 'reject') {
        const rejectedLinks = await tx
          .update(statementCommitmentLinks)
          .set({ reviewStatus: 'rejected', reviewedAt: now })
          .where(
            and(
              eq(statementCommitmentLinks.statementId, id),
              eq(statementCommitmentLinks.reviewStatus, 'draft_ai'),
            ),
          )
          .returning({ id: statementCommitmentLinks.id });
        if (rejectedLinks.length > 0) {
          await tx
            .update(aiReviewQueue)
            .set({ status: 'rejected', reviewedAt: now })
            .where(
              and(
                eq(aiReviewQueue.targetTable, 'statement_commitment_links'),
                eq(aiReviewQueue.status, 'pending'),
                inArray(aiReviewQueue.targetId, rejectedLinks.map((l) => l.id)),
              ),
            );
        }
      }
      return { updated } as const;
    });

    if (!result) return c.json({ ok: false, error: 'Declaración no encontrada' }, 404);
    if ('error' in result) return c.json({ ok: false, error: result.error }, 400);
    const { embedding: _embedding, ...safe } = result.updated;
    void _embedding;
    return c.json({ ok: true, statement: safe });
  });

  // --- Fase 1.7: Indicadores técnicos y evolución del país (línea base 29-N) ---

  app.get('/api/indicators', async (c) => {
    const category = c.req.query('category')?.trim();
    const whereClause =
      category && category !== 'all' ? eq(indicatorDefinitions.category, category) : undefined;

    const [defs, terms] = await Promise.all([
      db
        .select({
          id: indicatorDefinitions.id,
          slug: indicatorDefinitions.slug,
          name: indicatorDefinitions.name,
          shortName: indicatorDefinitions.shortName,
          category: indicatorDefinitions.category,
          unit: indicatorDefinitions.unit,
          frequency: indicatorDefinitions.frequency,
          polarity: indicatorDefinitions.polarity,
          sourceSeriesCode: indicatorDefinitions.sourceSeriesCode,
          methodologyNote: indicatorDefinitions.methodologyNote,
          isIndustryMetric: indicatorDefinitions.isIndustryMetric,
          displayOrder: indicatorDefinitions.displayOrder,
          sourceSlug: sources.slug,
          sourceName: sources.name,
          sourceType: sources.sourceType,
          sourceBaseUrl: sources.baseUrl,
        })
        .from(indicatorDefinitions)
        .leftJoin(sources, eq(indicatorDefinitions.sourceId, sources.id))
        .where(whereClause)
        .orderBy(asc(indicatorDefinitions.displayOrder), asc(indicatorDefinitions.id)),
      db.select().from(governmentTerms).orderBy(asc(governmentTerms.startsAt)),
    ]);

    const defIds = defs.map((d) => d.id);
    const obsByIndicator = new Map<
      number,
      Array<{
        periodKey: string;
        periodStart: Date;
        periodEnd: Date;
        value: number;
        yoyChange: number | null;
        isProvisional: boolean;
        sourceUrl: string | null;
        notes: string | null;
      }>
    >();

    if (defIds.length > 0) {
      const obsRows = await db
        .select()
        .from(indicatorObservations)
        .where(inArray(indicatorObservations.indicatorId, defIds))
        .orderBy(asc(indicatorObservations.periodStart), asc(indicatorObservations.periodKey));
      for (const r of obsRows) {
        const list = obsByIndicator.get(r.indicatorId) ?? [];
        list.push({
          periodKey: r.periodKey,
          periodStart: r.periodStart,
          periodEnd: r.periodEnd,
          value: Number(r.value),
          yoyChange: r.yoyChange !== null ? Number(r.yoyChange) : null,
          isProvisional: r.isProvisional,
          sourceUrl: r.sourceUrl,
          notes: r.notes,
        });
        obsByIndicator.set(r.indicatorId, list);
      }
    }

    return c.json({
      data: defs.map((d) => {
        const points = obsByIndicator.get(d.id) ?? [];
        const summary = summarizeIndicatorSeries(points);
        return {
          ...d,
          observationsCount: points.length,
          latest: summary.latest
            ? {
                ...summary.latest,
                periodStart: summary.latest.periodStart.toISOString(),
                periodEnd: summary.latest.periodEnd.toISOString(),
              }
            : null,
          previous: summary.previous,
          baseline29n: summary.baseline29n,
          deltaFromBaseline: summary.deltaFromBaseline,
          sparkline: summary.sparkline,
        };
      }),
      governmentTerms: terms,
    });
  });

  app.get('/api/indicators/:slug/series', async (c) => {
    const slug = c.req.param('slug').trim();
    const [def] = await db
      .select({
        id: indicatorDefinitions.id,
        slug: indicatorDefinitions.slug,
        name: indicatorDefinitions.name,
        shortName: indicatorDefinitions.shortName,
        category: indicatorDefinitions.category,
        unit: indicatorDefinitions.unit,
        frequency: indicatorDefinitions.frequency,
        polarity: indicatorDefinitions.polarity,
        sourceSeriesCode: indicatorDefinitions.sourceSeriesCode,
        methodologyNote: indicatorDefinitions.methodologyNote,
        isIndustryMetric: indicatorDefinitions.isIndustryMetric,
        displayOrder: indicatorDefinitions.displayOrder,
        sourceSlug: sources.slug,
        sourceName: sources.name,
        sourceType: sources.sourceType,
        sourceBaseUrl: sources.baseUrl,
      })
      .from(indicatorDefinitions)
      .leftJoin(sources, eq(indicatorDefinitions.sourceId, sources.id))
      .where(eq(indicatorDefinitions.slug, slug))
      .limit(1);

    if (!def) return c.json({ ok: false, error: 'Indicador no encontrado' }, 404);

    const [obsRows, terms] = await Promise.all([
      db
        .select()
        .from(indicatorObservations)
        .where(eq(indicatorObservations.indicatorId, def.id))
        .orderBy(asc(indicatorObservations.periodStart), asc(indicatorObservations.periodKey)),
      db.select().from(governmentTerms).orderBy(asc(governmentTerms.startsAt)),
    ]);

    const points = obsRows.map((r) => ({
      id: r.id,
      periodKey: r.periodKey,
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      value: Number(r.value),
      yoyChange: r.yoyChange !== null ? Number(r.yoyChange) : null,
      isProvisional: r.isProvisional,
      sourceUrl: r.sourceUrl,
      notes: r.notes,
      fetchedAt: r.fetchedAt.toISOString(),
    }));

    const summary = summarizeIndicatorSeries(points);

    return c.json({
      indicator: def,
      baseline29n: summary.baseline29n,
      deltaFromBaseline: summary.deltaFromBaseline,
      observations: points.map((p) => ({
        ...p,
        periodStart: p.periodStart.toISOString(),
        periodEnd: p.periodEnd.toISOString(),
      })),
      governmentTerms: terms,
    });
  });

  app.post('/api/admin/indicators/:slug/observations', async (c) => {
    if (!isAuthorizedAdmin(c)) {
      return c.json({ ok: false, error: 'Token de administración inválido o ausente' }, 401);
    }
    const slug = c.req.param('slug').trim();
    const [def] = await db
      .select({ id: indicatorDefinitions.id, slug: indicatorDefinitions.slug })
      .from(indicatorDefinitions)
      .where(eq(indicatorDefinitions.slug, slug))
      .limit(1);
    if (!def) return c.json({ ok: false, error: 'Indicador no encontrado' }, 404);

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'JSON inválido en el cuerpo de la petición' }, 400);
    }
    const parsed = validateObservationUpsertBody(rawBody);
    if (!parsed.ok) return c.json({ ok: false, error: parsed.error }, 400);
    const input = parsed.value;

    const prevKey = previousYearKey(input.periodKey);
    const [prevRow] = prevKey
      ? await db
          .select({ value: indicatorObservations.value })
          .from(indicatorObservations)
          .where(
            and(
              eq(indicatorObservations.indicatorId, def.id),
              eq(indicatorObservations.periodKey, prevKey),
            ),
          )
          .limit(1)
      : [];
    const yoyChange =
      prevRow !== undefined ? Number((input.value - Number(prevRow.value)).toFixed(4)) : null;

    const [saved] = await db
      .insert(indicatorObservations)
      .values({
        indicatorId: def.id,
        periodKey: input.periodKey,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        value: input.value.toFixed(4),
        yoyChange: yoyChange !== null ? yoyChange.toFixed(4) : null,
        isProvisional: input.isProvisional,
        sourceUrl: input.sourceUrl ?? null,
        notes: input.notes ?? null,
        fetchedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [indicatorObservations.indicatorId, indicatorObservations.periodKey],
        set: {
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          value: input.value.toFixed(4),
          yoyChange: yoyChange !== null ? yoyChange.toFixed(4) : null,
          isProvisional: input.isProvisional,
          sourceUrl: input.sourceUrl ?? null,
          notes: input.notes ?? null,
          fetchedAt: new Date(),
        },
      })
      .returning();

    return c.json(
      {
        ok: true,
        observation: {
          ...saved,
          value: Number(saved.value),
          yoyChange: saved.yoyChange !== null ? Number(saved.yoyChange) : null,
        },
      },
      201,
    );
  });

  // --- Fase 2: Actividad parlamentaria (Congreso de los Diputados y Senado) ---

  app.get('/api/parliament/overview', async (c) => {
    const chamberRaw = c.req.query('chamber')?.trim().toLowerCase();
    const chamber = chamberRaw === 'congreso' || chamberRaw === 'senado' ? chamberRaw : undefined;
    const legislature = c.req.query('legislature')?.trim().toUpperCase() || undefined;

    const initConds: SQL[] = [];
    const voteConds: SQL[] = [];
    const groupConds: SQL[] = [];
    if (chamber) {
      initConds.push(eq(parliamentaryInitiatives.chamber, chamber));
      voteConds.push(eq(parliamentaryVotes.chamber, chamber));
      groupConds.push(eq(parliamentaryGroups.chamber, chamber));
    }
    if (legislature) {
      initConds.push(eq(parliamentaryInitiatives.legislature, legislature));
      voteConds.push(eq(parliamentaryVotes.legislature, legislature));
      groupConds.push(eq(parliamentaryGroups.legislature, legislature));
    }

    const [initCounts, voteCounts, nominalCounts, linkCounts, groups, allVotesForStats] =
      await Promise.all([
        db
          .select({
            chamber: parliamentaryInitiatives.chamber,
            status: parliamentaryInitiatives.status,
            count: sql<number>`count(*)::int`,
          })
          .from(parliamentaryInitiatives)
          .where(initConds.length > 0 ? and(...initConds) : undefined)
          .groupBy(parliamentaryInitiatives.chamber, parliamentaryInitiatives.status),
        db
          .select({
            chamber: parliamentaryVotes.chamber,
            passed: parliamentaryVotes.passed,
            count: sql<number>`count(*)::int`,
          })
          .from(parliamentaryVotes)
          .where(voteConds.length > 0 ? and(...voteConds) : undefined)
          .groupBy(parliamentaryVotes.chamber, parliamentaryVotes.passed),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(parliamentaryVoteRecords),
        db
          .select({
            reviewStatus: commitmentParliamentLinks.reviewStatus,
            count: sql<number>`count(*)::int`,
          })
          .from(commitmentParliamentLinks)
          .groupBy(commitmentParliamentLinks.reviewStatus),
        db
          .select({
            id: parliamentaryGroups.id,
            chamber: parliamentaryGroups.chamber,
            legislature: parliamentaryGroups.legislature,
            code: parliamentaryGroups.code,
            name: parliamentaryGroups.name,
            shortName: parliamentaryGroups.shortName,
            seatCount: parliamentaryGroups.seatCount,
            memberPartySlugs: parliamentaryGroups.memberPartySlugs,
            partySlug: parties.slug,
            partyShortName: parties.shortName,
            partyColorHex: parties.colorHex,
          })
          .from(parliamentaryGroups)
          .leftJoin(parties, eq(parliamentaryGroups.partyId, parties.id))
          .where(groupConds.length > 0 ? and(...groupConds) : undefined)
          .orderBy(asc(parliamentaryGroups.chamber), desc(parliamentaryGroups.seatCount)),
        db
          .select({ groupSummary: parliamentaryVotes.groupSummary })
          .from(parliamentaryVotes)
          .where(voteConds.length > 0 ? and(...voteConds) : undefined),
      ]);

    const totalInitiatives = initCounts.reduce((acc, r) => acc + r.count, 0);
    const congresoInitiatives = initCounts
      .filter((r) => r.chamber === 'congreso')
      .reduce((acc, r) => acc + r.count, 0);
    const senadoInitiatives = initCounts
      .filter((r) => r.chamber === 'senado')
      .reduce((acc, r) => acc + r.count, 0);
    const totalVotes = voteCounts.reduce((acc, r) => acc + r.count, 0);
    const passedVotes = voteCounts
      .filter((r) => r.passed)
      .reduce((acc, r) => acc + r.count, 0);
    const approvedLinks =
      linkCounts.find((r) => r.reviewStatus === 'approved')?.count ?? 0;
    const pendingLinks =
      linkCounts.find((r) => r.reviewStatus === 'pending')?.count ?? 0;

    return c.json({
      totals: {
        initiatives: totalInitiatives,
        congresoInitiatives,
        senadoInitiatives,
        votes: totalVotes,
        passedVotes,
        nominalRecords: nominalCounts[0]?.count ?? 0,
        approvedLinks,
        pendingLinks,
      },
      initiativesByStatus: initCounts,
      groups,
      partyVoteStats: summarizePartyVotes(allVotesForStats),
    });
  });

  app.get('/api/parliament/initiatives', async (c) => {
    const filters = parseParliamentFilters({
      chamber: c.req.query('chamber'),
      legislature: c.req.query('legislature'),
      policyArea: c.req.query('policyArea'),
      status: c.req.query('status'),
      type: c.req.query('type'),
      senateOutcome: c.req.query('senateOutcome'),
      party: c.req.query('party'),
      q: c.req.query('q'),
      limit: c.req.query('limit'),
      offset: c.req.query('offset'),
    });

    const conds: SQL[] = [];
    if (filters.chamber) conds.push(eq(parliamentaryInitiatives.chamber, filters.chamber));
    if (filters.legislature) conds.push(eq(parliamentaryInitiatives.legislature, filters.legislature));
    if (filters.policyArea) conds.push(eq(parliamentaryInitiatives.policyArea, filters.policyArea));
    if (filters.status) conds.push(eq(parliamentaryInitiatives.status, filters.status));
    if (filters.initiativeType) {
      conds.push(eq(parliamentaryInitiatives.initiativeType, filters.initiativeType));
    }
    if (filters.senateOutcome) {
      conds.push(eq(parliamentaryInitiatives.senateOutcome, filters.senateOutcome));
    }
    if (filters.partySlug) {
      const [p] = await db
        .select({ id: parties.id })
        .from(parties)
        .where(eq(parties.slug, filters.partySlug))
        .limit(1);
      if (p) conds.push(eq(parliamentaryInitiatives.authorPartyId, p.id));
    }
    if (filters.q) {
      const pattern = `%${filters.q}%`;
      conds.push(
        or(
          ilike(parliamentaryInitiatives.title, pattern),
          ilike(parliamentaryInitiatives.expediente, pattern),
          ilike(parliamentaryInitiatives.authorRaw, pattern),
        )!,
      );
    }

    const whereClause = conds.length > 0 ? and(...conds) : undefined;

    const [rows, countRows] = await Promise.all([
      db
        .select({
          id: parliamentaryInitiatives.id,
          chamber: parliamentaryInitiatives.chamber,
          legislature: parliamentaryInitiatives.legislature,
          expediente: parliamentaryInitiatives.expediente,
          initiativeType: parliamentaryInitiatives.initiativeType,
          rawType: parliamentaryInitiatives.rawType,
          title: parliamentaryInitiatives.title,
          summary: parliamentaryInitiatives.summary,
          policyArea: parliamentaryInitiatives.policyArea,
          authorRaw: parliamentaryInitiatives.authorRaw,
          status: parliamentaryInitiatives.status,
          rawStatus: parliamentaryInitiatives.rawStatus,
          presentedAt: parliamentaryInitiatives.presentedAt,
          senateOutcome: parliamentaryInitiatives.senateOutcome,
          amendmentsCount: parliamentaryInitiatives.amendmentsCount,
          relatedCongresoExpediente: parliamentaryInitiatives.relatedCongresoExpediente,
          sourceUrl: parliamentaryInitiatives.sourceUrl,
          authorPartySlug: parties.slug,
          authorPartyShortName: parties.shortName,
          authorPartyColorHex: parties.colorHex,
          boeId: legalActs.boeId,
          boeTitle: legalActs.title,
        })
        .from(parliamentaryInitiatives)
        .leftJoin(parties, eq(parliamentaryInitiatives.authorPartyId, parties.id))
        .leftJoin(legalActs, eq(parliamentaryInitiatives.legalActId, legalActs.id))
        .where(whereClause)
        .orderBy(desc(parliamentaryInitiatives.presentedAt), desc(parliamentaryInitiatives.id))
        .limit(filters.limit)
        .offset(filters.offset),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(parliamentaryInitiatives)
        .where(whereClause),
    ]);

    return c.json({
      data: rows,
      pagination: {
        total: countRows[0]?.total ?? 0,
        limit: filters.limit,
        offset: filters.offset,
      },
    });
  });

  app.get('/api/parliament/initiatives/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ ok: false, error: 'ID de iniciativa inválido' }, 400);
    }

    const [initiative] = await db
      .select({
        id: parliamentaryInitiatives.id,
        chamber: parliamentaryInitiatives.chamber,
        legislature: parliamentaryInitiatives.legislature,
        expediente: parliamentaryInitiatives.expediente,
        initiativeType: parliamentaryInitiatives.initiativeType,
        rawType: parliamentaryInitiatives.rawType,
        title: parliamentaryInitiatives.title,
        summary: parliamentaryInitiatives.summary,
        policyArea: parliamentaryInitiatives.policyArea,
        authorRaw: parliamentaryInitiatives.authorRaw,
        status: parliamentaryInitiatives.status,
        rawStatus: parliamentaryInitiatives.rawStatus,
        presentedAt: parliamentaryInitiatives.presentedAt,
        qualifiedAt: parliamentaryInitiatives.qualifiedAt,
        closedAt: parliamentaryInitiatives.closedAt,
        senateOutcome: parliamentaryInitiatives.senateOutcome,
        amendmentsCount: parliamentaryInitiatives.amendmentsCount,
        amendmentsMeta: parliamentaryInitiatives.amendmentsMeta,
        tramitacionSteps: parliamentaryInitiatives.tramitacionSteps,
        relatedCongresoExpediente: parliamentaryInitiatives.relatedCongresoExpediente,
        sourceUrl: parliamentaryInitiatives.sourceUrl,
        rawUrl: parliamentaryInitiatives.rawUrl,
        rawSha256: parliamentaryInitiatives.rawSha256,
        authorPartySlug: parties.slug,
        authorPartyShortName: parties.shortName,
        authorPartyColorHex: parties.colorHex,
        boeId: legalActs.boeId,
        boeTitle: legalActs.title,
        boeSourceUrl: legalActs.sourceUrl,
      })
      .from(parliamentaryInitiatives)
      .leftJoin(parties, eq(parliamentaryInitiatives.authorPartyId, parties.id))
      .leftJoin(legalActs, eq(parliamentaryInitiatives.legalActId, legalActs.id))
      .where(eq(parliamentaryInitiatives.id, id))
      .limit(1);

    if (!initiative) {
      return c.json({ ok: false, error: 'Iniciativa no encontrada' }, 404);
    }

    const [votes, links] = await Promise.all([
      db
        .select({
          id: parliamentaryVotes.id,
          chamber: parliamentaryVotes.chamber,
          voteExternalId: parliamentaryVotes.voteExternalId,
          voteDate: parliamentaryVotes.voteDate,
          title: parliamentaryVotes.title,
          voteKind: parliamentaryVotes.voteKind,
          yesCount: parliamentaryVotes.yesCount,
          noCount: parliamentaryVotes.noCount,
          abstainCount: parliamentaryVotes.abstainCount,
          passed: parliamentaryVotes.passed,
          groupSummary: parliamentaryVotes.groupSummary,
          sourceUrl: parliamentaryVotes.sourceUrl,
        })
        .from(parliamentaryVotes)
        .where(eq(parliamentaryVotes.initiativeId, id))
        .orderBy(desc(parliamentaryVotes.voteDate)),
      db
        .select({
          id: commitmentParliamentLinks.id,
          relationType: commitmentParliamentLinks.relationType,
          partyPosition: commitmentParliamentLinks.partyPosition,
          score: commitmentParliamentLinks.score,
          rationale: commitmentParliamentLinks.rationale,
          reviewStatus: commitmentParliamentLinks.reviewStatus,
          commitmentId: manifestoCommitments.id,
          commitmentCode: manifestoCommitments.code,
          commitmentSummary: manifestoCommitments.summary,
          partySlug: parties.slug,
          partyShortName: parties.shortName,
          partyColorHex: parties.colorHex,
        })
        .from(commitmentParliamentLinks)
        .innerJoin(
          manifestoCommitments,
          eq(commitmentParliamentLinks.commitmentId, manifestoCommitments.id),
        )
        .innerJoin(parties, eq(commitmentParliamentLinks.partyId, parties.id))
        .where(eq(commitmentParliamentLinks.initiativeId, id))
        .orderBy(desc(commitmentParliamentLinks.score)),
    ]);

    return c.json({ initiative, votes, commitmentLinks: links });
  });

  app.get('/api/parliament/votes', async (c) => {
    const filters = parseParliamentFilters({
      chamber: c.req.query('chamber'),
      legislature: c.req.query('legislature'),
      policyArea: c.req.query('policyArea'),
      voteKind: c.req.query('voteKind'),
      party: c.req.query('party'),
      q: c.req.query('q'),
      limit: c.req.query('limit'),
      offset: c.req.query('offset'),
    });
    const passedParam = c.req.query('passed');

    const conds: SQL[] = [];
    if (filters.chamber) conds.push(eq(parliamentaryVotes.chamber, filters.chamber));
    if (filters.legislature) conds.push(eq(parliamentaryVotes.legislature, filters.legislature));
    if (filters.policyArea) conds.push(eq(parliamentaryVotes.policyArea, filters.policyArea));
    if (filters.voteKind) conds.push(eq(parliamentaryVotes.voteKind, filters.voteKind));
    if (passedParam === 'true') conds.push(eq(parliamentaryVotes.passed, true));
    if (passedParam === 'false') conds.push(eq(parliamentaryVotes.passed, false));
    if (filters.q) {
      const pattern = `%${filters.q}%`;
      conds.push(
        or(
          ilike(parliamentaryVotes.title, pattern),
          ilike(parliamentaryVotes.subject, pattern),
          ilike(parliamentaryVotes.expedienteRef, pattern),
        )!,
      );
    }

    const whereClause = conds.length > 0 ? and(...conds) : undefined;

    const [rows, countRows] = await Promise.all([
      db
        .select({
          id: parliamentaryVotes.id,
          chamber: parliamentaryVotes.chamber,
          legislature: parliamentaryVotes.legislature,
          voteExternalId: parliamentaryVotes.voteExternalId,
          sessionNumber: parliamentaryVotes.sessionNumber,
          voteNumber: parliamentaryVotes.voteNumber,
          voteDate: parliamentaryVotes.voteDate,
          title: parliamentaryVotes.title,
          subject: parliamentaryVotes.subject,
          voteKind: parliamentaryVotes.voteKind,
          initiativeId: parliamentaryVotes.initiativeId,
          expedienteRef: parliamentaryVotes.expedienteRef,
          policyArea: parliamentaryVotes.policyArea,
          presentCount: parliamentaryVotes.presentCount,
          yesCount: parliamentaryVotes.yesCount,
          noCount: parliamentaryVotes.noCount,
          abstainCount: parliamentaryVotes.abstainCount,
          noVoteCount: parliamentaryVotes.noVoteCount,
          passed: parliamentaryVotes.passed,
          groupSummary: parliamentaryVotes.groupSummary,
          sourceUrl: parliamentaryVotes.sourceUrl,
        })
        .from(parliamentaryVotes)
        .where(whereClause)
        .orderBy(desc(parliamentaryVotes.voteDate), desc(parliamentaryVotes.id))
        .limit(filters.limit)
        .offset(filters.offset),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(parliamentaryVotes)
        .where(whereClause),
    ]);

    return c.json({
      data: rows,
      pagination: {
        total: countRows[0]?.total ?? 0,
        limit: filters.limit,
        offset: filters.offset,
      },
    });
  });

  app.get('/api/parliament/votes/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ ok: false, error: 'ID de votación inválido' }, 400);
    }
    const groupFilter = c.req.query('group')?.trim();

    const [vote] = await db
      .select({
        id: parliamentaryVotes.id,
        chamber: parliamentaryVotes.chamber,
        legislature: parliamentaryVotes.legislature,
        voteExternalId: parliamentaryVotes.voteExternalId,
        sessionNumber: parliamentaryVotes.sessionNumber,
        voteNumber: parliamentaryVotes.voteNumber,
        voteDate: parliamentaryVotes.voteDate,
        title: parliamentaryVotes.title,
        subject: parliamentaryVotes.subject,
        voteKind: parliamentaryVotes.voteKind,
        initiativeId: parliamentaryVotes.initiativeId,
        expedienteRef: parliamentaryVotes.expedienteRef,
        policyArea: parliamentaryVotes.policyArea,
        presentCount: parliamentaryVotes.presentCount,
        yesCount: parliamentaryVotes.yesCount,
        noCount: parliamentaryVotes.noCount,
        abstainCount: parliamentaryVotes.abstainCount,
        noVoteCount: parliamentaryVotes.noVoteCount,
        passed: parliamentaryVotes.passed,
        groupSummary: parliamentaryVotes.groupSummary,
        sourceUrl: parliamentaryVotes.sourceUrl,
        rawSha256: parliamentaryVotes.rawSha256,
      })
      .from(parliamentaryVotes)
      .where(eq(parliamentaryVotes.id, id))
      .limit(1);

    if (!vote) {
      return c.json({ ok: false, error: 'Votación no encontrada' }, 404);
    }

    const recConds: SQL[] = [eq(parliamentaryVoteRecords.voteId, id)];
    if (groupFilter && groupFilter !== 'all') {
      recConds.push(eq(parliamentaryVoteRecords.groupCode, groupFilter));
    }

    const [records, links] = await Promise.all([
      db
        .select({
          id: parliamentaryVoteRecords.id,
          legislatorName: parliamentaryVoteRecords.legislatorName,
          seat: parliamentaryVoteRecords.seat,
          groupCode: parliamentaryVoteRecords.groupCode,
          voteCast: parliamentaryVoteRecords.voteCast,
          rawVote: parliamentaryVoteRecords.rawVote,
          partySlug: parties.slug,
          partyShortName: parties.shortName,
          partyColorHex: parties.colorHex,
        })
        .from(parliamentaryVoteRecords)
        .leftJoin(parties, eq(parliamentaryVoteRecords.partyId, parties.id))
        .where(and(...recConds))
        .orderBy(asc(parliamentaryVoteRecords.groupCode), asc(parliamentaryVoteRecords.legislatorName)),
      db
        .select({
          id: commitmentParliamentLinks.id,
          relationType: commitmentParliamentLinks.relationType,
          partyPosition: commitmentParliamentLinks.partyPosition,
          score: commitmentParliamentLinks.score,
          rationale: commitmentParliamentLinks.rationale,
          reviewStatus: commitmentParliamentLinks.reviewStatus,
          commitmentId: manifestoCommitments.id,
          commitmentCode: manifestoCommitments.code,
          commitmentSummary: manifestoCommitments.summary,
          partySlug: parties.slug,
          partyShortName: parties.shortName,
          partyColorHex: parties.colorHex,
        })
        .from(commitmentParliamentLinks)
        .innerJoin(
          manifestoCommitments,
          eq(commitmentParliamentLinks.commitmentId, manifestoCommitments.id),
        )
        .innerJoin(parties, eq(commitmentParliamentLinks.partyId, parties.id))
        .where(eq(commitmentParliamentLinks.voteId, id))
        .orderBy(desc(commitmentParliamentLinks.score)),
    ]);

    return c.json({ vote, records, commitmentLinks: links });
  });

  app.get('/api/parliament/traceability', async (c) => {
    const partySlug = c.req.query('party')?.trim();
    const commitmentIdRaw = c.req.query('commitmentId');
    const includePending = c.req.query('includePending') === 'true';

    const conds: SQL[] = [];
    if (!includePending) {
      conds.push(eq(commitmentParliamentLinks.reviewStatus, 'approved'));
    }
    if (partySlug && partySlug !== 'all') {
      const [p] = await db
        .select({ id: parties.id })
        .from(parties)
        .where(eq(parties.slug, partySlug))
        .limit(1);
      if (p) conds.push(eq(commitmentParliamentLinks.partyId, p.id));
    }
    if (commitmentIdRaw) {
      const cid = Number(commitmentIdRaw);
      if (Number.isInteger(cid) && cid > 0) {
        conds.push(eq(commitmentParliamentLinks.commitmentId, cid));
      }
    }

    const rows = await db
      .select({
        id: commitmentParliamentLinks.id,
        relationType: commitmentParliamentLinks.relationType,
        partyPosition: commitmentParliamentLinks.partyPosition,
        score: commitmentParliamentLinks.score,
        rationale: commitmentParliamentLinks.rationale,
        matchSource: commitmentParliamentLinks.matchSource,
        reviewStatus: commitmentParliamentLinks.reviewStatus,
        createdAt: commitmentParliamentLinks.createdAt,
        commitmentId: manifestoCommitments.id,
        commitmentCode: manifestoCommitments.code,
        commitmentArea: manifestoCommitments.policyArea,
        commitmentSummary: manifestoCommitments.summary,
        partySlug: parties.slug,
        partyShortName: parties.shortName,
        partyColorHex: parties.colorHex,
        initiativeId: parliamentaryInitiatives.id,
        initiativeChamber: parliamentaryInitiatives.chamber,
        initiativeExpediente: parliamentaryInitiatives.expediente,
        initiativeTitle: parliamentaryInitiatives.title,
        initiativeStatus: parliamentaryInitiatives.status,
        initiativeSourceUrl: parliamentaryInitiatives.sourceUrl,
        voteId: parliamentaryVotes.id,
        voteChamber: parliamentaryVotes.chamber,
        voteDate: parliamentaryVotes.voteDate,
        voteTitle: parliamentaryVotes.title,
        votePassed: parliamentaryVotes.passed,
        voteSourceUrl: parliamentaryVotes.sourceUrl,
      })
      .from(commitmentParliamentLinks)
      .innerJoin(
        manifestoCommitments,
        eq(commitmentParliamentLinks.commitmentId, manifestoCommitments.id),
      )
      .innerJoin(parties, eq(commitmentParliamentLinks.partyId, parties.id))
      .leftJoin(
        parliamentaryInitiatives,
        eq(commitmentParliamentLinks.initiativeId, parliamentaryInitiatives.id),
      )
      .leftJoin(parliamentaryVotes, eq(commitmentParliamentLinks.voteId, parliamentaryVotes.id))
      .where(conds.length > 0 ? and(...conds) : undefined)
      .orderBy(desc(commitmentParliamentLinks.score), desc(commitmentParliamentLinks.id))
      .limit(100);

    return c.json({ data: rows });
  });

  // --- Fase 3: Contratación pública (PLACSP) y Subvenciones (BDNS / SNPSAP) ---

  app.get('/api/procurement/overview', async (c) => {
    const [contractRows, callTotals, grantTotals, orgCounts, aliasCounts] = await Promise.all([
      db
        .select({
          feedKind: publicContracts.feedKind,
          contractingBodyName: publicContracts.contractingBodyName,
          awardeeName: publicContracts.awardeeName,
          awardeeTaxId: publicContracts.awardeeTaxId,
          awardAmountEur: publicContracts.awardAmountEur,
          finalAmountEur: publicContracts.finalAmountEur,
          overrunPct: publicContracts.overrunPct,
          offersReceived: publicContracts.offersReceived,
          modificationsCount: publicContracts.modificationsCount,
        })
        .from(publicContracts),
      db
        .select({
          count: sql<number>`count(*)::int`,
          mrrCount: sql<number>`count(*) filter (where ${subsidyCalls.isMrr} = true)::int`,
          totalBudget: sql<string>`coalesce(sum(${subsidyCalls.budgetAmountEur}), 0)::text`,
        })
        .from(subsidyCalls),
      db
        .select({
          count: sql<number>`count(*)::int`,
          totalGranted: sql<string>`coalesce(sum(${subsidyGrants.amountEur}), 0)::text`,
        })
        .from(subsidyGrants),
      db.select({ count: sql<number>`count(*)::int` }).from(organizations),
      db
        .select({
          reviewStatus: organizationAliases.reviewStatus,
          count: sql<number>`count(*)::int`,
        })
        .from(organizationAliases)
        .groupBy(organizationAliases.reviewStatus),
    ]);

    const metrics = summarizeProcurementMetrics(
      contractRows.map((r) => ({
        feedKind: r.feedKind,
        contractingBodyName: r.contractingBodyName,
        awardeeName: r.awardeeName,
        awardeeTaxId: r.awardeeTaxId,
        awardAmountEur: r.awardAmountEur !== null ? Number(r.awardAmountEur) : null,
        finalAmountEur: r.finalAmountEur !== null ? Number(r.finalAmountEur) : null,
        overrunPct: r.overrunPct !== null ? Number(r.overrunPct) : null,
        offersReceived: r.offersReceived,
        modificationsCount: r.modificationsCount,
      })),
    );

    const minorContractsCount = contractRows.filter((r) => r.feedKind === 'contrato_menor').length;

    return c.json({
      totals: {
        contracts: metrics.totalContracts,
        minorContracts: minorContractsCount,
        totalAwardedEur: metrics.totalAwardedEur,
        subsidyCalls: callTotals[0]?.count ?? 0,
        mrrCalls: callTotals[0]?.mrrCount ?? 0,
        totalCallsBudgetEur: Number(callTotals[0]?.totalBudget ?? 0),
        subsidyGrants: grantTotals[0]?.count ?? 0,
        totalGrantedEur: Number(grantTotals[0]?.totalGranted ?? 0),
        organizations: orgCounts[0]?.count ?? 0,
        approvedAliases: aliasCounts.find((a) => a.reviewStatus === 'approved')?.count ?? 0,
        pendingAliases: aliasCounts.find((a) => a.reviewStatus === 'pending')?.count ?? 0,
      },
      indicators: metrics,
    });
  });

  app.get('/api/procurement/contracts', async (c) => {
    const f = parseProcurementFilters({
      feedKind: c.req.query('feedKind'),
      statusCode: c.req.query('statusCode'),
      contractType: c.req.query('contractType'),
      procedureType: c.req.query('procedureType'),
      policyArea: c.req.query('policyArea'),
      isUte: c.req.query('isUte'),
      onlyModified: c.req.query('onlyModified'),
      onlySingleBidder: c.req.query('onlySingleBidder'),
      q: c.req.query('q'),
      limit: c.req.query('limit'),
      offset: c.req.query('offset'),
    });

    const conds: SQL[] = [];
    if (f.feedKind) conds.push(eq(publicContracts.feedKind, f.feedKind));
    if (f.statusCode) conds.push(eq(publicContracts.statusCode, f.statusCode));
    if (f.contractType) conds.push(eq(publicContracts.contractType, f.contractType));
    if (f.procedureType) conds.push(eq(publicContracts.procedureType, f.procedureType));
    if (f.policyArea) conds.push(eq(publicContracts.policyArea, f.policyArea));
    if (f.isUte) conds.push(eq(publicContracts.isUte, true));
    if (f.onlyModified) conds.push(sql`${publicContracts.modificationsCount} > 0`);
    if (f.onlySingleBidder) conds.push(eq(publicContracts.offersReceived, 1));
    if (f.q) {
      const pattern = `%${f.q}%`;
      conds.push(
        or(
          ilike(publicContracts.title, pattern),
          ilike(publicContracts.expediente, pattern),
          ilike(publicContracts.contractingBodyName, pattern),
          ilike(publicContracts.awardeeName, pattern),
          ilike(publicContracts.awardeeTaxId, pattern),
        )!,
      );
    }

    const whereClause = conds.length > 0 ? and(...conds) : undefined;

    const [rows, countRows] = await Promise.all([
      db
        .select({
          id: publicContracts.id,
          expediente: publicContracts.expediente,
          feedKind: publicContracts.feedKind,
          statusCode: publicContracts.statusCode,
          title: publicContracts.title,
          contractType: publicContracts.contractType,
          procedureType: publicContracts.procedureType,
          cpvCode: publicContracts.cpvCode,
          policyArea: publicContracts.policyArea,
          contractingBodyName: publicContracts.contractingBodyName,
          contractingBodyDir3: publicContracts.contractingBodyDir3,
          awardeeName: publicContracts.awardeeName,
          awardeeTaxId: publicContracts.awardeeTaxId,
          isUte: publicContracts.isUte,
          budgetAmountEur: publicContracts.budgetAmountEur,
          awardAmountEur: publicContracts.awardAmountEur,
          finalAmountEur: publicContracts.finalAmountEur,
          overrunPct: publicContracts.overrunPct,
          offersReceived: publicContracts.offersReceived,
          modificationsCount: publicContracts.modificationsCount,
          extensionsCount: publicContracts.extensionsCount,
          publishedAt: publicContracts.publishedAt,
          awardedAt: publicContracts.awardedAt,
          sourceUrl: publicContracts.sourceUrl,
        })
        .from(publicContracts)
        .where(whereClause)
        .orderBy(desc(publicContracts.awardedAt), desc(publicContracts.publishedAt), desc(publicContracts.id))
        .limit(f.limit)
        .offset(f.offset),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(publicContracts)
        .where(whereClause),
    ]);

    return c.json({
      data: rows.map((r) => ({
        ...r,
        budgetAmountEur: r.budgetAmountEur !== null ? Number(r.budgetAmountEur) : null,
        awardAmountEur: r.awardAmountEur !== null ? Number(r.awardAmountEur) : null,
        finalAmountEur: r.finalAmountEur !== null ? Number(r.finalAmountEur) : null,
        overrunPct: r.overrunPct !== null ? Number(r.overrunPct) : null,
      })),
      pagination: { total: countRows[0]?.total ?? 0, limit: f.limit, offset: f.offset },
    });
  });

  app.get('/api/procurement/subsidies/calls', async (c) => {
    const f = parseProcurementFilters({
      grantingLevel: c.req.query('grantingLevel'),
      isMrr: c.req.query('isMrr'),
      policyArea: c.req.query('policyArea'),
      q: c.req.query('q'),
      limit: c.req.query('limit'),
      offset: c.req.query('offset'),
    });

    const conds: SQL[] = [];
    if (f.grantingLevel) conds.push(eq(subsidyCalls.grantingLevel, f.grantingLevel));
    if (f.isMrr) conds.push(eq(subsidyCalls.isMrr, true));
    if (f.policyArea) conds.push(eq(subsidyCalls.policyArea, f.policyArea));
    if (f.q) {
      const pattern = `%${f.q}%`;
      conds.push(
        or(
          ilike(subsidyCalls.title, pattern),
          ilike(subsidyCalls.bdnsCode, pattern),
          ilike(subsidyCalls.grantingBodyName, pattern),
        )!,
      );
    }

    const whereClause = conds.length > 0 ? and(...conds) : undefined;

    const [rows, countRows] = await Promise.all([
      db
        .select()
        .from(subsidyCalls)
        .where(whereClause)
        .orderBy(desc(subsidyCalls.publishedAt), desc(subsidyCalls.id))
        .limit(f.limit)
        .offset(f.offset),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(subsidyCalls)
        .where(whereClause),
    ]);

    return c.json({
      data: rows.map((r) => ({
        ...r,
        budgetAmountEur: r.budgetAmountEur !== null ? Number(r.budgetAmountEur) : null,
      })),
      pagination: { total: countRows[0]?.total ?? 0, limit: f.limit, offset: f.offset },
    });
  });

  app.get('/api/procurement/subsidies/grants', async (c) => {
    const f = parseProcurementFilters({
      policyArea: c.req.query('policyArea'),
      minAmount: c.req.query('minAmount'),
      q: c.req.query('q'),
      limit: c.req.query('limit'),
      offset: c.req.query('offset'),
    });
    const bdnsCode = c.req.query('bdnsCode')?.trim();

    const conds: SQL[] = [];
    if (bdnsCode) conds.push(eq(subsidyGrants.bdnsCode, bdnsCode));
    if (f.policyArea) conds.push(eq(subsidyGrants.policyArea, f.policyArea));
    if (f.minAmount) conds.push(gte(subsidyGrants.amountEur, f.minAmount.toFixed(2)));
    if (f.q) {
      const pattern = `%${f.q}%`;
      conds.push(
        or(
          ilike(subsidyGrants.beneficiaryName, pattern),
          ilike(subsidyGrants.beneficiaryTaxId, pattern),
          ilike(subsidyGrants.callTitle, pattern),
          ilike(subsidyGrants.bdnsCode, pattern),
        )!,
      );
    }

    const whereClause = conds.length > 0 ? and(...conds) : undefined;

    const [rows, countRows] = await Promise.all([
      db
        .select()
        .from(subsidyGrants)
        .where(whereClause)
        .orderBy(desc(subsidyGrants.amountEur), desc(subsidyGrants.grantedAt))
        .limit(f.limit)
        .offset(f.offset),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(subsidyGrants)
        .where(whereClause),
    ]);

    return c.json({
      data: rows.map((r) => ({
        ...r,
        amountEur: Number(r.amountEur),
        equivalentAidEur: r.equivalentAidEur !== null ? Number(r.equivalentAidEur) : null,
      })),
      pagination: { total: countRows[0]?.total ?? 0, limit: f.limit, offset: f.offset },
    });
  });

  app.get('/api/procurement/entities', async (c) => {
    const q = c.req.query('q')?.trim();
    const conds: SQL[] = [];
    if (q) {
      const pattern = `%${q}%`;
      conds.push(
        or(
          ilike(organizations.name, pattern),
          ilike(organizations.taxId, pattern),
          ilike(organizations.dir3Code, pattern),
        )!,
      );
    }

    const rows = await db
      .select({
        id: organizations.id,
        slug: organizations.slug,
        name: organizations.name,
        taxId: organizations.taxId,
        dir3Code: organizations.dir3Code,
        bmeTicker: organizations.bmeTicker,
        orgType: organizations.orgType,
        isIbex35: organizations.isIbex35,
        isStateOwned: organizations.isStateOwned,
        contractsWonCount: sql<number>`(select count(*)::int from public_contracts pc where pc.awardee_org_id = ${organizations.id})`,
        contractsWonEur: sql<string>`coalesce((select sum(coalesce(pc.final_amount_eur, pc.award_amount_eur, 0)) from public_contracts pc where pc.awardee_org_id = ${organizations.id}), 0)::text`,
        grantsCount: sql<number>`(select count(*)::int from subsidy_grants sg where sg.beneficiary_org_id = ${organizations.id})`,
        grantsEur: sql<string>`coalesce((select sum(sg.amount_eur) from subsidy_grants sg where sg.beneficiary_org_id = ${organizations.id}), 0)::text`,
      })
      .from(organizations)
      .where(conds.length > 0 ? and(...conds) : undefined)
      .orderBy(desc(organizations.id))
      .limit(60);

    return c.json({
      data: rows.map((r) => ({
        ...r,
        contractsWonEur: Number(r.contractsWonEur),
        grantsEur: Number(r.grantsEur),
      })),
    });
  });

  // --- Fase 4: Cuentas públicas, empresas estratégicas (SEPI/IBEX/CNMV), TCU/AIReF y OCI ---

  app.get('/api/governance/overview', async (c) => {
    const [shareRows, cnmvCounts, auditCounts, conflictCounts] = await Promise.all([
      db
        .select({
          holderSlug: stateShareholdings.holderSlug,
          holderName: stateShareholdings.holderName,
          ownershipPct: stateShareholdings.ownershipPct,
          isMajorityControl: stateShareholdings.isMajorityControl,
          isIbex35: organizations.isIbex35,
        })
        .from(stateShareholdings)
        .innerJoin(organizations, eq(stateShareholdings.organizationId, organizations.id)),
      db.select({ count: sql<number>`count(*)::int` }).from(cnmvFilings),
      db
        .select({
          total: sql<number>`count(*)::int`,
          flagged: sql<number>`count(*) filter (where ${auditReports.irregularitiesFlagged} = true)::int`,
        })
        .from(auditReports),
      db
        .select({
          total: sql<number>`count(*)::int`,
          revolving: sql<number>`count(*) filter (where ${conflictResolutions.isRevolvingDoor} = true)::int`,
        })
        .from(conflictResolutions),
    ]);

    const normalizedShares = shareRows.map((r) => ({
      ...r,
      ownershipPct: Number(r.ownershipPct),
    }));

    return c.json({
      totals: {
        shareholdings: normalizedShares.length,
        ibexWithStateCount: normalizedShares.filter((r) => r.isIbex35).length,
        majorityControlCount: normalizedShares.filter((r) => r.isMajorityControl).length,
        cnmvFilings: cnmvCounts[0]?.count ?? 0,
        auditReports: auditCounts[0]?.total ?? 0,
        irregularityAudits: auditCounts[0]?.flagged ?? 0,
        conflictResolutions: conflictCounts[0]?.total ?? 0,
        revolvingDoorCount: conflictCounts[0]?.revolving ?? 0,
      },
      byHolder: summarizeShareholdingsByHolder(normalizedShares),
    });
  });

  app.get('/api/governance/shareholdings', async (c) => {
    const f = parseGovernanceFilters({
      holder: c.req.query('holder'),
      onlyIbex: c.req.query('onlyIbex'),
      onlyMajority: c.req.query('onlyMajority'),
      q: c.req.query('q'),
    });

    const conds: SQL[] = [];
    if (f.holder) conds.push(eq(stateShareholdings.holderSlug, f.holder));
    if (f.onlyIbex) conds.push(eq(organizations.isIbex35, true));
    if (f.onlyMajority) conds.push(eq(stateShareholdings.isMajorityControl, true));
    if (f.q) {
      const pattern = `%${f.q}%`;
      conds.push(
        or(
          ilike(organizations.name, pattern),
          ilike(organizations.bmeTicker, pattern),
          ilike(stateShareholdings.sector, pattern),
          ilike(stateShareholdings.holderName, pattern),
        )!,
      );
    }

    const rows = await db
      .select({
        id: stateShareholdings.id,
        holderName: stateShareholdings.holderName,
        holderSlug: stateShareholdings.holderSlug,
        ownershipPct: stateShareholdings.ownershipPct,
        sector: stateShareholdings.sector,
        isMajorityControl: stateShareholdings.isMajorityControl,
        isStrategic: stateShareholdings.isStrategic,
        asOfDate: stateShareholdings.asOfDate,
        sourceUrl: stateShareholdings.sourceUrl,
        notes: stateShareholdings.notes,
        orgId: organizations.id,
        orgName: organizations.name,
        taxId: organizations.taxId,
        bmeTicker: organizations.bmeTicker,
        isIbex35: organizations.isIbex35,
        isStateOwned: organizations.isStateOwned,
      })
      .from(stateShareholdings)
      .innerJoin(organizations, eq(stateShareholdings.organizationId, organizations.id))
      .where(conds.length > 0 ? and(...conds) : undefined)
      .orderBy(desc(stateShareholdings.ownershipPct), asc(organizations.name));

    return c.json({
      data: rows.map((r) => ({ ...r, ownershipPct: Number(r.ownershipPct) })),
    });
  });

  app.get('/api/governance/audits', async (c) => {
    const f = parseGovernanceFilters({
      organism: c.req.query('organism'),
      scope: c.req.query('scope'),
      onlyIrregularities: c.req.query('onlyIrregularities'),
      q: c.req.query('q'),
      limit: c.req.query('limit'),
      offset: c.req.query('offset'),
    });

    const conds: SQL[] = [];
    if (f.organism) conds.push(eq(auditReports.organism, f.organism));
    if (f.scope) conds.push(eq(auditReports.scope, f.scope));
    if (f.onlyIrregularities) conds.push(eq(auditReports.irregularitiesFlagged, true));
    if (f.q) {
      const pattern = `%${f.q}%`;
      conds.push(
        or(
          ilike(auditReports.title, pattern),
          ilike(auditReports.summary, pattern),
          ilike(auditReports.auditedEntityName, pattern),
        )!,
      );
    }

    const rows = await db
      .select()
      .from(auditReports)
      .where(conds.length > 0 ? and(...conds) : undefined)
      .orderBy(desc(auditReports.publishedAt), desc(auditReports.id))
      .limit(f.limit)
      .offset(f.offset);

    return c.json({ data: rows });
  });

  app.get('/api/governance/conflicts', async (c) => {
    const f = parseGovernanceFilters({
      decisionType: c.req.query('decisionType'),
      onlyRevolvingDoor: c.req.query('onlyRevolvingDoor'),
      q: c.req.query('q'),
      limit: c.req.query('limit'),
      offset: c.req.query('offset'),
    });

    const conds: SQL[] = [];
    if (f.decisionType) conds.push(eq(conflictResolutions.decisionType, f.decisionType));
    if (f.onlyRevolvingDoor) conds.push(eq(conflictResolutions.isRevolvingDoor, true));
    if (f.q) {
      const pattern = `%${f.q}%`;
      conds.push(
        or(
          ilike(conflictResolutions.officialName, pattern),
          ilike(conflictResolutions.previousRole, pattern),
          ilike(conflictResolutions.targetEntityName, pattern),
        )!,
      );
    }

    const rows = await db
      .select()
      .from(conflictResolutions)
      .where(conds.length > 0 ? and(...conds) : undefined)
      .orderBy(desc(conflictResolutions.resolutionDate), desc(conflictResolutions.id))
      .limit(f.limit)
      .offset(f.offset);

    return c.json({ data: rows });
  });

  app.get('/api/governance/cnmv', async (c) => {
    const f = parseGovernanceFilters({
      filingKind: c.req.query('filingKind'),
      ticker: c.req.query('ticker'),
      q: c.req.query('q'),
      limit: c.req.query('limit'),
      offset: c.req.query('offset'),
    });

    const conds: SQL[] = [];
    if (f.filingKind) conds.push(eq(cnmvFilings.filingKind, f.filingKind));
    if (f.ticker) conds.push(eq(cnmvFilings.bmeTicker, f.ticker));
    if (f.q) {
      const pattern = `%${f.q}%`;
      conds.push(
        or(
          ilike(cnmvFilings.issuerName, pattern),
          ilike(cnmvFilings.title, pattern),
          ilike(cnmvFilings.bmeTicker, pattern),
        )!,
      );
    }

    const rows = await db
      .select()
      .from(cnmvFilings)
      .where(conds.length > 0 ? and(...conds) : undefined)
      .orderBy(desc(cnmvFilings.publishedAt), desc(cnmvFilings.id))
      .limit(f.limit)
      .offset(f.offset);

    return c.json({ data: rows });
  });

  // --- Fase 5: Eje Estado ↔ CCAA (Tribunal Constitucional) y barómetros CIS ---

  app.get('/api/territorial/overview', async (c) => {
    const [tcRows, cisDefs] = await Promise.all([
      db
        .select({
          autonomousCommunity: constitutionalCases.autonomousCommunity,
          suspensionApplied: constitutionalCases.suspensionApplied,
          caseKind: constitutionalCases.caseKind,
          status: constitutionalCases.status,
        })
        .from(constitutionalCases),
      db
        .select({
          id: indicatorDefinitions.id,
          slug: indicatorDefinitions.slug,
          name: indicatorDefinitions.name,
          shortName: indicatorDefinitions.shortName,
          unit: indicatorDefinitions.unit,
          frequency: indicatorDefinitions.frequency,
          methodologyNote: indicatorDefinitions.methodologyNote,
        })
        .from(indicatorDefinitions)
        .where(eq(indicatorDefinitions.category, 'opinion_cis'))
        .orderBy(asc(indicatorDefinitions.displayOrder)),
    ]);

    const byCcaa = summarizeCasesByCcaa(tcRows);

    return c.json({
      totals: {
        cases: tcRows.length,
        suspendedCases: tcRows.filter((r) => r.suspensionApplied).length,
        ccaaCount: byCcaa.filter((r) => !r.ccaa.startsWith('Ámbito estatal')).length,
        cisIndicators: cisDefs.length,
      },
      byCcaa,
      cisIndicators: cisDefs,
    });
  });

  app.get('/api/territorial/cases', async (c) => {
    const f = parseTerritorialFilters({
      ccaa: c.req.query('ccaa'),
      caseKind: c.req.query('caseKind'),
      status: c.req.query('status'),
      onlySuspended: c.req.query('onlySuspended'),
      q: c.req.query('q'),
      limit: c.req.query('limit'),
      offset: c.req.query('offset'),
    });

    const conds: SQL[] = [];
    if (f.ccaa) conds.push(eq(constitutionalCases.autonomousCommunity, f.ccaa));
    if (f.caseKind) conds.push(eq(constitutionalCases.caseKind, f.caseKind));
    if (f.status) conds.push(eq(constitutionalCases.status, f.status));
    if (f.onlySuspended) conds.push(eq(constitutionalCases.suspensionApplied, true));
    if (f.q) {
      const pattern = `%${f.q}%`;
      conds.push(
        or(
          ilike(constitutionalCases.title, pattern),
          ilike(constitutionalCases.appellant, pattern),
          ilike(constitutionalCases.autonomousCommunity, pattern),
          ilike(constitutionalCases.caseNumber, pattern),
        )!,
      );
    }

    const rows = await db
      .select()
      .from(constitutionalCases)
      .where(conds.length > 0 ? and(...conds) : undefined)
      .orderBy(desc(constitutionalCases.filedAt), desc(constitutionalCases.id))
      .limit(f.limit)
      .offset(f.offset);

    return c.json({ data: rows });
  });

  return app;
}
