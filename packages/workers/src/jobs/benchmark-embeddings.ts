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
import {
  createAIProvider,
  DEFAULT_EMBEDDING_DIMENSIONS,
  type AIProviderKind,
} from '../ai/index.js';
import {
  cosineSimilarity,
  formatCommitmentEmbeddingText,
  formatLegalActEmbeddingText,
  unloadOllamaEmbeddingModelBestEffort,
} from './embed-records.js';
import {
  buildIdfMap,
  DEFAULT_HYBRID_SCORING,
  findTopMatchesForAct,
  tokenizeLegalText,
} from './match-boe.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
const DEFAULT_BASELINE_PATH = 'docs/boe/baseline-v1.json';

const BaselineSubsetSchema = z.object({
  items: z.array(
    z.object({
      matchId: z.number().int().positive(),
      boeId: z.string().min(1),
      commitmentCode: z.string().min(1),
      partySlug: z.string().min(1),
      benchmark: z.object({
        humanReviewStatus: z.enum(['approved', 'rejected', 'pending']),
        rejectionCategory: z.string().nullable(),
        expectedSubstantiveMatchWithoutGovernanceFilter: z.boolean(),
      }),
    }),
  ),
});

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function computeRocAuc(items: Array<{ expected: boolean; score: number }>): number {
  const positives = items.filter((i) => i.expected);
  const negatives = items.filter((i) => !i.expected);
  if (positives.length === 0 || negatives.length === 0) return 0;

  let wins = 0;
  for (const pos of positives) {
    for (const neg of negatives) {
      if (pos.score > neg.score) wins += 1;
      else if (pos.score === neg.score) wins += 0.5;
    }
  }
  return round4(wins / (positives.length * negatives.length));
}

export function computeBestThresholdF1(items: Array<{ expected: boolean; score: number }>): {
  threshold: number;
  precision: number;
  recall: number;
  f1: number;
} {
  const thresholds = Array.from(new Set(items.map((i) => i.score))).sort((a, b) => a - b);
  let best = { threshold: 0.5, precision: 0, recall: 0, f1: 0 };

  for (const th of thresholds) {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (const item of items) {
      const pred = item.score >= th;
      if (item.expected && pred) tp += 1;
      else if (!item.expected && pred) fp += 1;
      else if (item.expected && !pred) fn += 1;
    }
    const p = tp + fp === 0 ? 0 : tp / (tp + fp);
    const r = tp + fn === 0 ? 0 : tp / (tp + fn);
    const f1 = p + r === 0 ? 0 : (2 * p * r) / (p + r);
    if (f1 > best.f1) {
      best = {
        threshold: round4(th),
        precision: round4(p),
        recall: round4(r),
        f1: round4(f1),
      };
    }
  }

  return best;
}

export interface RetrievalMetrics {
  queries: number;
  recallAt1: number;
  recallAt3: number;
  recallAt5: number;
  recallAt10: number;
  mrr: number;
  ranks: Array<{ boeId: string; expectedCommitmentCode: string; rank: number | null; score: number | null }>;
}

export function computeRetrievalMetrics(
  queries: Array<{
    boeId: string;
    expectedCommitmentCode: string;
    expectedCommitmentId: number;
    ranked: Array<{ commitmentId: number; score: number }>;
  }>,
): RetrievalMetrics {
  let hit1 = 0;
  let hit3 = 0;
  let hit5 = 0;
  let hit10 = 0;
  let rrSum = 0;
  const ranks: RetrievalMetrics['ranks'] = [];

  for (const q of queries) {
    const idx = q.ranked.findIndex((r) => r.commitmentId === q.expectedCommitmentId);
    const rank = idx === -1 ? null : idx + 1;
    const score = idx === -1 ? null : round4(q.ranked[idx].score);
    if (rank !== null) {
      if (rank <= 1) hit1 += 1;
      if (rank <= 3) hit3 += 1;
      if (rank <= 5) hit5 += 1;
      if (rank <= 10) hit10 += 1;
      rrSum += 1 / rank;
    }
    ranks.push({
      boeId: q.boeId,
      expectedCommitmentCode: q.expectedCommitmentCode,
      rank,
      score,
    });
  }

  const n = Math.max(1, queries.length);
  return {
    queries: queries.length,
    recallAt1: round4(hit1 / n),
    recallAt3: round4(hit3 / n),
    recallAt5: round4(hit5 / n),
    recallAt10: round4(hit10 / n),
    mrr: round4(rrSum / n),
    ranks,
  };
}

function resolvePath(inputPath: string): string {
  if (path.isAbsolute(inputPath)) return inputPath;
  return path.resolve(REPO_ROOT, inputPath);
}

