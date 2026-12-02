import {
  aiReviewQueue,
  commitmentLegalMatches,
  db,
  governmentTerms,
  ingestionRuns,
  isPartyEligibleForBoeMatch,
  legalActs,
  manifestoCommitments,
  parties,
  resolveGovernmentTermForDate,
  type GovernmentTermRecord,
} from '@rastropublico/db';
import { and, desc, eq, gte, lte, type SQL } from 'drizzle-orm';
import { cosineSimilarity } from './embed-records.js';

const SPANISH_LEGAL_STOPWORDS = new Set([
  'para', 'como', 'sobre', 'entre', 'desde', 'hasta', 'contra', 'hacia', 'segun', 'tras',
  'mediante', 'durante', 'dentro', 'fuera', 'antes', 'despues', 'todos', 'todas', 'todo',
  'toda', 'otros', 'otras', 'otro', 'otra', 'cada', 'este', 'esta', 'estos', 'estas',
  'aquel', 'aquella', 'quien', 'quienes', 'cual', 'cuales', 'donde', 'cuando', 'porque',
  'pero', 'sino', 'aunque', 'tambien', 'ademas', 'mas', 'menos', 'muy', 'bien', 'solo',
  'sera', 'seran', 'debe', 'deben', 'puede', 'pueden', 'tiene', 'tienen', 'hace', 'hacen',
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre',
  'octubre', 'noviembre', 'diciembre', 'espana', 'espanol', 'espanola', 'espanoles',
  'estado', 'gobierno', 'ministerio', 'secretaria', 'direccion', 'general', 'nacional',
  'publico', 'publica', 'publicos', 'publicas', 'sistema', 'medidas', 'medida', 'programa',
  'plan', 'planes', 'marco', 'ambito', 'materia', 'sector', 'servicios', 'servicio',
  'real', 'decreto', 'orden', 'resolucion', 'acuerdo', 'disposicion', 'articulo', 'articulos',
  'ley', 'leyes', 'norma', 'normas', 'normativa', 'reglamento', 'regula', 'regular',
  'modifica', 'modificar', 'modificacion', 'aprueba', 'aprobar', 'aprobacion', 'establece',
  'establecer', 'crea', 'crear', 'creacion', 'impulsar', 'garantizar', 'promover', 'reforzar',
  'mejorar', 'desarrollar', 'fomentar', 'ampliar', 'reducir', 'aumentar', 'asegurar',
  'ejercicio', 'ano', 'anos', 'meses', 'dias', 'plazo', 'relativo', 'relativa', 'respecto',
  'cabo', 'traves', 'base', 'bases', 'reguladoras', 'convocatoria', 'concesion', 'directa',
  '2024', '2025', '2026', '2027', '2028', '2029', '2030',
]);

export function tokenizeLegalText(raw: string): string[] {
  const norm = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!norm) return [];
  const out: string[] = [];
  for (const token of norm.split(' ')) {
    if (token.length < 4) continue;
    if (/^\d+$/.test(token)) continue;
    if (SPANISH_LEGAL_STOPWORDS.has(token)) continue;
    out.push(token);
  }
  return out;
}

export interface LegalActCandidate {
  id: number;
  boeId: string;
  title: string;
  department: string | null;
  rank: string | null;
  epigraph: string | null;
  policyArea: string | null;
  sourceUrl: string;
  publishedAt: Date;
  embedding?: number[] | null;
  embeddingModel?: string | null;
}

export interface CommitmentCandidate {
  id: number;
  code: string;
  partySlug: string;
  partyShortName: string;
  policyArea: string;
  actionType: string;
  summary: string;
  verbatimQuote: string;
  pageNumber: number | null;
  embedding?: number[] | null;
  embeddingModel?: string | null;
}

export interface CandidateMatchResult {
  commitmentId: number;
  score: number;
  lexicalScore: number;
  semanticScore: number | null;
  matchSource: 'lexical' | 'pgvector';
  relationType: 'enacts' | 'advances' | 'related';
  matchedTerms: string[];
  rationale: string;
}

export type MatchBoeMode = 'hybrid' | 'lexical' | 'semantic';

