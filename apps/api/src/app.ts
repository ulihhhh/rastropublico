import {
  aiReviewQueue,
  db,
  ingestionRuns,
  manifestoCommitments,
  manifestoDocuments,
  parties,
  sources,
} from '@rastropublico/db';
import { desc, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { cors } from 'hono/cors';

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
          .limit(20),
      ]);

    const [{ total: commitmentCount }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(manifestoCommitments);

    return c.json({
      stats: {
        partiesCount: partyRows.length,
        manifestosTotal: manifestoRows.length,
        manifestosArchived: manifestoRows.filter(
          (m) => m.status === 'archived' || m.status === 'extracted',
        ).length,
        commitmentsCount: commitmentCount ?? 0,
        sourcesCount: sourceRows.length,
        pendingReviewsCount: pendingReviews.length,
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
        status: manifestoDocuments.status,
        downloadedAt: manifestoDocuments.downloadedAt,
        notes: manifestoDocuments.notes,
      })
      .from(manifestoDocuments)
      .innerJoin(parties, eq(manifestoDocuments.partyId, parties.id))
      .orderBy(desc(parties.seatsCongress29n));
    return c.json({ data: rows });
  });

  app.get('/api/sources', async (c) => {
    const rows = await db.select().from(sources).orderBy(sources.name);
    return c.json({ data: rows });
  });

  app.get('/api/admin/review-queue', async (c) => {
    const status = c.req.query('status') ?? 'pending';
    const rows = await db
      .select()
      .from(aiReviewQueue)
      .where(eq(aiReviewQueue.status, status))
      .orderBy(desc(aiReviewQueue.createdAt))
      .limit(50);
    return c.json({ data: rows });
  });

  return app;
}
