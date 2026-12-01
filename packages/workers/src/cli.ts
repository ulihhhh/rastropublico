import path from 'node:path';
import { config } from 'dotenv';
import { pool } from '@rastropublico/db';
import type { AIProviderKind } from './ai/index.js';
import { runArchiveManifestos } from './jobs/archive-manifestos.js';
import { runExtractManifesto, type ExtractManifestoOptions } from './jobs/extract-manifesto.js';
import { runImportCommitments } from './jobs/import-commitments.js';
import { runIngestBoe } from './jobs/ingest-boe.js';
import { runMatchBoe } from './jobs/match-boe.js';
import { runScoreCommitments } from './jobs/score-commitments.js';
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
      await runMatchBoe({
        boeId,
        from,
        to,
        termSlug,
        days: daysRaw ? Number(daysRaw) : undefined,
        minScore: minScoreRaw ? Number(minScoreRaw) : undefined,
        maxPerAct: maxPerActRaw ? Number(maxPerActRaw) : undefined,
        includeOpposition: args.includes('--include-opposition'),
        includeParliamentaryOpposition: args.includes('--include-parliamentary-opposition'),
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
        '  match-boe            Cruza normas relevantes del BOE con compromisos publicados ([--days=14] [--min-score=0.30])',
      );
      console.log(
        '                       Opciones: --party=<slug> --from-page=<n> --limit-pages=<n> --model=<modelo> --provider=<ollama|openai-compatible|gemini> --skip-embeddings --dry-run',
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