export interface HybridScoringParams {
  semanticFloor?: number;
  semanticCeiling?: number;
  semanticStrongThreshold?: number;
  semanticCrossAreaThreshold?: number;
  lexicalWeight?: number;
  semanticWeight?: number;
}

export const DEFAULT_HYBRID_SCORING: Required<HybridScoringParams> = {
  semanticFloor: 0.35,
  semanticCeiling: 0.65,
  semanticStrongThreshold: 0.52,
  semanticCrossAreaThreshold: 0.58,
  lexicalWeight: 0.45,
  semanticWeight: 0.55,
};

export function buildIdfMap(documentsTokens: string[][]): Map<string, number> {
  const df = new Map<string, number>();
  const totalDocs = Math.max(1, documentsTokens.length);
  for (const tokens of documentsTokens) {
    const unique = new Set(tokens);
    for (const t of unique) {
      df.set(t, (df.get(t) ?? 0) + 1);
    }
  }
  const idf = new Map<string, number>();
  for (const [term, count] of df.entries()) {
    idf.set(term, Math.log((totalDocs + 1) / (count + 1)) + 1);
  }
  return idf;
}

function inferRelationType(rank: string | null, score: number): 'enacts' | 'advances' | 'related' {
  if (
    score >= 0.48 &&
    (rank === 'Ley' || rank === 'Ley Orgánica' || rank === 'Real Decreto-ley' || rank === 'Real Decreto Legislativo')
  ) {
    return 'enacts';
  }
  if (score >= 0.36 && (rank === 'Real Decreto' || rank === 'Orden' || rank === 'Acuerdo')) {
    return 'advances';
  }
  return 'related';
}

