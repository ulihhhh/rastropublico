import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeBenchmarkSummary,
  computeBinaryMetrics,
  type BenchmarkCaseResult,
} from './benchmark-boe.js';

function makeCase(overrides: Partial<BenchmarkCaseResult> & { matchId: number }): BenchmarkCaseResult {
  return {
    matchId: overrides.matchId,
    boeId: overrides.boeId ?? `BOE-A-2026-0000${overrides.matchId}`,
    commitmentCode: overrides.commitmentCode ?? `PSOE-29N-000${overrides.matchId}`,
    partySlug: overrides.partySlug ?? 'psoe',
    inActiveGovernment: overrides.inActiveGovernment ?? true,
    expectedSubstantive: overrides.expectedSubstantive ?? false,
    expectedHumanApproved: overrides.expectedHumanApproved ?? false,
    expectedRelationType: overrides.expectedRelationType ?? 'related',
    rejectionCategory: overrides.rejectionCategory ?? null,
    deterministic: overrides.deterministic ?? {
      clear: false,
      score: 0.12,
      matchedTerms: [],
      boeArticle: null,
      boeQuote: null,
      quoteStatus: 'not_applicable',
    },
    llm: overrides.llm ?? {
      ok: true,
      error: null,
      durationMs: 1000,
      isValidMatch: false,
      relationType: 'related',
      boeArticle: null,
      boeQuote: null,
      quoteStatus: 'not_applicable',
      quoteSimilarity: 0,
      matchedSection: null,
      rationale: 'No aplica',
      confidence: 0.9,
    },
    hybrid: overrides.hybrid ?? {
      source: 'level2_llm',
      isValidMatch: false,
      quoteStatus: 'not_applicable',
    },
  };
}

test('computeBinaryMetrics computes precision, recall, f1 and counts errors separately', () => {
  const m = computeBinaryMetrics([
    { expected: true, predicted: true },
    { expected: true, predicted: false },
    { expected: false, predicted: true },
    { expected: false, predicted: false },
    { expected: false, predicted: null },
  ]);

  assert.equal(m.tp, 1);
  assert.equal(m.fn, 1);
  assert.equal(m.fp, 1);
  assert.equal(m.tn, 1);
  assert.equal(m.errors, 1);
  assert.equal(m.accuracy, 0.5);
  assert.equal(m.precision, 0.5);
  assert.equal(m.recall, 0.5);
  assert.equal(m.f1, 0.5);
});

test('computeBenchmarkSummary aggregates L1, L2, quote verification, FP categories and warm latency', () => {
  const cases: BenchmarkCaseResult[] = [
    makeCase({
      matchId: 1,
      expectedSubstantive: true,
      expectedHumanApproved: true,
      expectedRelationType: 'advances',
      deterministic: {
        clear: true,
        score: 0.45,
        matchedTerms: ['salud', 'mental', 'becas'],
        boeArticle: 'Artículo 4',
        boeQuote: 'Cita literal exacta',
        quoteStatus: 'verified',
      },
      llm: {
        ok: true,
        error: null,
        durationMs: 8000, // cold start
        isValidMatch: true,
        relationType: 'advances',
        boeArticle: 'Artículo 4',
        boeQuote: 'Cita literal exacta',
        quoteStatus: 'verified',
        quoteSimilarity: 1,
        matchedSection: 'Artículo 4',
        rationale: 'Coincide',
        confidence: 0.9,
      },
      hybrid: { source: 'level1_deterministic', isValidMatch: true, quoteStatus: 'verified' },
    }),
    makeCase({
      matchId: 2,
      expectedSubstantive: true,
      expectedHumanApproved: true,
      expectedRelationType: 'enacts',
      llm: {
        ok: true,
        error: null,
        durationMs: 2000,
        isValidMatch: true,
        relationType: 'partial',
        boeArticle: 'Artículo 1',
        boeQuote: 'Cita parafraseada',
        quoteStatus: 'partial',
        quoteSimilarity: 0.85,
        matchedSection: 'Artículo 1',
        rationale: 'Parcial',
        confidence: 0.7,
      },
      hybrid: { source: 'level2_llm', isValidMatch: true, quoteStatus: 'partial' },
    }),
    makeCase({
      matchId: 3,
      expectedSubstantive: false,
      rejectionCategory: 'wrong_jurisdiction',
      llm: {
        ok: true,
        error: null,
        durationMs: 1000,
        isValidMatch: true,
        relationType: 'advances',
        boeArticle: 'Artículo 1',
        boeQuote: 'Ley autonómica literal',
        quoteStatus: 'verified',
        quoteSimilarity: 1,
        matchedSection: 'Artículo 1',
        rationale: 'Falso positivo autonómico',
        confidence: 0.8,
      },
      hybrid: { source: 'level2_llm', isValidMatch: true, quoteStatus: 'verified' },
    }),
    makeCase({
      matchId: 4,
      expectedSubstantive: false,
      rejectionCategory: 'lexical_false_positive',
      llm: {
        ok: true,
        error: null,
        durationMs: 1500,
        isValidMatch: false,
        relationType: 'related',
        boeArticle: null,
        boeQuote: null,
        quoteStatus: 'not_applicable',
        quoteSimilarity: 0,
        matchedSection: null,
        rationale: 'Descartado correctamente',
        confidence: 0.95,
      },
      hybrid: { source: 'level2_llm', isValidMatch: false, quoteStatus: 'not_applicable' },
    }),
  ];

  const s = computeBenchmarkSummary(cases);
  assert.equal(s.totalCases, 4);
  assert.equal(s.expectedPositives, 2);
  assert.equal(s.expectedNegatives, 2);
  assert.equal(s.level1Deterministic.clearCount, 1);
  assert.equal(s.level1Deterministic.tp, 1);
  assert.equal(s.level2Llm.tp, 2);
  assert.equal(s.level2Llm.fp, 1);
  assert.equal(s.level2Llm.tn, 1);
  assert.equal(s.level2Llm.relationTypeExactOnTp, 1);
  assert.equal(s.level2Llm.quotes.predictedPositives, 3);
  assert.equal(s.level2Llm.quotes.verified, 2);
  assert.equal(s.level2Llm.quotes.partial, 1);
  assert.equal(s.level2Llm.quotes.tpWithVerifiedQuote, 1);
  assert.equal(s.level2Llm.quotes.endToEndRecall, 0.5);
  assert.equal(s.level2Llm.falsePositivesByCategory.wrong_jurisdiction, 1);
  assert.deepEqual(s.level2Llm.falsePositivesMatchIds, [3]);
  assert.equal(s.hybridPipeline.resolvedByLevel1, 1);
  assert.equal(s.hybridPipeline.sentToLevel2, 3);
  assert.equal(s.latency.firstCaseMs, 8000);
  assert.equal(s.latency.warmMeanMs, 1500);
});
