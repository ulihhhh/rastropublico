import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeEmbeddingVector } from '../ai/index.js';
import { computeBestThresholdF1, computeRetrievalMetrics, computeRocAuc } from './benchmark-embeddings.js';
import {
  cosineSimilarity,
  formatCommitmentEmbeddingText,
  formatLegalActEmbeddingText,
} from './embed-records.js';
import { buildIdfMap, findTopMatchesForAct, tokenizeLegalText } from './match-boe.js';

test('normalizeEmbeddingVector truncates Matryoshka vectors and L2-normalizes cleanly', () => {
  const truncated = normalizeEmbeddingVector([3, 4, 100, 200], 2);
  assert.equal(truncated.length, 2);
  assert.ok(Math.abs(truncated[0] - 0.6) < 1e-6);
  assert.ok(Math.abs(truncated[1] - 0.8) < 1e-6);

  assert.throws(() => normalizeEmbeddingVector([1, 2], 768), /insuficiente/);
});

test('cosineSimilarity handles identical, orthogonal, mismatched and null vectors', () => {
  assert.ok(Math.abs(cosineSimilarity([1, 0], [1, 0]) - 1) < 1e-6);
  assert.ok(Math.abs(cosineSimilarity([1, 0], [0, 1])) < 1e-6);
  assert.equal(cosineSimilarity([1, 0], [1, 0, 0]), 0);
  assert.equal(cosineSimilarity(null, [1, 0]), 0);
});

test('embedding text formatters produce structured Spanish text', () => {
  const cText = formatCommitmentEmbeddingText({
    policyArea: 'energia_clima',
    summary: 'Impulsar el compostaje comunitario.',
    verbatimQuote: 'Impulsaremos el compostaje en entornos rurales.',
  });
  assert.ok(cText.includes('energia clima'));
  assert.ok(cText.includes('compostaje comunitario'));

  const aText = formatLegalActEmbeddingText({
    policyArea: 'energia_clima',
    rank: 'Orden',
    department: 'MINISTERIO PARA LA TRANSICIÓN ECOLÓGICA',
    epigraph: 'Residuos',
    title: 'Orden TED/1275/2026 sobre compostaje doméstico y comunitario.',
  });
  assert.ok(aText.includes('Orden'));
  assert.ok(aText.includes('Residuos'));
});

test('computeRocAuc, computeBestThresholdF1 and computeRetrievalMetrics compute exact scores', () => {
  const auc = computeRocAuc([
    { expected: true, score: 0.8 },
    { expected: true, score: 0.7 },
    { expected: false, score: 0.4 },
    { expected: false, score: 0.5 },
  ]);
  assert.equal(auc, 1);

  const best = computeBestThresholdF1([
    { expected: true, score: 0.75 },
    { expected: false, score: 0.45 },
  ]);
  assert.equal(best.f1, 1);
  assert.equal(best.threshold, 0.75);

  const ret = computeRetrievalMetrics([
    {
      boeId: 'BOE-1',
      expectedCommitmentCode: 'PSOE-1',
      expectedCommitmentId: 10,
      ranked: [
        { commitmentId: 10, score: 0.9 },
        { commitmentId: 20, score: 0.5 },
      ],
    },
    {
      boeId: 'BOE-2',
      expectedCommitmentCode: 'PSOE-2',
      expectedCommitmentId: 30,
      ranked: [
        { commitmentId: 11, score: 0.8 },
        { commitmentId: 12, score: 0.7 },
        { commitmentId: 30, score: 0.6 },
      ],
    },
  ]);
  assert.equal(ret.recallAt1, 0.5);
  assert.equal(ret.recallAt3, 1);
  assert.ok(Math.abs(ret.mrr - (1 + 1 / 3) / 2) < 1e-3);
});

test('findTopMatchesForAct hybrid mode rescues paraphrase matches and ignores mismatched embedding models', () => {
  const modelTag = 'ollama:embeddinggemma:768';
  const rawCommitments = [
    {
      id: 1,
      code: 'PSOE-29N-0100',
      partySlug: 'psoe',
      partyShortName: 'PSOE',
      policyArea: 'sanidad',
      actionType: 'reform',
      summary: 'Cuidar el bienestar emocional de estudiantes en centros públicos.',
      verbatimQuote: 'Incorporaremos programas de bienestar emocional en los centros.',
      pageNumber: 50,
      embedding: [0.9, 0.43589, 0],
      embeddingModel: modelTag,
    },
    {
      id: 2,
      code: 'PSOE-29N-0200',
      partySlug: 'psoe',
      partyShortName: 'PSOE',
      policyArea: 'sanidad',
      actionType: 'budget',
      summary: 'Aumentar las plazas de médicos especialistas en atención primaria.',
      verbatimQuote: 'Ampliaremos la plantilla de médicos de familia.',
      pageNumber: 52,
      embedding: [0, 0, 1],
      embeddingModel: modelTag,
    },
    {
      id: 3,
      code: 'PSOE-29N-0300',
      partySlug: 'psoe',
      partyShortName: 'PSOE',
      policyArea: 'sanidad',
      actionType: 'other',
      summary: 'Modelo incompatible no debe mezclarse en espacio vectorial.',
      verbatimQuote: 'Texto genérico sin solapamiento léxico.',
      pageNumber: 55,
      embedding: [1, 0, 0],
      embeddingModel: 'ollama:other-model:768',
    },
  ];

  const tokenLists = rawCommitments.map((c) => tokenizeLegalText(`${c.summary} ${c.verbatimQuote}`));
  const idf = buildIdfMap(tokenLists);
  const prepared = rawCommitments.map((c, i) => {
    const tokens = new Set(tokenLists[i]);
    let normSq = 0;
    for (const t of tokens) {
      const w = idf.get(t) ?? 2.5;
      normSq += w * w;
    }
    return { ...c, tokens, normWeight: Math.sqrt(normSq) };
  });

  // Act uses synonym ("salud mental y atención psicosocial") with zero shared keywords with #1,
  // but strong cosine alignment with #1's embedding vector.
  const matches = findTopMatchesForAct(
    {
      id: 900,
      boeId: 'BOE-A-2026-99999',
      title: 'Real Decreto sobre protección de la salud mental y apoyo psicosocial juvenil.',
      department: 'MINISTERIO DE SANIDAD',
      rank: 'Real Decreto',
      epigraph: 'Salud mental',
      policyArea: 'sanidad',
      sourceUrl: 'https://www.boe.es/diario_boe/txt.php?id=BOE-A-2026-99999',
      publishedAt: new Date('2026-12-01T08:00:00Z'),
      embedding: [1, 0, 0],
      embeddingModel: modelTag,
    },
    prepared,
    idf,
    { mode: 'hybrid', minScore: 0.3 },
  );

  // Only #1 is rescued semantically; #2 has 0 similarity; #3 has mismatched embeddingModel so ignored
  assert.equal(matches.length, 1);
  assert.equal(matches[0].commitmentId, 1);
  assert.equal(matches[0].matchSource, 'pgvector');
  assert.ok(matches[0].semanticScore !== null && matches[0].semanticScore >= 0.89);
});
