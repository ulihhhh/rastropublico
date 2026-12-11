import path from 'node:path';
import { config } from 'dotenv';
import { pool } from '@rastropublico/db';
import type { AIProviderKind } from './ai/index.js';
import { runArchiveManifestos } from './jobs/archive-manifestos.js';
import { runBenchmarkBoe } from './jobs/benchmark-boe.js';
import { runBenchmarkEmbeddings } from './jobs/benchmark-embeddings.js';
import { runEmbedRecords } from './jobs/embed-records.js';
import { runExtractManifesto, type ExtractManifestoOptions } from './jobs/extract-manifesto.js';
import { runImportCommitments } from './jobs/import-commitments.js';
import { runImportGovernance, runIngestGovernance } from './jobs/ingest-governance.js';
import { runImportTerritorial, runIngestTcFromBoe } from './jobs/ingest-territorial.js';
import { runImportIndicators, runIngestIndicators } from './jobs/ingest-indicators.js';
import {
  runImportParliament,
  runIngestCongress,
  runIngestSenate,
  runMatchParliament,
} from './jobs/ingest-parliament.js';
import {
  runIngestBdns,
  runIngestPlacsp,
  runResolveEntities,
} from './jobs/ingest-procurement.js';
import { runIngestBoe } from './jobs/ingest-boe.js';
import { runImportCase, runIntakeNews, runVerifyBoeAnchors } from './jobs/intake-news.js';
import { runAnalyzeStatement } from './jobs/analyze-statement.js';
import { runDedupStatements } from './jobs/dedup-statements.js';
import { runImportStatements } from './jobs/import-statements.js';
import { runDiscoverFeeds, runRadarPress } from './jobs/radar-press.js';
import { runMatchBoe, type MatchBoeMode } from './jobs/match-boe.js';
import { runScoreCommitments } from './jobs/score-commitments.js';
import { runImportBoeAnalysis, runVerifyBoeQuotes } from './jobs/verify-boe-quotes.js';
import { runVerifyQuotes } from './jobs/verify-quotes.js';

config({ path: path.resolve(import.meta.dirname, '../../../.env') });

const job = process.argv[2];
const args = process.argv.slice(3);

function parseExtractArgs(rawArgs: string[]): ExtractManifestoOptions {
  const opts: ExtractManifestoOptions = {};
  for (const arg of rawArgs) {
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--skip-embeddings') opts.skipEmbeddings = true;
    else if (arg.startsWith('--party=')) opts.partySlug = arg.slice('--party='.length).trim();
    else if (arg.startsWith('--from-page=')) opts.fromPage = Number(arg.slice('--from-page='.length));
    else if (arg.startsWith('--limit-pages=')) {
      opts.limitPages = Number(arg.slice('--limit-pages='.length));
    } else if (arg.startsWith('--pages-per-chunk=')) {
      opts.pagesPerChunk = Number(arg.slice('--pages-per-chunk='.length));
    } else if (arg.startsWith('--model=')) opts.model = arg.slice('--model='.length).trim();
    else if (arg.startsWith('--embedding-model=')) {
      opts.embeddingModel = arg.slice('--embedding-model='.length).trim();
    } else if (arg.startsWith('--provider=')) {
      opts.provider = arg.slice('--provider='.length).trim() as AIProviderKind;
    }
  }
  return opts;
}

