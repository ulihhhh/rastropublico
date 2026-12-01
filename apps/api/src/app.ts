import crypto from 'node:crypto';
import {
  aiReviewQueue,
  commitmentLegalMatches,
  db,
  defaultScoreForImportance,
  governmentTerms,
  ingestionRuns,
  legalActs,
  manifestoCommitments,
  manifestoDocuments,
  parties,
  resolveGovernmentTermForDate,
  scoreCommitmentRelevance,
  sources,
  type ImportanceLevel,
} from '@rastropublico/db';
import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';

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
  relationType?: 'enacts' | 'advances' | 'partial' | 'contradicts' | 'related';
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
      if (!VALID_RELATION_TYPES.has(rel)) {
        return {
          ok: false,
          error: 'relationType debe ser enacts, advances, partial, contradicts o related',
        };
      }
      editedPayload.relationType = rel as EditedCommitmentPayload['relationType'];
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
          const finalRelation = editedPayload?.relationType ?? matchRow.relationType;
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

  return app;
}