export function findTopMatchesForAct(
  act: LegalActCandidate,
  commitments: Array<CommitmentCandidate & { tokens: Set<string>; normWeight: number }>,
  idf: Map<string, number>,
  options: {
    minScore?: number;
    maxMatches?: number;
    mode?: MatchBoeMode;
    hybridParams?: HybridScoringParams;
    governmentTerms?: GovernmentTermRecord[];
    includeOpposition?: boolean;
    includeParliamentaryOpposition?: boolean;
  } = {},
): CandidateMatchResult[] {
  const minScore = options.minScore ?? 0.3;
  const maxMatches = options.maxMatches ?? 5;
  const mode: MatchBoeMode = options.mode ?? 'hybrid';
  const hp: Required<HybridScoringParams> = {
    ...DEFAULT_HYBRID_SCORING,
    ...(options.hybridParams ?? {}),
  };

  const actTokens = new Set(tokenizeLegalText(`${act.epigraph ?? ''} ${act.title}`));
  const hasActEmbedding =
    Array.isArray(act.embedding) && act.embedding.length > 0 && Boolean(act.embeddingModel);

  if (actTokens.size < 2 && !(mode !== 'lexical' && hasActEmbedding)) return [];

  let actNormSq = 0;
  for (const t of actTokens) {
    const w = idf.get(t) ?? 2.5;
    actNormSq += w * w;
  }
  const actNorm = Math.sqrt(actNormSq);
  if (actNorm === 0 && !(mode !== 'lexical' && hasActEmbedding)) return [];

  const scored: CandidateMatchResult[] = [];
  const semanticSpan = Math.max(0.05, hp.semanticCeiling - hp.semanticFloor);

  for (const c of commitments) {
    if (options.governmentTerms && options.governmentTerms.length > 0) {
      const eligibility = isPartyEligibleForBoeMatch({
        partySlug: c.partySlug,
        actPublishedAt: act.publishedAt,
        actRank: act.rank,
        terms: options.governmentTerms,
        includeOpposition: options.includeOpposition,
        includeParliamentaryOpposition: options.includeParliamentaryOpposition,
      });
      if (!eligibility.eligible) continue;
    }

    const canUseSemantic =
      mode !== 'lexical' &&
      hasActEmbedding &&
      Array.isArray(c.embedding) &&
      c.embedding.length === act.embedding!.length &&
      Boolean(c.embeddingModel) &&
      c.embeddingModel === act.embeddingModel;

    if (mode === 'semantic' && !canUseSemantic) continue;

    let lexicalCosine = 0;
    const matchedTerms: string[] = [];
    if (actNorm > 0 && c.normWeight > 0) {
      let dot = 0;
      for (const t of actTokens) {
        if (c.tokens.has(t)) {
          const w = idf.get(t) ?? 2.5;
          dot += w * w;
          matchedTerms.push(t);
        }
      }
      if (dot > 0) {
        lexicalCosine = dot / (actNorm * c.normWeight);
      }
    }

    const sameArea =
      Boolean(act.policyArea) &&
      act.policyArea !== 'otros' &&
      act.policyArea === c.policyArea;
    const areaAdjustment = sameArea
      ? 0.12
      : act.policyArea && act.policyArea !== 'otros' && c.policyArea !== 'otros'
        ? -0.06
        : 0;

    const passesLexicalGate =
      matchedTerms.length >= 2 && (sameArea || matchedTerms.length >= 3);

    const semanticRaw = canUseSemantic
      ? Math.max(0, cosineSimilarity(act.embedding, c.embedding))
      : null;
    const semanticNorm =
      semanticRaw !== null ? Math.max(0, Math.min(1, (semanticRaw - hp.semanticFloor) / semanticSpan)) : null;

    const passesSemanticGate =
      semanticRaw !== null &&
      ((sameArea && semanticRaw >= hp.semanticStrongThreshold) ||
        (matchedTerms.length >= 1 && semanticRaw >= hp.semanticStrongThreshold) ||
        semanticRaw >= hp.semanticCrossAreaThreshold);

    let finalScore: number;
    let matchSource: 'lexical' | 'pgvector';

    if (mode === 'semantic') {
      if (!passesSemanticGate || semanticNorm === null) continue;
      finalScore = Math.max(0, Math.min(0.99, semanticNorm + areaAdjustment));
      matchSource = 'pgvector';
    } else if (canUseSemantic && semanticNorm !== null) {
      if (!passesLexicalGate && !passesSemanticGate) continue;
      const combined = hp.lexicalWeight * lexicalCosine + hp.semanticWeight * semanticNorm;
      finalScore = Math.max(0, Math.min(0.99, combined + areaAdjustment));
      matchSource = 'pgvector';
    } else {
      if (!passesLexicalGate) continue;
      finalScore = Math.max(0, Math.min(0.99, lexicalCosine + areaAdjustment));
      matchSource = 'lexical';
    }

    if (finalScore < minScore) continue;

    matchedTerms.sort((a, b) => (idf.get(b) ?? 0) - (idf.get(a) ?? 0));
    const topTerms = matchedTerms.slice(0, 6);
    const relationType = inferRelationType(act.rank, finalScore);

    const rationaleParts: string[] = [];
    if (sameArea) rationaleParts.push(`Área coincidente (${act.policyArea})`);
    if (semanticRaw !== null) {
      rationaleParts.push(`Similitud semántica: ${Math.round(semanticRaw * 100)} %`);
    }
    if (topTerms.length > 0) {
      rationaleParts.push(`Términos clave: ${topTerms.join(', ')}`);
    }

    scored.push({
      commitmentId: c.id,
      score: Math.round(finalScore * 1000) / 1000,
      lexicalScore: Math.round(lexicalCosine * 1000) / 1000,
      semanticScore: semanticRaw !== null ? Math.round(semanticRaw * 1000) / 1000 : null,
      matchSource,
      relationType,
      matchedTerms: topTerms,
      rationale: rationaleParts.join(' · '),
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxMatches);
}

export interface MatchBoeOptions {
  boeId?: string;
  days?: number;
  from?: string;
  to?: string;
  termSlug?: string;
  minScore?: number;
  maxPerAct?: number;
  mode?: MatchBoeMode;
  dryRun?: boolean;
  includeOpposition?: boolean;
  includeParliamentaryOpposition?: boolean;
}

export async function runMatchBoe(options: MatchBoeOptions = {}): Promise<void> {
  const minScore = options.minScore ?? 0.3;
  const maxPerAct = options.maxPerAct ?? 5;
  const mode: MatchBoeMode = options.mode ?? 'hybrid';

  const run = options.dryRun
    ? null
    : (
        await db
          .insert(ingestionRuns)
          .values({
            jobName: 'match-boe',
            sourceSlug: options.boeId ?? options.termSlug ?? `${mode}-v1`,
            status: 'running',
          })
          .returning({ id: ingestionRuns.id })
      )[0];

  let actsProcessed = 0;
  let matchesCreated = 0;

  try {
    const termsRows = await db
      .select()
      .from(governmentTerms)
      .orderBy(desc(governmentTerms.startsAt));

    const terms: GovernmentTermRecord[] = termsRows.map((t) => ({
      slug: t.slug,
      name: t.name,
      legislature: t.legislature,
      status: t.status,
      startsAt: t.startsAt,
      endsAt: t.endsAt,
      governingPartySlugs: t.governingPartySlugs,
    }));

    const selectedTerm = options.termSlug
      ? terms.find((t) => t.slug === options.termSlug) ?? null
      : null;

    if (options.termSlug && !selectedTerm) {
      throw new Error(`Mandato de Gobierno "${options.termSlug}" no encontrado en government_terms`);
    }

    const actConditions: SQL[] = [eq(legalActs.isRelevant, true)];
    if (options.boeId) {
      actConditions.push(eq(legalActs.boeId, options.boeId));
    } else {
      if (selectedTerm) {
        actConditions.push(gte(legalActs.publishedAt, selectedTerm.startsAt));
        if (selectedTerm.endsAt) {
          actConditions.push(lte(legalActs.publishedAt, selectedTerm.endsAt));
        }
      }
      if (options.from && /^\d{4}-\d{2}-\d{2}$/.test(options.from)) {
        actConditions.push(gte(legalActs.publishedAt, new Date(`${options.from}T00:00:00Z`)));
      }
      if (options.to && /^\d{4}-\d{2}-\d{2}$/.test(options.to)) {
        actConditions.push(lte(legalActs.publishedAt, new Date(`${options.to}T23:59:59Z`)));
      }
      if (!selectedTerm && !options.from && !options.to && options.days) {
        const since = new Date(Date.now() - options.days * 86_400_000);
        actConditions.push(gte(legalActs.publishedAt, since));
      }
    }

    const [acts, commitmentRows, existingPairs] = await Promise.all([
      db
        .select()
        .from(legalActs)
        .where(and(...actConditions))
        .orderBy(desc(legalActs.publishedAt)),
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
          embedding: manifestoCommitments.embedding,
          embeddingModel: manifestoCommitments.embeddingModel,
        })
        .from(manifestoCommitments)
        .innerJoin(parties, eq(manifestoCommitments.partyId, parties.id))
        .where(eq(manifestoCommitments.reviewStatus, 'published')),
      db
        .select({
          commitmentId: commitmentLegalMatches.commitmentId,
          legalActId: commitmentLegalMatches.legalActId,
        })
        .from(commitmentLegalMatches),
    ]);

    const existingKeySet = new Set(
      existingPairs.map((p) => `${p.commitmentId}:${p.legalActId}`),
    );

    const tokenLists = commitmentRows.map((c) =>
      tokenizeLegalText(`${c.summary} ${c.verbatimQuote}`),
    );
    const idf = buildIdfMap(tokenLists);

    const preparedCommitments = commitmentRows.map((c, idx) => {
      const tokens = new Set(tokenLists[idx]);
      let normSq = 0;
      for (const t of tokens) {
        const w = idf.get(t) ?? 2.5;
        normSq += w * w;
      }
      return { ...c, tokens, normWeight: Math.sqrt(normSq) };
    });

    const commitmentById = new Map(commitmentRows.map((c) => [c.id, c]));

    const embeddedActsCount = acts.filter((a) => Array.isArray(a.embedding) && a.embedding.length > 0).length;
    const embeddedCommitmentsCount = preparedCommitments.filter(
      (c) => Array.isArray(c.embedding) && c.embedding.length > 0,
    ).length;

    console.log(
      `Cruzando ${acts.length} normas relevantes del BOE (${embeddedActsCount} con embedding) contra ${preparedCommitments.length} compromisos publicados (${embeddedCommitmentsCount} con embedding) [modo=${mode}, minScore=${minScore}, mandatos=${terms.length}, incluirOposicion=${Boolean(options.includeOpposition)}]...`,
    );

    for (const act of acts) {
      actsProcessed += 1;
      const activeTerm = resolveGovernmentTermForDate(act.publishedAt, terms);
      const candidates = findTopMatchesForAct(act, preparedCommitments, idf, {
        minScore,
        maxMatches: maxPerAct,
        mode,
        governmentTerms: terms,
        includeOpposition: options.includeOpposition,
        includeParliamentaryOpposition: options.includeParliamentaryOpposition,
      });

      for (const cand of candidates) {
        const pairKey = `${cand.commitmentId}:${act.id}`;
        if (existingKeySet.has(pairKey)) continue;
        existingKeySet.add(pairKey);

        const c = commitmentById.get(cand.commitmentId);
        if (!c) continue;

        if (options.dryRun) {
          console.log(
            `  [DRY-RUN] ${act.boeId} ↔ ${c.code} (${c.partyShortName}) score=${cand.score} (lex=${cand.lexicalScore}, sem=${cand.semanticScore ?? 'n/a'}) [${cand.matchSource}] :: ${act.title.slice(0, 75)}`,
          );
          matchesCreated += 1;
          continue;
        }

        await db.transaction(async (tx) => {
          const [insertedMatch] = await tx
            .insert(commitmentLegalMatches)
            .values({
              commitmentId: c.id,
              legalActId: act.id,
              relationType: cand.relationType,
              score: cand.score.toFixed(3),
              rationale: cand.rationale,
              matchSource: cand.matchSource,
              reviewStatus: 'pending',
            })
            .returning({ id: commitmentLegalMatches.id });

          await tx.insert(aiReviewQueue).values({
            taskType: 'commitment_match',
            targetTable: 'commitment_legal_matches',
            targetId: insertedMatch.id,
            proposedPayload: {
              boeId: act.boeId,
              boeTitle: act.title,
              boeRank: act.rank,
              boeDepartment: act.department,
              boeSourceUrl: act.sourceUrl,
              boePublishedAt: act.publishedAt.toISOString(),
              governmentTermSlug: activeTerm?.slug ?? null,
              governmentTermName: activeTerm?.name ?? null,
              code: c.code,
              partySlug: c.partySlug,
              partyShortName: c.partyShortName,
              policyArea: c.policyArea,
              actionType: c.actionType,
              summary: c.summary,
              verbatimQuote: c.verbatimQuote,
              pageNumber: c.pageNumber,
              relationType: cand.relationType,
              rationale: cand.rationale,
              matchedTerms: cand.matchedTerms,
              matchSource: cand.matchSource,
              lexicalScore: cand.lexicalScore,
              semanticScore: cand.semanticScore,
            },
            evidenceCitations: [
              {
                boeId: act.boeId,
                sourceUrl: act.sourceUrl,
                pdfUrl: act.pdfUrl,
              },
            ],
            provider: cand.matchSource === 'pgvector' ? 'pgvector' : 'deterministic',
            model:
              cand.matchSource === 'pgvector'
                ? `hybrid+${act.embeddingModel ?? 'pgvector'}`
                : 'tfidf-legal-v1',
            confidence: cand.score.toFixed(3),
            status: 'pending',
          });
        });

        matchesCreated += 1;
      }
    }

    if (run) {
      await db
        .update(ingestionRuns)
        .set({
          status: 'succeeded',
          itemsProcessed: actsProcessed,
          itemsCreated: matchesCreated,
          finishedAt: new Date(),
        })
        .where(eq(ingestionRuns.id, run.id));
    }

    console.log(
      options.dryRun
        ? `Simulación (--dry-run) completada: ${actsProcessed} normas analizadas, ${matchesCreated} candidatos nuevos detectados.`
        : `Cruce completado: ${actsProcessed} normas analizadas, ${matchesCreated} candidatos enviados a ai_review_queue.`,
    );
  } catch (err) {
    if (run) {
      await db
        .update(ingestionRuns)
        .set({
          status: 'failed',
          itemsProcessed: actsProcessed,
          itemsCreated: matchesCreated,
          errorMessage: err instanceof Error ? err.message : String(err),
          finishedAt: new Date(),
        })
        .where(eq(ingestionRuns.id, run.id));
    }
    throw err;
  }
}
