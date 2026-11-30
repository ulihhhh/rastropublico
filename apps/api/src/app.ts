import crypto from 'node:crypto';
import {
  aiReviewQueue,
  db,
  ingestionRuns,
  manifestoCommitments,
  manifestoDocuments,
  parties,
  sources,
} from '@rastropublico/db';
import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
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
}

export interface ReviewDecisionInput {
  action: ReviewDecisionAction;
  reviewerNotes?: string;
  editedPayload?: EditedCommitmentPayload;
}

const VALID_ACTIONS = new Set<ReviewDecisionAction>(['approve', 'edit', 'reject']);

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
  }

  if (action === 'edit' && (!editedPayload || Object.keys(editedPayload).length === 0)) {
    return { ok: false, error: 'action "edit" requiere al menos un campo en editedPayload' };
  }

  return { ok: true, value: { action, reviewerNotes, editedPayload } };
}

function isAuthorizedAdmin(c: Context): boolean {
  return verifyAdminToken(
    process.env.ADMIN_API_TOKEN,
    c.req.header('authorization'),
    c.req.header('x-admin-token'),
  );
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
    const [partyRows, manifestoRows, sourceRows, recentRuns, pendingReviews] =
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
          .limit(50),
      ]);

    const [commitmentStats] = await db
      .select({
        total: sql<number>`count(*)::int`,
        published: sql<number>`count(*) FILTER (WHERE ${manifestoCommitments.reviewStatus} = 'published')::int`,
      })
      .from(manifestoCommitments);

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
        sourcesCount: sourceRows.length,
        pendingReviewsCount: pendingReviewsTotal ?? pendingReviews.length,
        adminAuthRequired: Boolean(process.env.ADMIN_API_TOKEN?.trim()),
      },
      parties: partyRows,
      manifestos: manifestoRows,
      sources: sourceRows,
      recentRuns,
      pendingReviews,
    });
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
    const reviewStatus = c.req.query('reviewStatus')?.trim() ?? 'all';
    const q = c.req.query('q')?.trim();
    const rawLimit = Number(c.req.query('limit') ?? 100);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.trunc(rawLimit)), 500) : 100;

    const conditions: SQL[] = [];
    if (partySlug && partySlug !== 'all') {
      conditions.push(eq(parties.slug, partySlug));
    }
    if (policyArea && policyArea !== 'all') {
      conditions.push(eq(manifestoCommitments.policyArea, policyArea));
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

    const rows = await db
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
        createdAt: manifestoCommitments.createdAt,
        updatedAt: manifestoCommitments.updatedAt,
      })
      .from(manifestoCommitments)
      .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
      .innerJoin(manifestoDocuments, eq(manifestoCommitments.manifestoId, manifestoDocuments.id))
      .where(whereClause)
      .orderBy(desc(manifestoCommitments.updatedAt), desc(manifestoCommitments.id))
      .limit(limit);

    return c.json({ data: rows, count: rows.length });
  });

  app.get('/api/sources', async (c) => {
    const rows = await db.select().from(sources).orderBy(sources.name);
    return c.json({ data: rows });
  });

  app.get('/api/admin/review-queue', async (c) => {
    const status = c.req.query('status')?.trim() ?? 'pending';
    const taskType = c.req.query('taskType')?.trim();
    const rawLimit = Number(c.req.query('limit') ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.trunc(rawLimit)), 100) : 50;

    const conditions: SQL[] = [];
    if (status && status !== 'all') {
      conditions.push(eq(aiReviewQueue.status, status));
    }
    if (taskType && taskType !== 'all') {
      conditions.push(eq(aiReviewQueue.taskType, taskType));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const rows = await db
      .select()
      .from(aiReviewQueue)
      .where(whereClause)
      .orderBy(desc(aiReviewQueue.createdAt))
      .limit(limit);
    return c.json({ data: rows });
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

      const mergedPayload = editedPayload
        ? { ...existing.proposedPayload, ...editedPayload }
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

      if (existing.targetTable === 'manifesto_commitments' && existing.targetId) {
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
        }
        await tx
          .update(manifestoCommitments)
          .set(commitmentPatch)
          .where(eq(manifestoCommitments.id, existing.targetId));
      }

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
