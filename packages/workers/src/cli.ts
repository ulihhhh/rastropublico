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
import { runIngestBoe } from './jobs/ingest-boe.js';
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
    default:
      console.log('Uso: npm run worker -- <job> [opciones]');
      console.log('Jobs disponibles (Fase 0 y Fase 1):');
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
