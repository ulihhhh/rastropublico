import {
  db,
  ingestionRuns,
  parties,
  publicStatements,
  sources,
  type CaseEventAdditionalSource,
} from '@rastropublico/db';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { classifyBoePolicyArea } from './ingest-boe.js';
import {
  DISCOVERY_PAGES,
  STATIC_FEEDS,
  googleNewsFeeds,
  loadDiscoveredFeeds,
  saveDiscoveredFeeds,
  type DiscoveredFeed,
  type PressFeedDef,
} from './press-feeds.js';
import {
  buildSourceHostIndex,
  classifyStatementCandidate,
  discoverFeedsInHtml,
  isGoogleNewsLink,
  isSameEventCluster,
  mergeAdditionalSources,
  parseFeed,
  resolveSourceByUrl,
  sourceTrustRank,
  stripHeadlinePublisher,
  tierForSourceType,
  type FeedItem,
  type SourceLite,
} from './statements-core.js';

const USER_AGENT = 'RastroPublico/0.1 (radar de comparecencias; solo metadatos y enlace)';

export interface RadarPressOptions {
  days?: number;
  feedIds?: string[];
  discover?: boolean;
  dryRun?: boolean;
  includeAll?: boolean;
  skipGoogleNews?: boolean;
  limitPerFeed?: number;
}

