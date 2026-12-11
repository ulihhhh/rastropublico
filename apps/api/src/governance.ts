// Validadores y agregadores puros para Fase 4 (Cuentas públicas, SEPI/IBEX/CNMV, TCU/AIReF, OCI).

export interface GovernanceFilters {
  holder?: string;
  organism?: string;
  scope?: string;
  decisionType?: string;
  filingKind?: string;
  ticker?: string;
  onlyIbex?: boolean;
  onlyMajority?: boolean;
  onlyIrregularities?: boolean;
  onlyRevolvingDoor?: boolean;
  q?: string;
  limit: number;
  offset: number;
}

export function parseGovernanceFilters(
  query: Record<string, string | undefined>,
): GovernanceFilters {
  const clean = (v?: string) => (v && v !== 'all' && v.trim() ? v.trim() : undefined);
  const limitRaw = Number(query.limit ?? 40);
  const offsetRaw = Number(query.offset ?? 0);

  return {
    holder: clean(query.holder),
    organism: clean(query.organism),
    scope: clean(query.scope),
    decisionType: clean(query.decisionType),
    filingKind: clean(query.filingKind),
    ticker: clean(query.ticker)?.toUpperCase(),
    onlyIbex: query.onlyIbex === 'true' ? true : undefined,
    onlyMajority: query.onlyMajority === 'true' ? true : undefined,
    onlyIrregularities: query.onlyIrregularities === 'true' ? true : undefined,
    onlyRevolvingDoor: query.onlyRevolvingDoor === 'true' ? true : undefined,
    q: query.q?.trim() || undefined,
    limit: Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.trunc(limitRaw)), 100) : 40,
    offset: Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0,
  };
}

export function summarizeShareholdingsByHolder(
  rows: Array<{
    holderSlug: string;
    holderName: string;
    ownershipPct: number;
    isMajorityControl: boolean;
    isIbex35: boolean;
  }>,
) {
  const acc = new Map<
    string,
    {
      holderSlug: string;
      holderName: string;
      companiesCount: number;
      majorityCount: number;
      ibexCount: number;
      avgOwnershipPct: number;
      sumPct: number;
    }
  >();

  for (const r of rows) {
    const entry = acc.get(r.holderSlug) ?? {
      holderSlug: r.holderSlug,
      holderName: r.holderName,
      companiesCount: 0,
      majorityCount: 0,
      ibexCount: 0,
      avgOwnershipPct: 0,
      sumPct: 0,
    };
    entry.companiesCount += 1;
    if (r.isMajorityControl) entry.majorityCount += 1;
    if (r.isIbex35) entry.ibexCount += 1;
    entry.sumPct += r.ownershipPct;
    acc.set(r.holderSlug, entry);
  }

  return Array.from(acc.values())
    .map((e) => ({
      holderSlug: e.holderSlug,
      holderName: e.holderName,
      companiesCount: e.companiesCount,
      majorityCount: e.majorityCount,
      ibexCount: e.ibexCount,
      avgOwnershipPct: Number((e.sumPct / Math.max(1, e.companiesCount)).toFixed(1)),
    }))
    .sort((a, b) => b.companiesCount - a.companiesCount || a.holderSlug.localeCompare(b.holderSlug));
}