async function main() {
  switch (job) {
    case 'archive-manifestos':
      await runArchiveManifestos();
      break;
    case 'extract-manifesto':
      await runExtractManifesto(parseExtractArgs(args));
      break;
    case 'import-commitments': {
      const fileArg = args.find((a) => a.startsWith('--file='))?.slice('--file='.length).trim();
      if (!fileArg) {
        throw new Error('Uso: npm run worker -- import-commitments --file=<ruta.json> [--replace-drafts]');
      }
      await runImportCommitments({
        filePath: fileArg,
        replaceDrafts: args.includes('--replace-drafts'),
      });
      break;
    }
    case 'score-commitments':
      await runScoreCommitments({ forceManual: args.includes('--force-manual') });
      break;
    case 'verify-quotes': {
      const partySlug = args.find((a) => a.startsWith('--party='))?.slice('--party='.length).trim();
      await runVerifyQuotes({
        partySlug,
        fixPages: args.includes('--fix-pages'),
      });
      break;
    }
    case 'ingest-boe': {
      const date = args.find((a) => a.startsWith('--date='))?.slice('--date='.length).trim();
      const from = args.find((a) => a.startsWith('--from='))?.slice('--from='.length).trim();
      const to = args.find((a) => a.startsWith('--to='))?.slice('--to='.length).trim();
      const daysRaw = args.find((a) => a.startsWith('--days='))?.slice('--days='.length).trim();
      const sectionsRaw = args
        .find((a) => a.startsWith('--sections='))
        ?.slice('--sections='.length)
        .trim();
      await runIngestBoe({
        date,
        from,
        to,
        days: daysRaw ? Number(daysRaw) : undefined,
        sections: sectionsRaw ? sectionsRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
      });
      break;
    }
    case 'match-boe': {
      const boeId = args.find((a) => a.startsWith('--boe-id='))?.slice('--boe-id='.length).trim();
      const from = args.find((a) => a.startsWith('--from='))?.slice('--from='.length).trim();
      const to = args.find((a) => a.startsWith('--to='))?.slice('--to='.length).trim();
      const termSlug = args.find((a) => a.startsWith('--term='))?.slice('--term='.length).trim();
      const daysRaw = args.find((a) => a.startsWith('--days='))?.slice('--days='.length).trim();
      const minScoreRaw = args
        .find((a) => a.startsWith('--min-score='))
        ?.slice('--min-score='.length)
        .trim();
      const maxPerActRaw = args
        .find((a) => a.startsWith('--max-per-act='))
        ?.slice('--max-per-act='.length)
        .trim();
      const modeRaw = args.find((a) => a.startsWith('--mode='))?.slice('--mode='.length).trim() as
        | MatchBoeMode
        | undefined;
      await runMatchBoe({
        boeId,
        from,
        to,
        termSlug,
        days: daysRaw ? Number(daysRaw) : undefined,
        minScore: minScoreRaw ? Number(minScoreRaw) : undefined,
        maxPerAct: maxPerActRaw ? Number(maxPerActRaw) : undefined,
        mode: modeRaw,
        dryRun: args.includes('--dry-run'),
        includeOpposition: args.includes('--include-opposition'),
        includeParliamentaryOpposition: args.includes('--include-parliamentary-opposition'),
      });
      break;
    }
    case 'verify-boe-quotes': {
      const boeId = args.find((a) => a.startsWith('--boe-id='))?.slice('--boe-id='.length).trim();
      const statusesRaw = args
        .find((a) => a.startsWith('--status='))
        ?.slice('--status='.length)
        .trim();
      const provider = args
        .find((a) => a.startsWith('--provider='))
        ?.slice('--provider='.length)
        .trim() as AIProviderKind | undefined;
      const model = args.find((a) => a.startsWith('--model='))?.slice('--model='.length).trim();
      const baseUrl = args
        .find((a) => a.startsWith('--base-url='))
        ?.slice('--base-url='.length)
        .trim();
      const temperatureRaw = args
        .find((a) => a.startsWith('--temperature='))
        ?.slice('--temperature='.length)
        .trim();
      const presencePenaltyRaw = args
        .find((a) => a.startsWith('--presence-penalty='))
        ?.slice('--presence-penalty='.length)
        .trim();
      const exportAmbiguousPath = args
        .find((a) => a.startsWith('--export-ambiguous='))
        ?.slice('--export-ambiguous='.length)
        .trim();
      const exportAllPath = args
        .find((a) => a.startsWith('--export-all='))
        ?.slice('--export-all='.length)
        .trim();
      const think = args.includes('--think')
        ? true
        : args.includes('--no-think')
          ? false
          : undefined;

      await runVerifyBoeQuotes({
        boeId,
        statuses: statusesRaw
          ? statusesRaw
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
        allStatuses: args.includes('--all'),
        force: args.includes('--force'),
        refreshXml: args.includes('--refresh-xml'),
        useLlm: args.includes('--use-llm'),
        provider,
        model,
        baseUrl,
        think,
        temperature: temperatureRaw ? Number(temperatureRaw) : undefined,
        presencePenalty: presencePenaltyRaw ? Number(presencePenaltyRaw) : undefined,
        exportAmbiguousPath,
        exportAllPath,
      });
      break;
    }
    case 'import-boe-analysis': {
      const fileArg = args.find((a) => a.startsWith('--file='))?.slice('--file='.length).trim();
      if (!fileArg) {
        throw new Error(
          'Uso: npm run worker -- import-boe-analysis --file=<ruta.json> [--apply-rationale]',
        );
      }
      await runImportBoeAnalysis({
        filePath: fileArg,
        applyRationale: args.includes('--apply-rationale'),
      });
      break;
    }
    case 'benchmark-boe': {
      const baselinePath = args
        .find((a) => a.startsWith('--baseline='))
        ?.slice('--baseline='.length)
        .trim();
      const outPath = args.find((a) => a.startsWith('--out='))?.slice('--out='.length).trim();
      const provider = args
        .find((a) => a.startsWith('--provider='))
        ?.slice('--provider='.length)
        .trim() as AIProviderKind | undefined;
      const model = args.find((a) => a.startsWith('--model='))?.slice('--model='.length).trim();
      const baseUrl = args
        .find((a) => a.startsWith('--base-url='))
        ?.slice('--base-url='.length)
        .trim();
      const temperatureRaw = args
        .find((a) => a.startsWith('--temperature='))
        ?.slice('--temperature='.length)
        .trim();
      const presencePenaltyRaw = args
        .find((a) => a.startsWith('--presence-penalty='))
        ?.slice('--presence-penalty='.length)
        .trim();
      const limitRaw = args.find((a) => a.startsWith('--limit='))?.slice('--limit='.length).trim();
      const think = args.includes('--think')
        ? true
        : args.includes('--no-think')
          ? false
          : undefined;

      await runBenchmarkBoe({
        baselinePath,
        outPath,
        deterministicOnly: args.includes('--deterministic-only'),
        provider,
        model,
        baseUrl,
        think,
        temperature: temperatureRaw ? Number(temperatureRaw) : undefined,
        presencePenalty: presencePenaltyRaw ? Number(presencePenaltyRaw) : undefined,
        limit: limitRaw ? Number(limitRaw) : undefined,
        unloadAfter: args.includes('--unload'),
      });
      break;
    }
    case 'embed-records': {
      const target = args.find((a) => a.startsWith('--target='))?.slice('--target='.length).trim() as
        | 'all'
        | 'commitments'
        | 'boe'
        | undefined;
      const partySlug = args.find((a) => a.startsWith('--party='))?.slice('--party='.length).trim();
      const batchRaw = args
        .find((a) => a.startsWith('--batch-size='))
        ?.slice('--batch-size='.length)
        .trim();
      const provider = args
        .find((a) => a.startsWith('--provider='))
        ?.slice('--provider='.length)
        .trim() as AIProviderKind | undefined;
      const embeddingModel =
        args.find((a) => a.startsWith('--embedding-model='))?.slice('--embedding-model='.length).trim() ??
        args.find((a) => a.startsWith('--model='))?.slice('--model='.length).trim();
      const baseUrl = args
        .find((a) => a.startsWith('--base-url='))
        ?.slice('--base-url='.length)
        .trim();
      const dimsRaw = args
        .find((a) => a.startsWith('--dimensions='))
        ?.slice('--dimensions='.length)
        .trim();

      await runEmbedRecords({
        target,
        allBoe: args.includes('--all-boe'),
        partySlug,
        batchSize: batchRaw ? Number(batchRaw) : undefined,
        force: args.includes('--force'),
        provider,
        embeddingModel,
        baseUrl,
        dimensions: dimsRaw ? Number(dimsRaw) : undefined,
        unloadAfter: args.includes('--unload'),
      });
      break;
    }
    case 'benchmark-embeddings': {
      const baselinePath = args
        .find((a) => a.startsWith('--baseline='))
        ?.slice('--baseline='.length)
        .trim();
      const outPath = args.find((a) => a.startsWith('--out='))?.slice('--out='.length).trim();
      const provider = args
        .find((a) => a.startsWith('--provider='))
        ?.slice('--provider='.length)
        .trim() as AIProviderKind | undefined;
      const embeddingModel =
        args.find((a) => a.startsWith('--embedding-model='))?.slice('--embedding-model='.length).trim() ??
        args.find((a) => a.startsWith('--model='))?.slice('--model='.length).trim();
      const baseUrl = args
        .find((a) => a.startsWith('--base-url='))
        ?.slice('--base-url='.length)
        .trim();
      const dimsRaw = args
        .find((a) => a.startsWith('--dimensions='))
        ?.slice('--dimensions='.length)
        .trim();
      const batchRaw = args
        .find((a) => a.startsWith('--batch-size='))
        ?.slice('--batch-size='.length)
        .trim();

      await runBenchmarkEmbeddings({
        baselinePath,
        outPath,
        provider,
        embeddingModel,
        baseUrl,
        dimensions: dimsRaw ? Number(dimsRaw) : undefined,
        batchSize: batchRaw ? Number(batchRaw) : undefined,
        unloadAfter: args.includes('--unload'),
      });
      break;
    }
    case 'intake-news': {
      const url = args.find((a) => a.startsWith('--url='))?.slice('--url='.length).trim();
      if (!url) {
        throw new Error(
          'Uso: npm run worker -- intake-news --url=<url> [--title="..."] [--summary="..."] [--case=<slug>] [--boe=BOE-B-...] [--use-llm]',
        );
      }
      const getArg = (prefix: string) =>
        args.find((a) => a.startsWith(prefix))?.slice(prefix.length).trim();
      const splitCsv = (val: string | undefined) =>
        val
          ? val
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;
      const minSimRaw = getArg('--min-similarity=');
      const maxCommitmentsRaw = getArg('--max-commitments=');
      const think = args.includes('--think')
        ? true
        : args.includes('--no-think')
          ? false
          : undefined;

      await runIntakeNews({
        url,
        title: getArg('--title='),
        summary: getArg('--summary='),
        eventDate: getArg('--date='),
        caseSlug: getArg('--case='),
        caseTitle: getArg('--case-title='),
        caseSummary: getArg('--case-summary='),
        policyArea: getArg('--area='),
        caseStatus: getArg('--case-status=') as
          | 'monitoring'
          | 'active'
          | 'resolved'
          | 'archived'
          | undefined,
        nextMilestoneAt: getArg('--next-milestone-at='),
        nextMilestoneLabel: getArg('--next-milestone-label='),
        entryKind: getArg('--kind=') as 'official_record' | 'press_report' | undefined,
        verificationTier: getArg('--tier=') as
          | 'primary_official'
          | 'corroborated_official'
          | 'press_only'
          | 'classified_no_public_record'
          | undefined,
        sourceSlugOrName: getArg('--source='),
        author: getArg('--author='),
        boeIds: splitCsv(getArg('--boe=')),
        expedientes: splitCsv(getArg('--expediente=')),
        orgSpecs: splitCsv(getArg('--org=')),
        partySlugs: splitCsv(getArg('--party=')),
        useLlm: args.includes('--use-llm'),
        provider: getArg('--provider=') as AIProviderKind | undefined,
        model: getArg('--model='),
        embeddingModel: getArg('--embedding-model='),
        baseUrl: getArg('--base-url='),
        think,
        skipEmbeddings: args.includes('--skip-embeddings'),
        skipFetchMeta: args.includes('--skip-fetch-meta'),
        skipAeboeVerify: args.includes('--skip-aeboe-verify'),
        autoPublish: args.includes('--auto-publish'),
        minSimilarity: minSimRaw ? Number(minSimRaw) : undefined,
        maxSuggestedCommitments: maxCommitmentsRaw ? Number(maxCommitmentsRaw) : undefined,
      });
      break;
    }
    case 'import-case': {
      const fileArg = args.find((a) => a.startsWith('--file='))?.slice('--file='.length).trim();
      if (!fileArg) {
        throw new Error(
          'Uso: npm run worker -- import-case --file=<ruta.json> [--publish] [--skip-embeddings] [--skip-aeboe-verify]',
        );
      }
      const getArg = (prefix: string) =>
        args.find((a) => a.startsWith(prefix))?.slice(prefix.length).trim();
      const minSimRaw = getArg('--min-similarity=');
      await runImportCase({
        filePath: fileArg,
        publish: args.includes('--publish'),
        skipEmbeddings: args.includes('--skip-embeddings'),
        skipAeboeVerify: args.includes('--skip-aeboe-verify'),
        provider: getArg('--provider=') as AIProviderKind | undefined,
        embeddingModel: getArg('--embedding-model='),
        baseUrl: getArg('--base-url='),
        minSimilarity: minSimRaw ? Number(minSimRaw) : undefined,
      });
      break;
    }
    case 'verify-boe-anchors': {
      const caseSlug = args.find((a) => a.startsWith('--case='))?.slice('--case='.length).trim();
      await runVerifyBoeAnchors({
        caseSlug,
        refreshXml: args.includes('--refresh-xml'),
      });
      break;
    }
    case 'radar-press': {
      const getArg = (prefix: string) =>
        args.find((a) => a.startsWith(prefix))?.slice(prefix.length).trim();
      const daysRaw = getArg('--days=');
      const limitRaw = getArg('--limit=');
      const feedsRaw = getArg('--feed=');
      if (args.includes('--discover-only')) {
        await runDiscoverFeeds();
        break;
      }
      await runRadarPress({
        days: daysRaw ? Number(daysRaw) : undefined,
        feedIds: feedsRaw ? feedsRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
        discover: args.includes('--discover'),
        dryRun: args.includes('--dry-run'),
        includeAll: args.includes('--include-all'),
        skipGoogleNews: args.includes('--skip-google-news'),
        limitPerFeed: limitRaw ? Number(limitRaw) : undefined,
      });
      break;
    }
    case 'analyze-statement': {
      const getArg = (prefix: string) =>
        args.find((a) => a.startsWith(prefix))?.slice(prefix.length).trim();
      const idRaw = getArg('--statement=');
      const minSimRaw = getArg('--min-similarity=');
      const maxLinksRaw = getArg('--max-links=');
      const think = args.includes('--think') ? true : args.includes('--no-think') ? false : undefined;
      await runAnalyzeStatement({
        statementId: idRaw ? Number(idRaw) : undefined,
        all: args.includes('--all'),
        contrastOnly: args.includes('--contrast-only'),
        transcriptFile: getArg('--transcript-file='),
        transcriptUrl: getArg('--transcript-url='),
        youtubeUrl: getArg('--youtube='),
        quote: getArg('--quote='),
        useLlm: args.includes('--use-llm'),
        provider: getArg('--provider=') as AIProviderKind | undefined,
        model: getArg('--model='),
        embeddingModel: getArg('--embedding-model='),
        baseUrl: getArg('--base-url='),
        think,
        minSimilarity: minSimRaw ? Number(minSimRaw) : undefined,
        maxLinks: maxLinksRaw ? Number(maxLinksRaw) : undefined,
        dryRun: args.includes('--dry-run'),
      });
      break;
    }
    case 'dedup-statements': {
      await runDedupStatements({ dryRun: args.includes('--dry-run') });
      break;
    }
    case 'ingest-indicators': {
      const getArg = (prefix: string) =>
        args.find((a) => a.startsWith(prefix))?.slice(prefix.length).trim();
      const slugsRaw = getArg('--slug=');
      const sinceRaw = getArg('--since=');
      await runIngestIndicators({
        slugs: slugsRaw ? slugsRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
        sinceYear: sinceRaw ? Number(sinceRaw) : undefined,
        dryRun: args.includes('--dry-run'),
      });
      break;
    }
    case 'import-indicators': {
      const fileArg = args.find((a) => a.startsWith('--file='))?.slice('--file='.length).trim();
      if (!fileArg) {
        throw new Error('Uso: npm run worker -- import-indicators --file=<ruta.json> [--dry-run]');
      }
      await runImportIndicators({
        filePath: fileArg,
        dryRun: args.includes('--dry-run'),
      });
      break;
    }
    case 'import-statements': {
      const getArg = (prefix: string) =>
        args.find((a) => a.startsWith(prefix))?.slice(prefix.length).trim();
      const fileArg = getArg('--file=');
      if (!fileArg) {
        throw new Error('Uso: npm run worker -- import-statements --file=<ruta.json> [--publish] [--skip-embeddings]');
      }
      await runImportStatements({
        filePath: fileArg,
        publish: args.includes('--publish'),
        skipEmbeddings: args.includes('--skip-embeddings'),
        provider: getArg('--provider=') as AIProviderKind | undefined,
        embeddingModel: getArg('--embedding-model='),
        baseUrl: getArg('--base-url='),
      });
      break;
    }
    case 'ingest-congress': {
      const getArg = (prefix: string) => args.find((a) => a.startsWith(prefix))?.slice(prefix.length).trim();
      const limitRaw = getArg('--limit=');
      await runIngestCongress({
        legislature: getArg('--legislature='),
        limit: limitRaw ? Number(limitRaw) : undefined,
        includeVotes: args.includes('--include-votes'),
        initiativesFile: getArg('--file='),
        votesFile: getArg('--votes-file='),
        dryRun: args.includes('--dry-run'),
      });
      break;
    }
    case 'ingest-senate': {
      const getArg = (prefix: string) => args.find((a) => a.startsWith(prefix))?.slice(prefix.length).trim();
      const limitRaw = getArg('--limit=');
      await runIngestSenate({
        legislature: getArg('--legislature='),
        limit: limitRaw ? Number(limitRaw) : undefined,
        includeVotes: args.includes('--include-votes'),
        filePath: getArg('--file='),
        dryRun: args.includes('--dry-run'),
      });
      break;
    }
    case 'import-parliament': {
      const fileArg = args.find((a) => a.startsWith('--file='))?.slice('--file='.length).trim();
      if (!fileArg) {
        throw new Error('Uso: npm run worker -- import-parliament --file=<ruta.json> [--dry-run]');
      }
      await runImportParliament({
        filePath: fileArg,
        dryRun: args.includes('--dry-run'),
      });
      break;
    }
    case 'match-parliament': {
      const getArg = (prefix: string) => args.find((a) => a.startsWith(prefix))?.slice(prefix.length).trim();
      const minScoreRaw = getArg('--min-score=');
      const maxRaw = getArg('--max-per-item=');
      const chamberRaw = getArg('--chamber=');
      await runMatchParliament({
        legislature: getArg('--legislature='),
        chamber: chamberRaw === 'congreso' || chamberRaw === 'senado' ? chamberRaw : undefined,
        minScore: minScoreRaw ? Number(minScoreRaw) : undefined,
        maxPerItem: maxRaw ? Number(maxRaw) : undefined,
        dryRun: args.includes('--dry-run'),
      });
      break;
    }
    case 'ingest-placsp': {
      const getArg = (prefix: string) => args.find((a) => a.startsWith(prefix))?.slice(prefix.length).trim();
      const feedRaw = getArg('--feed=');
      const maxPagesRaw = getArg('--max-pages=');
      const limitRaw = getArg('--limit=');
      await runIngestPlacsp({
        feed:
          feedRaw === 'licitaciones' || feedRaw === 'menores' || feedRaw === 'all'
            ? feedRaw
            : undefined,
        maxPages: maxPagesRaw ? Number(maxPagesRaw) : undefined,
        limit: limitRaw ? Number(limitRaw) : undefined,
        filePath: getArg('--file='),
        dryRun: args.includes('--dry-run'),
      });
      break;
    }
    case 'ingest-bdns': {
      const getArg = (prefix: string) => args.find((a) => a.startsWith(prefix))?.slice(prefix.length).trim();
      const targetRaw = getArg('--target=');
      const pagesRaw = getArg('--pages=');
      const pageSizeRaw = getArg('--page-size=');
      await runIngestBdns({
        target:
          targetRaw === 'calls' || targetRaw === 'grants' || targetRaw === 'all'
            ? targetRaw
            : undefined,
        pages: pagesRaw ? Number(pagesRaw) : undefined,
        pageSize: pageSizeRaw ? Number(pageSizeRaw) : undefined,
        filePath: getArg('--file='),
        dryRun: args.includes('--dry-run'),
      });
      break;
    }
    case 'resolve-entities': {
      const getArg = (prefix: string) => args.find((a) => a.startsWith(prefix))?.slice(prefix.length).trim();
      const minSimRaw = getArg('--min-similarity=');
      await runResolveEntities({
        minSimilarity: minSimRaw ? Number(minSimRaw) : undefined,
        dryRun: args.includes('--dry-run'),
      });
      break;
    }
    case 'ingest-governance': {
      await runIngestGovernance({ dryRun: args.includes('--dry-run') });
      break;
    }
    case 'import-governance': {
      const fileArg = args.find((a) => a.startsWith('--file='))?.slice('--file='.length).trim();
      if (!fileArg) {
        throw new Error('Uso: npm run worker -- import-governance --file=<ruta.json> [--dry-run]');
      }
      await runImportGovernance({
        filePath: fileArg,
        dryRun: args.includes('--dry-run'),
      });
      break;
    }
    case 'ingest-tc': {
      await runIngestTcFromBoe({ dryRun: args.includes('--dry-run') });
      break;
    }
    case 'import-territorial': {
      const fileArg = args.find((a) => a.startsWith('--file='))?.slice('--file='.length).trim();
      if (!fileArg) {
        throw new Error('Uso: npm run worker -- import-territorial --file=<ruta.json> [--dry-run]');
      }
      await runImportTerritorial({
        filePath: fileArg,
        dryRun: args.includes('--dry-run'),
      });
      break;
    }
    default:
      console.log('Uso: npm run worker -- <job> [opciones]');
      console.log('Jobs disponibles (Fase 0, Fase 1, Fase 1.5 y Fase 1.6):');
      console.log(
        '  archive-manifestos   Descarga/indexa PDFs de programas 29-N, cuenta páginas y calcula SHA-256',
      );
      console.log(
        '  extract-manifesto    Extrae compromisos atómicos de PDFs archivados y los envía a ai_review_queue',
      );
      console.log(
        '  import-commitments   Importa un JSON de compromisos validado (--file=... [--replace-drafts])',
      );
      console.log(
        '  score-commitments    Recalcula puntuación y nivel de relevancia heurística ([--force-manual])',
      );
      console.log(
        '  verify-quotes        Verifica citas literales contra los PDFs archivados ([--party=...] [--fix-pages])',
      );
      console.log(
        '  ingest-boe           Ingiere sumarios oficiales del BOE ([--date=YYYY-MM-DD | --days=7 | --from=... --to=...] [--sections=1,3])',
      );
      console.log(
        '  match-boe            Cruza normas relevantes del BOE con compromisos publicados ([--mode=hybrid|lexical|semantic] [--days=14] [--min-score=0.30])',
      );
      console.log(
        '  embed-records        Genera embeddings pgvector 768 dims por lotes ([--target=all|commitments|boe] [--model=embeddinggemma|qwen3-embedding:4b] [--unload])',
      );
      console.log(
        '  benchmark-embeddings Compara modelos de embeddings (separación en baseline-v1 + retrieval PSOE) sin modificar BD',
      );
      console.log(
        '  verify-boe-quotes    Verifica citas literales en el XML oficial del BOE (Nivel 1 determinista + Nivel 2 --use-llm agnóstico)',
      );
      console.log(
        '  import-boe-analysis  Importa análisis BOE (baseline Antigravity o LLM) verificando siempre cada cita contra el XML (--file=...)',
      );
      console.log(
        '  benchmark-boe        Evalúa modelos locales (solo lectura BD) contra docs/boe/baseline-v1.json ([--model=...] [--think|--no-think] [--out=...])',
      );
      console.log(
        '  intake-news          Entrada manual asistida de noticias o hitos oficiales (--url=... [--case=...] [--boe=BOE-B-...] [--use-llm])',
      );
      console.log(
        '  import-case          Importa un dossier de caso en JSON verificando anclas BOE-B-* contra AEBOE (--file=... [--publish])',
      );
      console.log(
        '  verify-boe-anchors   Verifica o refresca anclas BOE-B-*/BOE-A-* de casos existentes contra XML oficial AEBOE ([--case=...])',
      );
      console.log(
        '  radar-press          Radar de comparecencias: RSS Moncloa + feeds descubiertos + Google News ([--days=7] [--discover|--discover-only] [--feed=id,id] [--dry-run] [--include-all])',
      );
      console.log(
        '  analyze-statement    Verifica citas literales contra una transcripción y propone contrastes con compromisos (--statement=<id> [--transcript-file=|--transcript-url=|--youtube=] [--quote=...|--use-llm] | --all/--contrast-only)',
      );
      console.log(
        '  dedup-statements     Corrige atribución de oradores y agrupa duplicados temáticos en additional_sources priorizando fuentes más fiables ([--dry-run])',
      );
      console.log(
        '  ingest-indicators    Ingiere series oficiales gratuitas (INE EPA/IPC, Eurostat PIB/déficit/presión fiscal/prima de riesgo) ([--slug=...] [--since=2018] [--dry-run])',
      );
      console.log(
        '  import-indicators    Importa observaciones verificadas desde JSON (TGSS, MIVAU, audiencias RTVE) (--file=... [--dry-run])',
      );
      console.log(
        '  import-statements    Importa un dossier JSON de declaraciones como draft_ai verificando duplicados (--file=... [--publish] [--skip-embeddings])',
      );
      console.log(
        '  ingest-congress      Ingiere iniciativas y votaciones nominales desde Datos Abiertos del Congreso ([--legislature=XV] [--limit=50] [--include-votes] [--file=...] [--votes-file=...] [--dry-run])',
      );
      console.log(
        '  ingest-senate        Ingiere iniciativas, enmiendas, vetos y votaciones desde Datos Abiertos del Senado ([--legislature=XV] [--limit=30] [--include-votes] [--file=...] [--dry-run])',
      );
      console.log(
        '  import-parliament    Importa un dossier JSON verificado de iniciativas y votaciones nominales (--file=... [--dry-run])',
      );
      console.log(
        '  match-parliament     Cruza iniciativas y votaciones parlamentarias con compromisos 29-N y envía candidatos a ai_review_queue ([--legislature=XV] [--chamber=congreso|senado] [--min-score=0.32] [--dry-run])',
      );
      console.log(
        '  ingest-placsp        Ingiere feeds ATOM/CODICE de PLACSP (licitaciones y contratos menores) normalizando entidades ([--feed=all|licitaciones|menores] [--max-pages=2] [--limit=200] [--file=...] [--dry-run])',
      );
      console.log(
        '  ingest-bdns          Ingiere convocatorias y concesiones desde la API REST de la BDNS / SNPSAP ([--target=all|calls|grants] [--pages=2] [--page-size=50] [--file=...] [--dry-run])',
      );
      console.log(
        '  resolve-entities     Detecta duplicados/variantes en organizations (NIF/CIF, DIR3, UTEs) y envía alias a ai_review_queue ([--min-similarity=0.82] [--dry-run])',
      );
      console.log(
        '  ingest-governance    Ingiere RSS oficiales de AIReF y CNMV (Fase 4: cuentas públicas, control y empresas estratégicas) ([--dry-run])',
      );
      console.log(
        '  import-governance    Importa un dossier JSON verificado de CNMV, Tribunal de Cuentas / AIReF y resoluciones OCI (--file=... [--dry-run])',
      );
      console.log(
        '  ingest-tc            Extrae automáticamente recursos y conflictos Estado ↔ CCAA del Tribunal Constitucional desde el BOE ([--dry-run])',
      );
      console.log(
        '  import-territorial   Importa un dossier JSON verificado de recursos y conflictos ante el Tribunal Constitucional (--file=... [--dry-run])',
      );
      console.log(
        '                       Opciones IA: --provider=<ollama|openai-compatible|gemini> --model=<modelo> --base-url=<url> --think|--no-think',
      );
      process.exitCode = job ? 1 : 0;
  }
}

main()
  .catch((err) => {
    console.error('Worker falló:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
