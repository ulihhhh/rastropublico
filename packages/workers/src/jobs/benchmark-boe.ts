import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  commitmentLegalMatches,
  db,
  governmentTerms,
  isPartyEligibleForBoeMatch,
  legalActs,
  manifestoCommitments,
  parties,
} from '@rastropublico/db';
import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { createAIProvider, type AIProviderKind } from '../ai/index.js';
import {
  analyzeMatchWithLlm,
  BOE_XML_CACHE_DIR,
  buildContextExcerpts,
  findBestBoeQuoteDeterministically,
  parseBoeXmlSections,
  safeBoeFilename,
  verifyBoeQuoteAgainstXml,
  type BoeQuoteVerificationStatus,
  type BoeXmlSection,
} from './verify-boe-quotes.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
const DEFAULT_BASELINE_PATH = 'docs/boe/baseline-v1.json';

const BaselineItemSchema = z.object({
  matchId: z.number().int().positive(),
  boeId: z.string().min(1),
  commitmentCode: z.string().min(1),
  partySlug: z.string().min(1),
  isValidMatch: z.boolean(),
  relationType: z.enum(['enacts', 'advances', 'partial', 'contradicts', 'related']),
  boeArticle: z.string().nullable(),
  boeQuote: z.string().nullable(),
  rationale: z.string(),
  confidence: z.number(),
  benchmark: z.object({
    humanReviewStatus: z.enum(['approved', 'rejected', 'pending']),
    rejectionCategory: z.string().nullable(),
    expectedSubstantiveMatchWithoutGovernanceFilter: z.boolean(),
  }),
});

const BaselineFileSchema = z.object({
  schemaVersion: z.string(),
  generatedAt: z.string(),
  provider: z.string(),
  model: z.string(),
  description: z.string().optional(),
  items: z.array(BaselineItemSchema).min(1),
});

export type BaselineItem = z.infer<typeof BaselineItemSchema>;

export interface BenchmarkCaseResult {
  matchId: number;
  boeId: string;
  commitmentCode: string;
  partySlug: string;
  inActiveGovernment: boolean;
  expectedSubstantive: boolean;
  expectedHumanApproved: boolean;
  expectedRelationType: string;
  rejectionCategory: string | null;
  deterministic: {
    clear: boolean;
    score: number;
    matchedTerms: string[];
    boeArticle: string | null;
    boeQuote: string | null;
    quoteStatus: 'verified' | 'not_applicable';
  };
  llm: {
    skipped?: boolean;
    ok: boolean;
    error: string | null;
    durationMs: number;
    isValidMatch: boolean | null;
    relationType: string | null;
    boeArticle: string | null;
    boeQuote: string | null;
    quoteStatus: BoeQuoteVerificationStatus | 'error';
    quoteSimilarity: number;
    matchedSection: string | null;
    rationale: string | null;
    confidence: number | null;
  };
  hybrid: {
    source: 'level1_deterministic' | 'level2_llm' | 'error';
    isValidMatch: boolean | null;
    quoteStatus: BoeQuoteVerificationStatus | 'error';
  };
}

export interface BinaryMetrics {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  errors: number;
  accuracy: number;
  precision: number;
  recall: number;
  f1: number;
  specificity: number;
}

export interface BenchmarkSummary {
  totalCases: number;
  expectedPositives: number;
  expectedNegatives: number;
  level1Deterministic: BinaryMetrics & { clearCount: number };
  level2Llm: BinaryMetrics & {
    relationTypeExactOnTp: number;
    quotes: {
      predictedPositives: number;
      verified: number;
      partial: number;
      unverified: number;
      missingQuote: number;
      verifiedRateOnPredictedPositives: number;
      tpWithVerifiedQuote: number;
      endToEndRecall: number;
      strictVerifiedPrecision: number;
    };
    falsePositivesByCategory: Record<string, number>;
    falseNegativesMatchIds: number[];
    falsePositivesMatchIds: number[];
  };
  hybridPipeline: BinaryMetrics & {
    tpWithVerifiedQuote: number;
    endToEndRecall: number;
    resolvedByLevel1: number;
    sentToLevel2: number;
  };
  governingPartySlice: BinaryMetrics & {
    totalCases: number;
    expectedPositives: number;
    tpWithVerifiedQuote: number;
    endToEndRecall: number;
  };
  latency: {
    totalMs: number;
    firstCaseMs: number;
    meanMs: number;
    warmMeanMs: number;
    medianMs: number;
    p95Ms: number;
    maxMs: number;
  };
}