export interface BenchmarkEmbeddingsOptions {
  baselinePath?: string;
  outPath?: string;
  provider?: AIProviderKind;
  embeddingModel?: string;
  baseUrl?: string;
  dimensions?: number;
  batchSize?: number;
  unloadAfter?: boolean;
}

export async function runBenchmarkEmbeddings(options: BenchmarkEmbeddingsOptions = {}) {
  const baselineRelOrAbs = options.baselinePath ?? DEFAULT_BASELINE_PATH;
  const baselineAbs = resolvePath(baselineRelOrAbs);
  const raw = await fs.readFile(baselineAbs, 'utf8');
  const baseline = BaselineSubsetSchema.parse(JSON.parse(raw));

  const batchSize = Math.min(128, Math.max(1, options.batchSize ?? 32));
  const ai = createAIProvider({
    provider: options.provider,
    embeddingModel: options.embeddingModel,
    baseUrl: options.baseUrl,
    embeddingDimensions: options.dimensions ?? DEFAULT_EMBEDDING_DIMENSIONS,
  });

  const resolvedBaseUrl =
    options.baseUrl ??
    process.env.AI_BASE_URL ??
    (ai.kind === 'ollama' ? 'http://localhost:11434' : null);

  const modelTag = `${ai.kind}:${ai.embeddingModel}:${ai.embeddingDimensions}`;
  const matchIds = baseline.items.map((i) => i.matchId);

  const [matchRows, psoeCommitments, terms] = await Promise.all([
    db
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
      .where(inArray(commitmentLegalMatches.id, matchIds)),
    db
      .select({
        id: manifestoCommitments.id,
        code: manifestoCommitments.code,
        partySlug: parties.slug,
        partyShortName: parties.shortName,
        policyArea: manifestoCommitments.policyArea,
        actionType: manifestoCommitments.actionType,
        summary: manifestoCommitments.summary,
        verbatimQuote: manifestoCommitments.verbatimQuote,
        pageNumber: manifestoCommitments.pageNumber,
      })
      .from(manifestoCommitments)
      .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
      .where(eq(parties.slug, 'psoe')),
    db.select().from(governmentTerms),
  ]);

  const rowByMatchId = new Map(matchRows.map((r) => [r.match.id, r]));

  // Collect unique acts and unique commitments needed for both Task A (23 pairs) and Task B (486 PSOE retrieval)
  const actMap = new Map<number, (typeof matchRows)[number]['act']>();
  const commitmentMap = new Map<
    number,
    {
      id: number;
      code: string;
      partySlug: string;
      partyShortName: string;
      policyArea: string;
      actionType: string;
      summary: string;
      verbatimQuote: string;
      pageNumber: number | null;
    }
  >();

  for (const c of psoeCommitments) {
    commitmentMap.set(c.id, c);
  }
  for (const r of matchRows) {
    actMap.set(r.act.id, r.act);
    if (!commitmentMap.has(r.commitment.id)) {
      commitmentMap.set(r.commitment.id, {
        id: r.commitment.id,
        code: r.commitment.code,
        partySlug: r.party.slug,
        partyShortName: r.party.shortName,
        policyArea: r.commitment.policyArea,
        actionType: r.commitment.actionType,
        summary: r.commitment.summary,
        verbatimQuote: r.commitment.verbatimQuote,
        pageNumber: r.commitment.pageNumber,
      });
    }
  }

  const allActs = Array.from(actMap.values());
  const allCommitments = Array.from(commitmentMap.values());

  console.log(
    `Benchmark Embeddings (solo lectura BD) — ${modelTag} | ${allActs.length} normas BOE + ${allCommitments.length} compromisos (batch=${batchSize})...`,
  );

  const actVectors = new Map<number, number[]>();
  const commitmentVectors = new Map<number, number[]>();

  const t0 = performance.now();
  const actTexts = allActs.map((a) => formatLegalActEmbeddingText(a));
  for (let i = 0; i < allActs.length; i += batchSize) {
    const sliceActs = allActs.slice(i, i + batchSize);
    const sliceTexts = actTexts.slice(i, i + batchSize);
    const vecs = await ai.embedBatch(sliceTexts);
    for (let j = 0; j < sliceActs.length; j += 1) {
      actVectors.set(sliceActs[j].id, vecs[j]);
    }
  }
  const actsMs = Math.round(performance.now() - t0);

  const t1 = performance.now();
  const commitTexts = allCommitments.map((c) => formatCommitmentEmbeddingText(c));
  for (let i = 0; i < allCommitments.length; i += batchSize) {
    const sliceCommits = allCommitments.slice(i, i + batchSize);
    const sliceTexts = commitTexts.slice(i, i + batchSize);
    const vecs = await ai.embedBatch(sliceTexts);
    for (let j = 0; j < sliceCommits.length; j += 1) {
      commitmentVectors.set(sliceCommits[j].id, vecs[j]);
    }
  }
  const commitsMs = Math.round(performance.now() - t1);
  const totalMs = actsMs + commitsMs;
  const totalItems = allActs.length + allCommitments.length;

  if (options.unloadAfter && ai.kind === 'ollama' && resolvedBaseUrl) {
    await unloadOllamaEmbeddingModelBestEffort(resolvedBaseUrl, ai.embeddingModel);
  }

  // Task A: Pairwise separation on 23 baseline cases
  const pairwiseCases = baseline.items.map((item) => {
    const row = rowByMatchId.get(item.matchId);
    if (!row) throw new Error(`matchId=${item.matchId} no encontrado`);
    const actVec = actVectors.get(row.act.id)!;
    const commitVec = commitmentVectors.get(row.commitment.id)!;
    const sim = round4(cosineSimilarity(actVec, commitVec));
    const gov = isPartyEligibleForBoeMatch({
      partySlug: row.party.slug,
      actPublishedAt: row.act.publishedAt,
      actRank: row.act.rank,
      terms,
    });
    return {
      matchId: item.matchId,
      boeId: item.boeId,
      commitmentCode: item.commitmentCode,
      partySlug: item.partySlug,
      inActiveGovernment: gov.eligible,
      expectedSubstantive: item.benchmark.expectedSubstantiveMatchWithoutGovernanceFilter,
      expectedHumanApproved: item.benchmark.humanReviewStatus === 'approved',
      rejectionCategory: item.benchmark.rejectionCategory,
      semanticSimilarity: sim,
      lexicalScoreInDb: Number(row.match.score),
    };
  });

  const posSims = pairwiseCases.filter((c) => c.expectedSubstantive).map((c) => c.semanticSimilarity);
  const negSims = pairwiseCases.filter((c) => !c.expectedSubstantive).map((c) => c.semanticSimilarity);
  const mean = (arr: number[]) => (arr.length === 0 ? 0 : round4(arr.reduce((a, b) => a + b, 0) / arr.length));

  const govPairwise = pairwiseCases.filter((c) => c.inActiveGovernment);
  const taskA = {
    all23: {
      rocAuc: computeRocAuc(
        pairwiseCases.map((c) => ({ expected: c.expectedSubstantive, score: c.semanticSimilarity })),
      ),
      meanPos: mean(posSims),
      minPos: posSims.length > 0 ? Math.min(...posSims) : 0,
      maxPos: posSims.length > 0 ? Math.max(...posSims) : 0,
      meanNeg: mean(negSims),
      minNeg: negSims.length > 0 ? Math.min(...negSims) : 0,
      maxNeg: negSims.length > 0 ? Math.max(...negSims) : 0,
      separationGap: round4(mean(posSims) - mean(negSims)),
      bestThreshold: computeBestThresholdF1(
        pairwiseCases.map((c) => ({ expected: c.expectedSubstantive, score: c.semanticSimilarity })),
      ),
    },
    governingPartySlice10: {
      rocAuc: computeRocAuc(
        govPairwise.map((c) => ({ expected: c.expectedHumanApproved, score: c.semanticSimilarity })),
      ),
      meanPos: mean(govPairwise.filter((c) => c.expectedHumanApproved).map((c) => c.semanticSimilarity)),
      meanNeg: mean(govPairwise.filter((c) => !c.expectedHumanApproved).map((c) => c.semanticSimilarity)),
      bestThreshold: computeBestThresholdF1(
        govPairwise.map((c) => ({ expected: c.expectedHumanApproved, score: c.semanticSimilarity })),
      ),
    },
  };

  // Task B: Retrieval across all 486 PSOE commitments for the 5 approved PSOE BOE acts
  const psoeTokenLists = psoeCommitments.map((c) =>
    tokenizeLegalText(`${c.summary} ${c.verbatimQuote}`),
  );
  const psoeIdf = buildIdfMap(psoeTokenLists);
  const preparedPsoe = psoeCommitments.map((c, idx) => {
    const tokens = new Set(psoeTokenLists[idx]);
    let normSq = 0;
    for (const t of tokens) {
      const w = psoeIdf.get(t) ?? 2.5;
      normSq += w * w;
    }
    return {
      ...c,
      tokens,
      normWeight: Math.sqrt(normSq),
      embedding: commitmentVectors.get(c.id)!,
      embeddingModel: modelTag,
    };
  });

  const approvedBaseline = baseline.items.filter((i) => i.benchmark.humanReviewStatus === 'approved');
  const lexicalQueries = [];
  const semanticPureQueries = [];
  const hybridQueries = [];

  for (const item of approvedBaseline) {
    const row = rowByMatchId.get(item.matchId)!;
    const actWithEmb = {
      ...row.act,
      embedding: actVectors.get(row.act.id)!,
      embeddingModel: modelTag,
    };

    const lexRanked = findTopMatchesForAct(actWithEmb, preparedPsoe, psoeIdf, {
      mode: 'lexical',
      minScore: 0.01,
      maxMatches: preparedPsoe.length,
    });

    const semPureRanked = preparedPsoe
      .map((c) => ({
        commitmentId: c.id,
        score: cosineSimilarity(actWithEmb.embedding, c.embedding),
      }))
      .sort((a, b) => b.score - a.score);

    const hybridRanked = findTopMatchesForAct(actWithEmb, preparedPsoe, psoeIdf, {
      mode: 'hybrid',
      minScore: 0.01,
      maxMatches: preparedPsoe.length,
    });

    lexicalQueries.push({
      boeId: item.boeId,
      expectedCommitmentCode: item.commitmentCode,
      expectedCommitmentId: row.commitment.id,
      ranked: lexRanked,
    });
    semanticPureQueries.push({
      boeId: item.boeId,
      expectedCommitmentCode: item.commitmentCode,
      expectedCommitmentId: row.commitment.id,
      ranked: semPureRanked,
    });
    hybridQueries.push({
      boeId: item.boeId,
      expectedCommitmentCode: item.commitmentCode,
      expectedCommitmentId: row.commitment.id,
      ranked: hybridRanked,
    });
  }

  const taskB = {
    corpusSize: preparedPsoe.length,
    lexicalOnly: computeRetrievalMetrics(lexicalQueries),
    semanticOnly: computeRetrievalMetrics(semanticPureQueries),
    hybrid: computeRetrievalMetrics(hybridQueries),
    hybridScoringParams: DEFAULT_HYBRID_SCORING,
  };

  const report = {
    schemaVersion: '1.0',
    generatedAt: new Date().toISOString(),
    baselinePath: baselineRelOrAbs,
    config: {
      provider: ai.kind,
      embeddingModel: ai.embeddingModel,
      embeddingDimensions: ai.embeddingDimensions,
      modelTag,
      batchSize,
    },
    throughput: {
      totalItems,
      actsCount: allActs.length,
      commitmentsCount: allCommitments.length,
      actsMs,
      commitmentsMs: commitsMs,
      totalMs,
      itemsPerSec: round4(totalItems / Math.max(0.001, totalMs / 1000)),
    },
    taskA_pairwiseSeparation: taskA,
    taskB_psoeRetrieval: taskB,
    pairwiseCases,
  };

  if (options.outPath) {
    const outAbs = resolvePath(options.outPath);
    await fs.mkdir(path.dirname(outAbs), { recursive: true });
    await fs.writeFile(outAbs, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(`Informe de embeddings guardado en ${outAbs}`);
  }

  console.log('\n--- Resumen Benchmark Embeddings ---');
  console.log(
    `Modelo: ${modelTag} | ${totalItems} textos en ${(totalMs / 1000).toFixed(1)}s (${report.throughput.itemsPerSec} items/s)`,
  );
  console.log(
    `Task A (23 pares): ROC-AUC=${taskA.all23.rocAuc} | meanPos=${taskA.all23.meanPos} vs meanNeg=${taskA.all23.meanNeg} (gap=${taskA.all23.separationGap}) | bestF1=${taskA.all23.bestThreshold.f1} @ th=${taskA.all23.bestThreshold.threshold}`,
  );
  console.log(
    `Task A (Gobierno activo n=10): ROC-AUC=${taskA.governingPartySlice10.rocAuc} | meanPos=${taskA.governingPartySlice10.meanPos} vs meanNeg=${taskA.governingPartySlice10.meanNeg} | bestF1=${taskA.governingPartySlice10.bestThreshold.f1} @ th=${taskA.governingPartySlice10.bestThreshold.threshold}`,
  );
  console.log(
    `Task B (Retrieval en ${preparedPsoe.length} compromisos PSOE, 5 normas aprobadas):`,
  );
  console.log(
    `  Léxico TF-IDF:  R@1=${taskB.lexicalOnly.recallAt1} R@3=${taskB.lexicalOnly.recallAt3} R@5=${taskB.lexicalOnly.recallAt5} R@10=${taskB.lexicalOnly.recallAt10} MRR=${taskB.lexicalOnly.mrr}`,
  );
  console.log(
    `  Semántico puro: R@1=${taskB.semanticOnly.recallAt1} R@3=${taskB.semanticOnly.recallAt3} R@5=${taskB.semanticOnly.recallAt5} R@10=${taskB.semanticOnly.recallAt10} MRR=${taskB.semanticOnly.mrr}`,
  );
  console.log(
    `  Híbrido:        R@1=${taskB.hybrid.recallAt1} R@3=${taskB.hybrid.recallAt3} R@5=${taskB.hybrid.recallAt5} R@10=${taskB.hybrid.recallAt10} MRR=${taskB.hybrid.mrr}`,
  );

  return report;
}
