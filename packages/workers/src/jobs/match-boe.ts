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
}

export interface CandidateMatchResult {
  commitmentId: number;
  score: number;
  relationType: 'enacts' | 'advances' | 'related';
  matchedTerms: string[];
  rationale: string;
}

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
    governmentTerms?: GovernmentTermRecord[];
    includeOpposition?: boolean;
    includeParliamentaryOpposition?: boolean;
  } = {},
): CandidateMatchResult[] {
  const minScore = options.minScore ?? 0.3;
  const maxMatches = options.maxMatches ?? 5;

  const actTokens = new Set(tokenizeLegalText(`${act.epigraph ?? ''} ${act.title}`));
  if (actTokens.size < 2) return [];

  let actNormSq = 0;
  for (const t of actTokens) {
    const w = idf.get(t) ?? 2.5;
    actNormSq += w * w;
  }
  const actNorm = Math.sqrt(actNormSq);
  if (actNorm === 0) return [];

  const scored: CandidateMatchResult[] = [];

  for (const c of commitments) {
    if (c.normWeight === 0) continue;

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

    let dot = 0;
    const matchedTerms: string[] = [];
    for (const t of actTokens) {
      if (c.tokens.has(t)) {
        const w = idf.get(t) ?? 2.5;
        dot += w * w;
        matchedTerms.push(t);
      }
    }

    if (matchedTerms.length < 2) continue;

    const cosine = dot / (actNorm * c.normWeight);
    const sameArea =
      Boolean(act.policyArea) &&
      act.policyArea !== 'otros' &&
      act.policyArea === c.policyArea;
    const areaAdjustment = sameArea
      ? 0.12
      : act.policyArea && act.policyArea !== 'otros' && c.policyArea !== 'otros'
        ? -0.06
        : 0;

    // Require either strong lexical similarity or 3+ shared domain terms
    if (!sameArea && matchedTerms.length < 3) continue;

    const finalScore = Math.max(0, Math.min(0.99, cosine + areaAdjustment));
    if (finalScore < minScore) continue;

    matchedTerms.sort((a, b) => (idf.get(b) ?? 0) - (idf.get(a) ?? 0));
    const topTerms = matchedTerms.slice(0, 6);
    const relationType = inferRelationType(act.rank, finalScore);

    const rationaleParts: string[] = [];
    if (sameArea) rationaleParts.push(`Área coincidente (${act.policyArea})`);
    rationaleParts.push(`Términos clave: ${topTerms.join(', ')}`);

    scored.push({
      commitmentId: c.id,
      score: Math.round(finalScore * 1000) / 1000,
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
  includeOpposition?: boolean;
  includeParliamentaryOpposition?: boolean;
}

export async function runMatchBoe(options: MatchBoeOptions = {}): Promise<void> {
  const minScore = options.minScore ?? 0.3;
  const maxPerAct = options.maxPerAct ?? 5;

  const [run] = await db
    .insert(ingestionRuns)
    .values({
      jobName: 'match-boe',
      sourceSlug: options.boeId ?? options.termSlug ?? 'tfidf-legal-v1',
      status: 'running',
    })
    .returning({ id: ingestionRuns.id });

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

    console.log(
      `Cruzando ${acts.length} normas relevantes del BOE contra ${preparedCommitments.length} compromisos publicados (minScore=${minScore}, mandatos=${terms.length}, incluirOposicion=${Boolean(options.includeOpposition)})...`,
    );

    for (const act of acts) {
      actsProcessed += 1;
      const activeTerm = resolveGovernmentTermForDate(act.publishedAt, terms);
      const candidates = findTopMatchesForAct(act, preparedCommitments, idf, {
        minScore,
        maxMatches: maxPerAct,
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

        await db.transaction(async (tx) => {
          const [insertedMatch] = await tx
            .insert(commitmentLegalMatches)
            .values({
              commitmentId: c.id,
              legalActId: act.id,
              relationType: cand.relationType,
              score: cand.score.toFixed(3),
              rationale: cand.rationale,
              matchSource: 'lexical',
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
            },
            evidenceCitations: [
              {
                boeId: act.boeId,
                sourceUrl: act.sourceUrl,
                pdfUrl: act.pdfUrl,
              },
            ],
            provider: 'deterministic',
            model: 'tfidf-legal-v1',
            confidence: cand.score.toFixed(3),
            status: 'pending',
          });
        });

        matchesCreated += 1;
      }
    }

    await db
      .update(ingestionRuns)
      .set({
        status: 'succeeded',
        itemsProcessed: actsProcessed,
        itemsCreated: matchesCreated,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));

    console.log(
      `Cruce completado: ${actsProcessed} normas analizadas, ${matchesCreated} candidatos enviados a ai_review_queue.`,
    );
  } catch (err) {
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
    throw err;
  }
}
