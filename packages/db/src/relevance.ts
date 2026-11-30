export type ImportanceLevel = 'high' | 'medium' | 'low';

export interface RelevanceMeta {
  reasons: string[];
  source: 'heuristic' | 'ai' | 'manual';
}

export interface RelevanceInput {
  actionType: string;
  policyArea?: string;
  summary: string;
  verbatimQuote: string;
  confidence?: number | string | null;
}

export interface RelevanceResult {
  relevanceScore: number;
  importanceLevel: ImportanceLevel;
  relevanceMeta: RelevanceMeta;
}

const ACTION_BASE_SCORE: Record<string, number> = {
  new_law: 58,
  tax_change: 56,
  repeal: 54,
  budget: 52,
  territorial: 50,
  reform: 48,
  institutional: 40,
  other: 32,
};

const ACTION_LABELS: Record<string, string> = {
  new_law: 'Propuesta con rango de ley',
  tax_change: 'Impacto fiscal directo',
  repeal: 'Derogación normativa',
  budget: 'Compromiso presupuestario',
  territorial: 'Alcance competencial o territorial',
  reform: 'Reforma normativa o estructural',
};

const QUANTITATIVE_REGEX =
  /(\b\d+(?:[.,]\d+)?\s*(?:%|por ciento|millones|mil millones|euros|€|viviendas|plazas|horas|dias|días|meses|años|anos|puntos|pib|smi)\b|\b(?:100\.000|50\.000|20\.000|10\.000|120\.000|cien días|100 días)\b)/i;

const TIMELINE_REGEX =
  /(\b(?:en|antes de|durante|plazo de|horizonte)\s+(?:los\s+primeros\s+)?(?:\d+|cien|seis|tres|dos|un)\s+(?:días|dias|meses|años|anos)\b|\b202[7-9]\b|\b203\d\b|\bprimera legislatura\b|\bprimer año\b|\bprimer semestre\b)/i;

const LEGAL_OR_FISCAL_REF_REGEX =
  /(\bconstitución\b|\bconstitucio\b|\bartículo\s+\d+|\barticle\s+\d+|\bcódigo penal\b|\bcodi penal\b|\bestatuto\b|\bestatut\b|\blofca\b|\bconcierto económico\b|\bconcert econòmic\b|\birpf\b|\biva\b|\bimpuesto\s+de\s+sociedades\b|\bsucesiones\b|\bpatrimonio\b|\bsmi\b|\bsalario mínimo\b|\bcgpj\b|\bley\s+(?:orgánica|de|del|general|estatal)\b|\bllei\s+d|\breal decreto\b|\bseguridad social\b|\bfondo\s+de\s+reserva\b|\bfla\b)/i;

const DIRECT_ACTION_VERB_REGEX =
  /^(aprobar|crear|suprimir|derogar|eliminar|blindar|reducir|bajar|subir|aumentar|establecer|garantizar|construir|limitar|prohibir|reformar|modificar|ampliar|recuperar|movilizar|duplicar|triplicar|destinar|exigir|transferir|implantar|instaurar)\b/i;

const VAGUE_LEAD_REGEX =
  /^(impulsar|promover|fomentar|favorecer|estudiar|analizar|valorar|avanzar|trabajar|potenciar|apoyar|defender|reforzar|colaborar|dialogar)\b/i;

export function importanceFromScore(score: number): ImportanceLevel {
  if (score >= 70) return 'high';
  if (score >= 45) return 'medium';
  return 'low';
}

export function defaultScoreForImportance(level: ImportanceLevel): number {
  if (level === 'high') return 80;
  if (level === 'medium') return 55;
  return 30;
}

export function scoreCommitmentRelevance(input: RelevanceInput): RelevanceResult {
  const combined = `${input.summary} ${input.verbatimQuote}`.trim();
  const reasons: string[] = [];

  let score = ACTION_BASE_SCORE[input.actionType] ?? 36;
  if (ACTION_LABELS[input.actionType]) {
    reasons.push(ACTION_LABELS[input.actionType]);
  }

  const hasQuantity = QUANTITATIVE_REGEX.test(combined);
  if (hasQuantity) {
    score += 16;
    reasons.push('Incluye cifra o dotación cuantificable');
  }

  const hasLegalRef = LEGAL_OR_FISCAL_REF_REGEX.test(combined);
  if (hasLegalRef) {
    score += 12;
    reasons.push('Cita norma, tributo o marco legal concreto');
  }

  const hasTimeline = TIMELINE_REGEX.test(combined);
  if (hasTimeline) {
    score += 10;
    reasons.push('Fija plazo o calendario verificable');
  }

  const summaryTrimmed = input.summary.trim();
  if (DIRECT_ACTION_VERB_REGEX.test(summaryTrimmed)) {
    score += 6;
    reasons.push('Acción directa verificable');
  } else if (VAGUE_LEAD_REGEX.test(summaryTrimmed) && !hasQuantity && !hasLegalRef) {
    score -= 12;
    reasons.push('Formulación general o declarativa');
  }

  const confNum =
    typeof input.confidence === 'number'
      ? input.confidence
      : typeof input.confidence === 'string' && input.confidence.trim() !== ''
        ? Number(input.confidence)
        : null;

  if (confNum !== null && Number.isFinite(confNum)) {
    if (confNum >= 0.9) {
      score += 6;
    } else if (confNum < 0.75) {
      score -= 8;
      reasons.push('Confianza de extracción baja');
    }
  }

  const clamped = Math.max(10, Math.min(100, Math.round(score)));
  const importanceLevel = importanceFromScore(clamped);

  if (reasons.length === 0) {
    reasons.push('Evaluación heurística base');
  }

  return {
    relevanceScore: clamped,
    importanceLevel,
    relevanceMeta: {
      reasons,
      source: 'heuristic',
    },
  };
}