interface FeedReport {
  id: string;
  fetched: number;
  inWindow: number;
  candidates: number;
  inserted: number;
  merged: number;
  duplicates: number;
  error?: string;
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: {
      Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8, */*;q=0.5',
      'User-Agent': USER_AGENT,
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

export async function runDiscoverFeeds(): Promise<DiscoveredFeed[]> {
  const found: DiscoveredFeed[] = [];
  for (const page of DISCOVERY_PAGES) {
    try {
      const html = await fetchText(page.url);
      const feeds = discoverFeedsInHtml(html, page.url);
      for (const f of feeds) {
        found.push({
          id: `${page.sourceSlug}-${f.kind}-${found.length + 1}`,
          label: f.label ?? `${page.sourceSlug} (${f.kind})`,
          kind: f.kind,
          url: f.url,
          sourceSlug: page.sourceSlug,
          partySlug: page.partySlug,
          discoveredAt: new Date().toISOString(),
          discoveredFrom: page.url,
        });
      }
      console.log(`  [discover] ${page.sourceSlug}: ${feeds.length} feed(s) en ${page.url}`);
    } catch (err) {
      console.warn(`  [discover] ${page.sourceSlug}: sin acceso a ${page.url} (${(err as Error).message})`);
    }
  }
  await saveDiscoveredFeeds(found);
  console.log(`Feeds descubiertos guardados: ${found.length}`);
  return found;
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

export async function runRadarPress(options: RadarPressOptions = {}): Promise<FeedReport[]> {
  const days = options.days ?? 7;
  const windowStart = new Date(Date.now() - days * 24 * 3600 * 1000);

  const [run] = await db
    .insert(ingestionRuns)
    .values({ jobName: 'radar-press', sourceSlug: `days=${days}`, status: 'running' })
    .returning({ id: ingestionRuns.id });

  const reports: FeedReport[] = [];
  let created = 0;
  let updated = 0;
  let processed = 0;

  try {
    if (options.discover) {
      console.log('Descubriendo feeds RSS/YouTube en páginas oficiales...');
      await runDiscoverFeeds();
    }

    const discovered = await loadDiscoveredFeeds();
    let feeds: PressFeedDef[] = [
      ...STATIC_FEEDS,
      ...discovered.map((d) => ({
        id: d.id,
        label: d.label,
        kind: d.kind,
        url: d.url,
        sourceSlug: d.sourceSlug,
        partySlug: d.partySlug,
      })),
      ...(options.skipGoogleNews ? [] : googleNewsFeeds(days)),
    ];
    if (options.feedIds?.length) feeds = feeds.filter((f) => options.feedIds!.includes(f.id));

    const sourceRows: SourceLite[] = await db
      .select({
        id: sources.id,
        slug: sources.slug,
        name: sources.name,
        sourceType: sources.sourceType,
        baseUrl: sources.baseUrl,
      })
      .from(sources);
    const sourceBySlug = new Map(sourceRows.map((s) => [s.slug, s]));
    const hostIndex = buildSourceHostIndex(sourceRows);
    const partyRows = await db.select({ id: parties.id, slug: parties.slug }).from(parties);
    const partyIdBySlug = new Map(partyRows.map((p) => [p.slug, p.id]));

    const poolStart = new Date(windowStart.getTime() - 2 * 24 * 3600 * 1000);
    const existingPool = await db
      .select({
        id: publicStatements.id,
        speaker: publicStatements.speaker,
        speakerRole: publicStatements.speakerRole,
        partyId: publicStatements.partyId,
        policyArea: publicStatements.policyArea,
        eventDate: publicStatements.eventDate,
        title: publicStatements.title,
        canonicalUrl: publicStatements.canonicalUrl,
        urlStatus: publicStatements.urlStatus,
        verificationTier: publicStatements.verificationTier,
        sourceId: publicStatements.sourceId,
        sourceName: publicStatements.sourceName,
        additionalSources: publicStatements.additionalSources,
        intakeOrigin: publicStatements.intakeOrigin,
      })
      .from(publicStatements)
      .where(
        and(
          gte(publicStatements.eventDate, poolStart),
          sql`${publicStatements.reviewStatus} <> 'rejected'`,
        ),
      );

    console.log(`Radar de comparecencias: ${feeds.length} feed(s), ventana ${days} día(s)${options.dryRun ? ' [dry-run]' : ''}`);

    const seenInRun = new Set<string>();

    for (const feed of feeds) {
      const report: FeedReport = {
        id: feed.id,
        fetched: 0,
        inWindow: 0,
        candidates: 0,
        inserted: 0,
        merged: 0,
        duplicates: 0,
      };
      reports.push(report);

      let items: FeedItem[];
      try {
        items = parseFeed(await fetchText(feed.url));
      } catch (err) {
        report.error = (err as Error).message;
        console.warn(`  [${feed.id}] ERROR: ${report.error}`);
        continue;
      }
      report.fetched = items.length;

      const fresh = items
        .filter((it) => !it.publishedAt || it.publishedAt >= windowStart)
        .slice(0, options.limitPerFeed ?? 60);
      report.inWindow = fresh.length;
      processed += fresh.length;

      const candidates = fresh
        .map((it) => ({ it, cls: classifyStatementCandidate({ title: it.title, summary: it.summary }) }))
        .filter(({ cls }) => options.includeAll || cls.isCandidate);
      report.candidates = candidates.length;

      const existing = candidates.length
        ? new Set(
            (
              await db
                .select({ url: publicStatements.canonicalUrl })
                .from(publicStatements)
                .where(inArray(publicStatements.canonicalUrl, candidates.map(({ it }) => it.link)))
            ).map((r) => r.url),
          )
        : new Set<string | null>();

      for (const { it, cls } of candidates) {
        const titleKey = it.title.toLowerCase().replace(/\s+-\s+[^-]+$/, '');
        if (existing.has(it.link) || seenInRun.has(it.link) || seenInRun.has(titleKey)) {
          report.duplicates += 1;
          continue;
        }
        seenInRun.add(it.link);
        seenInRun.add(titleKey);

        const feedSource = feed.sourceSlug ? sourceBySlug.get(feed.sourceSlug) : undefined;
        const resolved =
          feedSource ??
          (it.publisherUrl ? resolveSourceByUrl(hostIndex, it.publisherUrl) : null) ??
          (!isGoogleNewsLink(it.link) ? resolveSourceByUrl(hostIndex, it.link) : null);

        const partySlug = cls.partySlug ?? feed.partySlug ?? null;
        const partyId = partySlug ? (partyIdBySlug.get(partySlug) ?? null) : null;
        const text = `${it.title} ${it.summary}`;
        const policyArea = classifyBoePolicyArea(null, null, text);
        const eventDate = it.publishedAt ?? new Date();
        const speaker = cls.speaker ?? it.author ?? 'Por identificar';
        const verificationTier = tierForSourceType(resolved?.sourceType);
        const urlStatus = isGoogleNewsLink(it.link) ? 'redirect' : 'verified';
        const sourceName = resolved?.name ?? it.publisherName ?? 'Fuente externa';

        const clusterMatch = existingPool.find((ex) =>
          isSameEventCluster(ex, {
            speaker,
            partyId,
            policyArea,
            eventDate,
            title: it.title,
            intakeOrigin: 'rss_radar',
          }),
        );

        if (clusterMatch) {
          const newRank = sourceTrustRank(verificationTier, urlStatus);
          const oldRank = sourceTrustRank(clusterMatch.verificationTier, clusterMatch.urlStatus);
          const incomingSource: CaseEventAdditionalSource = {
            name: sourceName,
            sourceSlug: resolved?.slug ?? null,
            url: it.link,
            publishedAt: eventDate.toISOString().slice(0, 10),
            angle: truncate(stripHeadlinePublisher(it.title), 160),
          };

          if (newRank > oldRank) {
            // La nueva fuente tiene más confianza: pasa a ser la principal y la anterior pasa a additional_sources
            const demoted: CaseEventAdditionalSource[] = clusterMatch.canonicalUrl
              ? [
                  {
                    name: clusterMatch.sourceName ?? 'Fuente previa',
                    url: clusterMatch.canonicalUrl,
                    publishedAt: clusterMatch.eventDate.toISOString().slice(0, 10),
                    angle: truncate(stripHeadlinePublisher(clusterMatch.title), 160),
                  },
                ]
              : [];
            const nextAdditional = mergeAdditionalSources(
              clusterMatch.additionalSources ?? [],
              demoted,
              it.link,
            );
            const nextSpeaker =
              clusterMatch.speaker === 'Por identificar' && speaker !== 'Por identificar'
                ? speaker
                : clusterMatch.speaker;
            const nextPartyId = clusterMatch.partyId ?? partyId;
            if (!options.dryRun) {
              await db
                .update(publicStatements)
                .set({
                  canonicalUrl: it.link,
                  urlStatus,
                  verificationTier,
                  sourceId: resolved?.id ?? null,
                  sourceName,
                  speaker: nextSpeaker,
                  partyId: nextPartyId,
                  additionalSources: nextAdditional,
                  updatedAt: new Date(),
                })
                .where(eq(publicStatements.id, clusterMatch.id));
            }
            clusterMatch.canonicalUrl = it.link;
            clusterMatch.urlStatus = urlStatus;
            clusterMatch.verificationTier = verificationTier;
            clusterMatch.sourceId = resolved?.id ?? null;
            clusterMatch.sourceName = sourceName;
            clusterMatch.speaker = nextSpeaker;
            clusterMatch.partyId = nextPartyId;
            clusterMatch.additionalSources = nextAdditional;
          } else {
            const nextAdditional = mergeAdditionalSources(
              clusterMatch.additionalSources ?? [],
              [incomingSource],
              clusterMatch.canonicalUrl,
            );
            if (nextAdditional.length !== (clusterMatch.additionalSources?.length ?? 0)) {
              if (!options.dryRun) {
                await db
                  .update(publicStatements)
                  .set({ additionalSources: nextAdditional, updatedAt: new Date() })
                  .where(eq(publicStatements.id, clusterMatch.id));
              }
              clusterMatch.additionalSources = nextAdditional;
            }
          }
          report.merged += 1;
          updated += 1;
          continue;
        }

        if (!options.dryRun) {
          const [inserted] = await db
            .insert(publicStatements)
            .values({
              speaker,
              speakerRole: cls.speakerRole,
              partyId,
              statementKind: cls.statementKind,
              verificationTier,
              eventDate,
              title: truncate(it.title, 360),
              summary: truncate(it.summary || it.title, 800),
              quoteVerificationStatus: 'no_quote',
              policyArea,
              canonicalUrl: it.link,
              urlStatus,
              sourceId: resolved?.id ?? null,
              sourceName: resolved?.name ?? it.publisherName ?? null,
              reviewStatus: 'draft_ai',
              intakeOrigin: 'rss_radar',
            })
            .returning({ id: publicStatements.id });
          existingPool.push({
            id: inserted.id,
            speaker,
            speakerRole: cls.speakerRole,
            partyId,
            policyArea,
            eventDate,
            title: truncate(it.title, 360),
            canonicalUrl: it.link,
            urlStatus,
            verificationTier,
            sourceId: resolved?.id ?? null,
            sourceName: resolved?.name ?? it.publisherName ?? null,
            additionalSources: [],
            intakeOrigin: 'rss_radar',
          });
        }
        report.inserted += 1;
        created += 1;
      }

      console.log(
        `  [${feed.id}] ${report.fetched} items · ${report.inWindow} en ventana · ${report.candidates} candidatos · ${report.inserted} nuevos · ${report.merged} agrupados · ${report.duplicates} duplicados`,
      );
    }

    const failed = reports.filter((r) => r.error).length;
    await db
      .update(ingestionRuns)
      .set({
        status: failed === 0 ? 'succeeded' : failed === reports.length ? 'failed' : 'partial',
        itemsProcessed: processed,
        itemsCreated: options.dryRun ? 0 : created,
        itemsUpdated: options.dryRun ? 0 : updated,
        errorMessage: failed ? `${failed}/${reports.length} feeds con error` : null,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));

    console.log(
      `Radar completado: ${created} nuevo(s), ${updated} agrupado(s) en additional_sources${options.dryRun ? ' (dry-run)' : ''}; ${failed} feed(s) con error.`,
    );
    return reports;
  } catch (err) {
    await db
      .update(ingestionRuns)
      .set({ status: 'failed', errorMessage: (err as Error).message, finishedAt: new Date() })
      .where(eq(ingestionRuns.id, run.id));
    throw err;
  }
}