export interface BenchmarkReport {
  schemaVersion: '1.0';
  generatedAt: string;
  baselinePath: string;
  baselineModel: string;
  config: {
    deterministicOnly: boolean;
    provider: AIProviderKind | 'deterministic';
    model: string;
    baseUrl: string | null;
    think: boolean | null;
    temperature: number | null;
    presencePenalty: number | null;
  };
  summary: BenchmarkSummary;
  cases: BenchmarkCaseResult[];
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function safeDiv(num: number, den: number): number {
  return den === 0 ? 0 : round4(num / den);
}

export function computeBinaryMetrics(
  pairs: Array<{ expected: boolean; predicted: boolean | null }>,
): BinaryMetrics {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  let errors = 0;

  for (const p of pairs) {
    if (p.predicted === null) {
      errors += 1;
      continue;
    }
    if (p.expected && p.predicted) tp += 1;
    else if (!p.expected && p.predicted) fp += 1;
    else if (!p.expected && !p.predicted) tn += 1;
    else fn += 1;
  }

  const totalValid = tp + fp + tn + fn;
  const precision = safeDiv(tp, tp + fp);
  const recall = safeDiv(tp, tp + fn);
  const f1 = precision + recall === 0 ? 0 : round4((2 * precision * recall) / (precision + recall));
  const accuracy = safeDiv(tp + tn, totalValid);
  const specificity = safeDiv(tn, tn + fp);

  return { tp, fp, tn, fn, errors, accuracy, precision, recall, f1, specificity };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return Math.round(sorted[idx]);
}

export function computeBenchmarkSummary(cases: BenchmarkCaseResult[]): BenchmarkSummary {
  const expectedPositives = cases.filter((c) => c.expectedSubstantive).length;
  const expectedNegatives = cases.length - expectedPositives;

  const l1Binary = computeBinaryMetrics(
    cases.map((c) => ({ expected: c.expectedSubstantive, predicted: c.deterministic.clear })),
  );

  const l2Binary = computeBinaryMetrics(
    cases.map((c) => ({ expected: c.expectedSubstantive, predicted: c.llm.isValidMatch })),
  );

  let relationTypeExactOnTp = 0;
  let predictedPositives = 0;
  let verified = 0;
  let partial = 0;
  let unverified = 0;
  let missingQuote = 0;
  let tpWithVerifiedQuote = 0;
  let verifiedPredictedPositives = 0;
  const falsePositivesByCategory: Record<string, number> = {};
  const falseNegativesMatchIds: number[] = [];
  const falsePositivesMatchIds: number[] = [];

  for (const c of cases) {
    const pred = c.llm.isValidMatch;
    if (pred === true) {
      predictedPositives += 1;
      if (!c.llm.boeQuote) {
        missingQuote += 1;
      } else if (c.llm.quoteStatus === 'verified') {
        verified += 1;
        verifiedPredictedPositives += 1;
      } else if (c.llm.quoteStatus === 'partial') {
        partial += 1;
      } else {
        unverified += 1;
      }

      if (c.expectedSubstantive) {
        if (c.llm.relationType === c.expectedRelationType) {
          relationTypeExactOnTp += 1;
        }
        if (c.llm.quoteStatus === 'verified') {
          tpWithVerifiedQuote += 1;
        }
      } else {
        falsePositivesMatchIds.push(c.matchId);
        const cat = c.rejectionCategory ?? 'uncategorized';
        falsePositivesByCategory[cat] = (falsePositivesByCategory[cat] ?? 0) + 1;
      }
    } else if (pred === false && c.expectedSubstantive) {
      falseNegativesMatchIds.push(c.matchId);
    }
  }

  const hybridBinary = computeBinaryMetrics(
    cases.map((c) => ({ expected: c.expectedSubstantive, predicted: c.hybrid.isValidMatch })),
  );
  const hybridTpVerified = cases.filter(
    (c) => c.expectedSubstantive && c.hybrid.isValidMatch === true && c.hybrid.quoteStatus === 'verified',
  ).length;
  const resolvedByLevel1 = cases.filter((c) => c.hybrid.source === 'level1_deterministic').length;

  const govCases = cases.filter((c) => c.inActiveGovernment);
  const govBinary = computeBinaryMetrics(
    govCases.map((c) => ({ expected: c.expectedHumanApproved, predicted: c.llm.isValidMatch })),
  );
  const govExpectedPositives = govCases.filter((c) => c.expectedHumanApproved).length;
  const govTpVerified = govCases.filter(
    (c) => c.expectedHumanApproved && c.llm.isValidMatch === true && c.llm.quoteStatus === 'verified',
  ).length;

  const durations = cases.map((c) => c.llm.durationMs);
  const totalMs = Math.round(durations.reduce((acc, d) => acc + d, 0));
  const sortedDurations = [...durations].sort((a, b) => a - b);
  const firstCaseMs = Math.round(durations[0] ?? 0);
  const meanMs = durations.length > 0 ? Math.round(totalMs / durations.length) : 0;
  const warmDurations = durations.slice(1);
  const warmMeanMs =
    warmDurations.length > 0
      ? Math.round(warmDurations.reduce((acc, d) => acc + d, 0) / warmDurations.length)
      : meanMs;

  return {
    totalCases: cases.length,
    expectedPositives,
    expectedNegatives,
    level1Deterministic: {
      ...l1Binary,
      clearCount: cases.filter((c) => c.deterministic.clear).length,
    },
    level2Llm: {
      ...l2Binary,
      relationTypeExactOnTp,
      quotes: {
        predictedPositives,
        verified,
        partial,
        unverified,
        missingQuote,
        verifiedRateOnPredictedPositives: safeDiv(verified, predictedPositives),
        tpWithVerifiedQuote,
        endToEndRecall: safeDiv(tpWithVerifiedQuote, expectedPositives),
        strictVerifiedPrecision: safeDiv(tpWithVerifiedQuote, verifiedPredictedPositives),
      },
      falsePositivesByCategory,
      falseNegativesMatchIds,
      falsePositivesMatchIds,
    },
    hybridPipeline: {
      ...hybridBinary,
      tpWithVerifiedQuote: hybridTpVerified,
      endToEndRecall: safeDiv(hybridTpVerified, expectedPositives),
      resolvedByLevel1,
      sentToLevel2: cases.length - resolvedByLevel1,
    },
    governingPartySlice: {
      ...govBinary,
      totalCases: govCases.length,
      expectedPositives: govExpectedPositives,
      tpWithVerifiedQuote: govTpVerified,
      endToEndRecall: safeDiv(govTpVerified, govExpectedPositives),
    },
    latency: {
      totalMs,
      firstCaseMs,
      meanMs,
      warmMeanMs,
      medianMs: percentile(sortedDurations, 0.5),
      p95Ms: percentile(sortedDurations, 0.95),
      maxMs: Math.round(sortedDurations[sortedDurations.length - 1] ?? 0),
    },
  };
}

function resolvePath(inputPath: string): string {
  if (path.isAbsolute(inputPath)) return inputPath;
  return path.resolve(REPO_ROOT, inputPath);
}

async function readBoeXmlReadOnly(boeId: string): Promise<{ xml: string; sha256: string }> {
  const cachePath = path.join(BOE_XML_CACHE_DIR, safeBoeFilename(boeId));
  const xml = await fs.readFile(cachePath, 'utf8');
  const sha256 = crypto.createHash('sha256').update(xml, 'utf8').digest('hex');
  return { xml, sha256 };
}

async function unloadOllamaModelBestEffort(baseUrl: string, model: string): Promise<void> {
  try {
    await fetch(`${baseUrl.replace(/\/$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: [], keep_alive: 0 }),
    });
  } catch {
    // Non-fatal cleanup
  }
}

export interface BenchmarkBoeOptions {
  baselinePath?: string;
  outPath?: string;
  deterministicOnly?: boolean;
  provider?: AIProviderKind;
  model?: string;
  baseUrl?: string;
  think?: boolean;
  temperature?: number;
  presencePenalty?: number;
  limit?: number;
  unloadAfter?: boolean;
}

export async function runBenchmarkBoe(options: BenchmarkBoeOptions = {}): Promise<BenchmarkReport> {
  const baselineRelOrAbs = options.baselinePath ?? DEFAULT_BASELINE_PATH;
  const baselineAbs = resolvePath(baselineRelOrAbs);
  const rawBaseline = await fs.readFile(baselineAbs, 'utf8');
  const baseline = BaselineFileSchema.parse(JSON.parse(rawBaseline));

  const targetItems =
    options.limit && options.limit > 0 ? baseline.items.slice(0, options.limit) : baseline.items;
  const matchIds = targetItems.map((i) => i.matchId);

  const rows = await db
    .select({
      match: commitmentLegalMatches,
      act: legalActs,
      commitment: manifestoCommitments,
      party: parties,
    })
    .from(commitmentLegalMatches)
    .innerJoin(legalActs, eq(commitmentLegalMatches.legalActId, legalActs.id))
    .innerJoin(manifestoCommitments, eq(commitmentLegalMatches.commitmentId, manifestoCommitments.id))
    .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
    .where(inArray(commitmentLegalMatches.id, matchIds));

  const rowByMatchId = new Map(rows.map((r) => [r.match.id, r]));
  const terms = await db.select().from(governmentTerms);

  const aiProvider = options.deterministicOnly
    ? null
    : createAIProvider({
        provider: options.provider,
        model: options.model,
        baseUrl: options.baseUrl,
        think: options.think,
        temperature: options.temperature,
        presencePenalty: options.presencePenalty,
      });

  const resolvedBaseUrl =
    options.baseUrl ??
    process.env.AI_BASE_URL ??
    (aiProvider?.kind === 'ollama' ? 'http://localhost:11434' : null);

  const xmlCache = new Map<string, { sha256: string; sections: BoeXmlSection[] }>();
  const results: BenchmarkCaseResult[] = [];

  console.log(
    `Benchmark BOE (solo lectura BD) — ${targetItems.length} casos contra ${baselineRelOrAbs}` +
      (aiProvider
        ? ` | proveedor=${aiProvider.kind} modelo=${aiProvider.model} think=${options.think ?? 'default'} temp=${options.temperature ?? 0.1}`
        : ' | modo=deterministic-only'),
  );

  for (let idx = 0; idx < targetItems.length; idx += 1) {
    const item = targetItems[idx];
    const row = rowByMatchId.get(item.matchId);
    if (!row) {
      throw new Error(`No se encontró matchId=${item.matchId} (${item.boeId}) en PostgreSQL`);
    }

    let parsedXml = xmlCache.get(row.act.boeId);
    if (!parsedXml) {
      const loaded = await readBoeXmlReadOnly(row.act.boeId);
      parsedXml = {
        sha256: loaded.sha256,
        sections: parseBoeXmlSections(loaded.xml),
      };
      xmlCache.set(row.act.boeId, parsedXml);
    }

    const det = findBestBoeQuoteDeterministically(
      {
        summary: row.commitment.summary,
        verbatimQuote: row.commitment.verbatimQuote,
        policyArea: row.commitment.policyArea,
      },
      parsedXml.sections,
    );
    const excerpts = buildContextExcerpts(parsedXml.sections, det.topSections);

    let llmResult: BenchmarkCaseResult['llm'];
    if (!aiProvider) {
      llmResult = {
        skipped: true,
        ok: true,
        error: null,
        durationMs: 0,
        isValidMatch: null,
        relationType: null,
        boeArticle: null,
        boeQuote: null,
        quoteStatus: 'not_applicable',
        quoteSimilarity: 0,
        matchedSection: null,
        rationale: null,
        confidence: null,
      };
    } else {
      const t0 = performance.now();
      try {
        const analysis = await analyzeMatchWithLlm({
          provider: aiProvider,
          act: {
            boeId: row.act.boeId,
            title: row.act.title,
            department: row.act.department,
            rank: row.act.rank,
            publishedAt: row.act.publishedAt,
          },
          commitment: {
            code: row.commitment.code,
            partyShortName: row.party.shortName,
            policyArea: row.commitment.policyArea,
            summary: row.commitment.summary,
            verbatimQuote: row.commitment.verbatimQuote,
          },
          excerpts,
        });
        const durationMs = Math.round(performance.now() - t0);

        let quoteStatus: BoeQuoteVerificationStatus = 'not_applicable';
        let quoteSimilarity = 0;
        let matchedSection: string | null = null;

        if (analysis.isValidMatch && analysis.boeQuote) {
          const check = verifyBoeQuoteAgainstXml(analysis.boeQuote, parsedXml.sections);
          quoteStatus = check.status;
          quoteSimilarity = check.similarity;
          matchedSection = check.matchedSection;
        }

        llmResult = {
          ok: true,
          error: null,
          durationMs,
          isValidMatch: analysis.isValidMatch,
          relationType: analysis.relationType,
          boeArticle: analysis.boeArticle,
          boeQuote: analysis.boeQuote,
          quoteStatus,
          quoteSimilarity,
          matchedSection,
          rationale: analysis.rationale,
          confidence: analysis.confidence,
        };
      } catch (err) {
        const durationMs = Math.round(performance.now() - t0);
        llmResult = {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          durationMs,
          isValidMatch: null,
          relationType: null,
          boeArticle: null,
          boeQuote: null,
          quoteStatus: 'error',
          quoteSimilarity: 0,
          matchedSection: null,
          rationale: null,
          confidence: null,
        };
      }
    }

    const hybrid: BenchmarkCaseResult['hybrid'] = det.clear
      ? {
          source: 'level1_deterministic',
          isValidMatch: true,
          quoteStatus: 'verified',
        }
      : llmResult.ok
        ? {
            source: 'level2_llm',
            isValidMatch: llmResult.isValidMatch,
            quoteStatus: llmResult.quoteStatus,
          }
        : {
            source: 'error',
            isValidMatch: null,
            quoteStatus: 'error',
          };

    const govEligibility = isPartyEligibleForBoeMatch({
      partySlug: row.party.slug,
      actPublishedAt: row.act.publishedAt,
      actRank: row.act.rank,
      terms,
    });
    const inActiveGovernment = govEligibility.eligible;

    const caseResult: BenchmarkCaseResult = {
      matchId: item.matchId,
      boeId: item.boeId,
      commitmentCode: item.commitmentCode,
      partySlug: item.partySlug,
      inActiveGovernment,
      expectedSubstantive: item.benchmark.expectedSubstantiveMatchWithoutGovernanceFilter,
      expectedHumanApproved: item.benchmark.humanReviewStatus === 'approved',
      expectedRelationType: item.relationType,
      rejectionCategory: item.benchmark.rejectionCategory,
      deterministic: {
        clear: det.clear,
        score: det.score,
        matchedTerms: det.matchedTerms,
        boeArticle: det.boeArticle,
        boeQuote: det.boeQuote,
        quoteStatus: det.clear ? 'verified' : 'not_applicable',
      },
      llm: llmResult,
      hybrid,
    };
    results.push(caseResult);

    const expTag = caseResult.expectedSubstantive ? 'POS' : 'NEG';
    const predTag =
      llmResult.isValidMatch === null
        ? 'ERR'
        : llmResult.isValidMatch
          ? `POS(${llmResult.quoteStatus})`
          : 'NEG';
    const okMark =
      llmResult.skipped
        ? `L1=${det.clear ? 'CLEAR' : 'AMBIG'}`
        : llmResult.isValidMatch === caseResult.expectedSubstantive
          ? 'OK'
          : 'MISS';
    console.log(
      `  [${String(idx + 1).padStart(2, '0')}/${targetItems.length}] #${item.matchId} ${item.boeId} (${item.commitmentCode}) exp=${expTag} -> ${predTag} [${okMark}] ${llmResult.durationMs}ms` +
        (llmResult.error ? ` ERR=${llmResult.error.slice(0, 100)}` : ''),
    );
  }

  if (options.unloadAfter && aiProvider?.kind === 'ollama' && resolvedBaseUrl) {
    await unloadOllamaModelBestEffort(resolvedBaseUrl, aiProvider.model);
  }

  const summary = computeBenchmarkSummary(results);
  const report: BenchmarkReport = {
    schemaVersion: '1.0',
    generatedAt: new Date().toISOString(),
    baselinePath: baselineRelOrAbs,
    baselineModel: `${baseline.provider}/${baseline.model}`,
    config: {
      deterministicOnly: Boolean(options.deterministicOnly),
      provider: aiProvider ? aiProvider.kind : 'deterministic',
      model: aiProvider ? aiProvider.model : 'xml-tfidf-v1',
      baseUrl: resolvedBaseUrl,
      think: options.think ?? null,
      temperature: options.temperature ?? (aiProvider ? 0.1 : null),
      presencePenalty: options.presencePenalty ?? null,
    },
    summary,
    cases: results,
  };

  if (options.outPath) {
    const outAbs = resolvePath(options.outPath);
    await fs.mkdir(path.dirname(outAbs), { recursive: true });
    await fs.writeFile(outAbs, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(`Informe guardado en ${outAbs}`);
  }

  console.log('\n--- Resumen Benchmark BOE ---');
  console.log(
    `Nivel 1 determinista: clear=${summary.level1Deterministic.clearCount}/${summary.totalCases} | TP=${summary.level1Deterministic.tp} FP=${summary.level1Deterministic.fp} TN=${summary.level1Deterministic.tn} FN=${summary.level1Deterministic.fn} | P=${summary.level1Deterministic.precision} R=${summary.level1Deterministic.recall} F1=${summary.level1Deterministic.f1}`,
  );
  if (!options.deterministicOnly) {
    const l2 = summary.level2Llm;
    console.log(
      `Nivel 2 LLM (${report.config.model}, think=${report.config.think}): TP=${l2.tp} FP=${l2.fp} TN=${l2.tn} FN=${l2.fn} ERR=${l2.errors} | Acc=${l2.accuracy} P=${l2.precision} R=${l2.recall} F1=${l2.f1}`,
    );
    console.log(
      `Citas XML en POS predichos: verified=${l2.quotes.verified}/${l2.quotes.predictedPositives} (${Math.round(l2.quotes.verifiedRateOnPredictedPositives * 100)}%) partial=${l2.quotes.partial} unverified=${l2.quotes.unverified} | TP con cita verificada=${l2.quotes.tpWithVerifiedQuote}/${summary.expectedPositives} (E2E recall=${l2.quotes.endToEndRecall})`,
    );
    console.log(
      `Híbrido (L1+L2): TP=${summary.hybridPipeline.tp} FP=${summary.hybridPipeline.fp} FN=${summary.hybridPipeline.fn} | F1=${summary.hybridPipeline.f1} | TP verificado=${summary.hybridPipeline.tpWithVerifiedQuote}/${summary.expectedPositives}`,
    );
    const gov = summary.governingPartySlice;
    console.log(
      `Tramo producción (Gobierno activo, n=${gov.totalCases}): TP=${gov.tp} FP=${gov.fp} TN=${gov.tn} FN=${gov.fn} ERR=${gov.errors} | Acc=${gov.accuracy} P=${gov.precision} R=${gov.recall} F1=${gov.f1} | TP verificado=${gov.tpWithVerifiedQuote}/${gov.expectedPositives}`,
    );
    console.log(
      `Latencia: total=${(summary.latency.totalMs / 1000).toFixed(1)}s | 1º=${summary.latency.firstCaseMs}ms | media(warm)=${summary.latency.warmMeanMs}ms | mediana=${summary.latency.medianMs}ms | p95=${summary.latency.p95Ms}ms`,
    );
  }

  return report;
}
