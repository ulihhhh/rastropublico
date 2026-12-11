// Validadores y cálculo de indicadores objetivos de contratación pública y subvenciones (Fase 3).

export interface ProcurementFilters {
  feedKind?: 'licitacion' | 'contrato_menor';
  statusCode?: string;
  contractType?: string;
  procedureType?: string;
  policyArea?: string;
  grantingLevel?: string;
  isUte?: boolean;
  isMrr?: boolean;
  onlyModified?: boolean;
  onlySingleBidder?: boolean;
  minAmount?: number;
  q?: string;
  limit: number;
  offset: number;
}

export function parseProcurementFilters(
  query: Record<string, string | undefined>,
): ProcurementFilters {
  const feedRaw = query.feedKind?.trim().toLowerCase();
  const feedKind =
    feedRaw === 'licitacion' || feedRaw === 'contrato_menor' ? feedRaw : undefined;

  const clean = (v?: string) => (v && v !== 'all' && v.trim() ? v.trim() : undefined);
  const minAmountRaw = query.minAmount ? Number(query.minAmount) : NaN;
  const limitRaw = Number(query.limit ?? 30);
  const offsetRaw = Number(query.offset ?? 0);

  return {
    feedKind,
    statusCode: clean(query.statusCode),
    contractType: clean(query.contractType),
    procedureType: clean(query.procedureType),
    policyArea: clean(query.policyArea),
    grantingLevel: clean(query.grantingLevel),
    isUte: query.isUte === 'true' ? true : undefined,
    isMrr: query.isMrr === 'true' ? true : undefined,
    onlyModified: query.onlyModified === 'true' ? true : undefined,
    onlySingleBidder: query.onlySingleBidder === 'true' ? true : undefined,
    minAmount: Number.isFinite(minAmountRaw) && minAmountRaw > 0 ? minAmountRaw : undefined,
    q: query.q?.trim() || undefined,
    limit: Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.trunc(limitRaw)), 100) : 30,
    offset: Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0,
  };
}

export interface ContractMetricRow {
  feedKind: string;
  contractingBodyName: string;
  awardeeName: string | null;
  awardeeTaxId: string | null;
  awardAmountEur: number | null;
  finalAmountEur: number | null;
  overrunPct: number | null;
  offersReceived: number | null;
  modificationsCount: number;
}

export function summarizeProcurementMetrics(contracts: ContractMetricRow[]) {
  const totalContracts = contracts.length;
  let totalAwardedEur = 0;
  let modifiedCount = 0;
  const overruns: number[] = [];
  let offersKnown = 0;
  let singleBidderCount = 0;

  const byAwardee = new Map<
    string,
    { name: string; taxId: string | null; count: number; totalEur: number }
  >();
  const minorPairs = new Map<
    string,
    { body: string; awardee: string; taxId: string | null; count: number; totalEur: number }
  >();

  for (const c of contracts) {
    const effAmount = c.finalAmountEur ?? c.awardAmountEur ?? 0;
    if (effAmount > 0) totalAwardedEur += effAmount;

    if (c.awardeeName) {
      const key = c.awardeeTaxId ?? c.awardeeName.trim().toLowerCase();
      const entry = byAwardee.get(key) ?? {
        name: c.awardeeName,
        taxId: c.awardeeTaxId,
        count: 0,
        totalEur: 0,
      };
      entry.count += 1;
      entry.totalEur += effAmount;
      byAwardee.set(key, entry);

      if (c.feedKind === 'contrato_menor') {
        const pairKey = `${c.contractingBodyName.trim().toLowerCase()}||${key}`;
        const p = minorPairs.get(pairKey) ?? {
          body: c.contractingBodyName,
          awardee: c.awardeeName,
          taxId: c.awardeeTaxId,
          count: 0,
          totalEur: 0,
        };
        p.count += 1;
        p.totalEur += effAmount;
        minorPairs.set(pairKey, p);
      }
    }

    if (c.modificationsCount > 0 || (c.overrunPct !== null && c.overrunPct > 0)) {
      modifiedCount += 1;
    }
    if (c.overrunPct !== null && c.overrunPct > 0) overruns.push(c.overrunPct);
    if (c.offersReceived !== null && c.offersReceived > 0) {
      offersKnown += 1;
      if (c.offersReceived === 1) singleBidderCount += 1;
    }
  }

  let hhi = 0;
  const topAwardees = Array.from(byAwardee.entries())
    .map(([key, v]) => {
      const sharePct = totalAwardedEur > 0 ? (v.totalEur / totalAwardedEur) * 100 : 0;
      hhi += sharePct * sharePct;
      return {
        key,
        awardeeName: v.name,
        awardeeTaxId: v.taxId,
        contractsCount: v.count,
        totalAmountEur: Number(v.totalEur.toFixed(2)),
        sharePct: Number(sharePct.toFixed(2)),
      };
    })
    .sort((a, b) => b.totalAmountEur - a.totalAmountEur)
    .slice(0, 10);

  const minorRecurrenceFlags = Array.from(minorPairs.values())
    .filter((p) => p.count >= 3)
    .map((p) => ({
      contractingBodyName: p.body,
      awardeeName: p.awardee,
      awardeeTaxId: p.taxId,
      minorContractsCount: p.count,
      totalMinorAmountEur: Number(p.totalEur.toFixed(2)),
    }))
    .sort((a, b) => b.minorContractsCount - a.minorContractsCount || b.totalMinorAmountEur - a.totalMinorAmountEur)
    .slice(0, 15);

  return {
    totalContracts,
    totalAwardedEur: Number(totalAwardedEur.toFixed(2)),
    hhiConcentration: Number(hhi.toFixed(1)),
    topAwardees,
    modifiedContractsCount: modifiedCount,
    modifiedContractsPct:
      totalContracts > 0 ? Number(((modifiedCount / totalContracts) * 100).toFixed(1)) : 0,
    avgOverrunPct:
      overruns.length > 0
        ? Number((overruns.reduce((a, b) => a + b, 0) / overruns.length).toFixed(2))
        : null,
    singleBidderCount,
    singleBidderPct:
      offersKnown > 0 ? Number(((singleBidderCount / offersKnown) * 100).toFixed(1)) : null,
    minorRecurrenceFlags,
  };
}
