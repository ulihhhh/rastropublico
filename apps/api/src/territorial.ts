// Validadores y agregadores puros para Fase 5 (Eje Estado ↔ CCAA y coyuntura CIS).

export interface TerritorialFilters {
  ccaa?: string;
  caseKind?: string;
  status?: string;
  onlySuspended?: boolean;
  q?: string;
  limit: number;
  offset: number;
}

export function parseTerritorialFilters(
  query: Record<string, string | undefined>,
): TerritorialFilters {
  const clean = (v?: string) => (v && v !== 'all' && v.trim() ? v.trim() : undefined);
  const limitRaw = Number(query.limit ?? 40);
  const offsetRaw = Number(query.offset ?? 0);

  return {
    ccaa: clean(query.ccaa),
    caseKind: clean(query.caseKind),
    status: clean(query.status),
    onlySuspended: query.onlySuspended === 'true' ? true : undefined,
    q: query.q?.trim() || undefined,
    limit: Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.trunc(limitRaw)), 100) : 40,
    offset: Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0,
  };
}

export function summarizeCasesByCcaa(
  rows: Array<{
    autonomousCommunity: string | null;
    suspensionApplied: boolean;
    caseKind: string;
  }>,
) {
  const acc = new Map<
    string,
    { ccaa: string; total: number; suspended: number; recursos: number; conflictos: number }
  >();

  for (const r of rows) {
    const key = r.autonomousCommunity ?? 'Ámbito estatal / sin CCAA';
    const entry = acc.get(key) ?? {
      ccaa: key,
      total: 0,
      suspended: 0,
      recursos: 0,
      conflictos: 0,
    };
    entry.total += 1;
    if (r.suspensionApplied) entry.suspended += 1;
    if (r.caseKind === 'recurso_inconstitucionalidad') entry.recursos += 1;
    if (r.caseKind === 'conflicto_competencias') entry.conflictos += 1;
    acc.set(key, entry);
  }

  return Array.from(acc.values()).sort((a, b) => b.total - a.total || a.ccaa.localeCompare(b.ccaa));
}
