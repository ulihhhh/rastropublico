export interface GovernmentTermRecord {
  slug: string;
  name: string;
  legislature: string;
  status: string; // outgoing | active | historical | pending_investiture
  startsAt: Date;
  endsAt: Date | null;
  governingPartySlugs: string[];
}

export const PARLIAMENTARY_RANKS = new Set(['Ley', 'Ley Orgánica']);

export function resolveGovernmentTermForDate(
  date: Date,
  terms: GovernmentTermRecord[],
): GovernmentTermRecord | null {
  const ts = date.getTime();
  // Prefer the most recent term whose [startsAt, endsAt] covers the date
  const sorted = [...terms].sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime());
  for (const term of sorted) {
    const startTs = term.startsAt.getTime();
    const endTs = term.endsAt ? term.endsAt.getTime() : Number.POSITIVE_INFINITY;
    if (ts >= startTs && ts <= endTs) {
      return term;
    }
  }
  return null;
}

export function isPartyEligibleForBoeMatch(input: {
  partySlug: string;
  actPublishedAt: Date;
  actRank: string | null;
  terms: GovernmentTermRecord[];
  includeOpposition?: boolean;
  includeParliamentaryOpposition?: boolean;
}): { eligible: boolean; term: GovernmentTermRecord | null; reason: string } {
  const term = resolveGovernmentTermForDate(input.actPublishedAt, input.terms);

  if (input.includeOpposition) {
    return { eligible: true, term, reason: 'Modo oposición incluido explícitamente' };
  }

  if (!term) {
    return {
      eligible: false,
      term: null,
      reason: 'Sin mandato de Gobierno registrado para la fecha del BOE',
    };
  }

  if (term.governingPartySlugs.includes(input.partySlug)) {
    return {
      eligible: true,
      term,
      reason: `Partido en el Gobierno activo (${term.name})`,
    };
  }

  if (
    input.includeParliamentaryOpposition &&
    input.actRank &&
    PARLIAMENTARY_RANKS.has(input.actRank)
  ) {
    return {
      eligible: true,
      term,
      reason: `Norma de rango parlamentario (${input.actRank}) con oposición habilitada`,
    };
  }

  return {
    eligible: false,
    term,
    reason: `Partido fuera del Gobierno activo en la fecha (${term.name})`,
  };
}
