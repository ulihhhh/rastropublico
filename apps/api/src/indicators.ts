// Validadores y cálculo de resúmenes de series para la Fase 1.7 (Indicadores del País).

export interface ObservationUpsertInput {
  periodKey: string;
  periodStart: Date;
  periodEnd: Date;
  value: number;
  isProvisional: boolean;
  sourceUrl?: string;
  notes?: string;
}

export const BASELINE_29N_CUTOFF = new Date('2026-11-29T23:59:59.999Z');

export function parseIndicatorPeriodKey(
  periodKey: string,
): { periodStart: Date; periodEnd: Date } | null {
  const clean = periodKey.trim();
  const yearMatch = /^(\d{4})$/.exec(clean);
  if (yearMatch) {
    const y = Number(yearMatch[1]);
    return {
      periodStart: new Date(Date.UTC(y, 0, 1, 0, 0, 0)),
      periodEnd: new Date(Date.UTC(y, 11, 31, 23, 59, 59)),
    };
  }
  const quarterMatch = /^(\d{4})-Q([1-4])$/.exec(clean);
  if (quarterMatch) {
    const y = Number(quarterMatch[1]);
    const q = Number(quarterMatch[2]);
    const startMonth = (q - 1) * 3;
    return {
      periodStart: new Date(Date.UTC(y, startMonth, 1, 0, 0, 0)),
      periodEnd: new Date(Date.UTC(y, startMonth + 3, 0, 23, 59, 59)),
    };
  }
  const monthMatch = /^(\d{4})-(\d{2})$/.exec(clean);
  if (monthMatch) {
    const y = Number(monthMatch[1]);
    const m = Number(monthMatch[2]);
    if (m < 1 || m > 12) return null;
    return {
      periodStart: new Date(Date.UTC(y, m - 1, 1, 0, 0, 0)),
      periodEnd: new Date(Date.UTC(y, m, 0, 23, 59, 59)),
    };
  }
  const dayMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (dayMatch) {
    const y = Number(dayMatch[1]);
    const m = Number(dayMatch[2]);
    const d = Number(dayMatch[3]);
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    return {
      periodStart: new Date(Date.UTC(y, m - 1, d, 0, 0, 0)),
      periodEnd: new Date(Date.UTC(y, m - 1, d, 23, 59, 59)),
    };
  }
  return null;
}

export function previousYearKey(periodKey: string): string | null {
  const m = /^(\d{4})(.*)$/.exec(periodKey.trim());
  if (!m) return null;
  return `${Number(m[1]) - 1}${m[2]}`;
}

export function validateObservationUpsertBody(
  body: unknown,
): { ok: true; value: ObservationUpsertInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'El cuerpo debe ser un objeto JSON' };
  }
  const raw = body as Record<string, unknown>;
  const periodKey = typeof raw.periodKey === 'string' ? raw.periodKey.trim() : '';
  const bounds = parseIndicatorPeriodKey(periodKey);
  if (!bounds) {
    return {
      ok: false,
      error: 'periodKey debe seguir el formato YYYY, YYYY-Q1..Q4, YYYY-MM o YYYY-MM-DD',
    };
  }

  const numVal = typeof raw.value === 'number' ? raw.value : Number(raw.value);
  if (!Number.isFinite(numVal)) {
    return { ok: false, error: 'value debe ser un número válido' };
  }

  let sourceUrl: string | undefined;
  if (typeof raw.sourceUrl === 'string' && raw.sourceUrl.trim()) {
    try {
      const u = new URL(raw.sourceUrl.trim());
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        return { ok: false, error: 'sourceUrl debe ser una URL http(s) válida' };
      }
      sourceUrl = u.toString();
    } catch {
      return { ok: false, error: 'sourceUrl debe ser una URL http(s) válida' };
    }
  }

  const notes =
    typeof raw.notes === 'string' && raw.notes.trim()
      ? raw.notes.trim().slice(0, 400)
      : undefined;

  return {
    ok: true,
    value: {
      periodKey,
      periodStart: bounds.periodStart,
      periodEnd: bounds.periodEnd,
      value: Number(numVal.toFixed(4)),
      isProvisional: raw.isProvisional === true,
      sourceUrl,
      notes,
    },
  };
}

export interface SeriesPointLite {
  periodKey: string;
  periodStart: Date;
  periodEnd: Date;
  value: number;
  yoyChange: number | null;
  isProvisional: boolean;
  sourceUrl: string | null;
  notes: string | null;
}

export function summarizeIndicatorSeries(points: SeriesPointLite[]) {
  if (points.length === 0) {
    return {
      latest: null,
      previous: null,
      baseline29n: null,
      deltaFromBaseline: null,
      sparkline: [] as Array<{ periodKey: string; periodStart: string; value: number }>,
    };
  }
  const latest = points[points.length - 1];
  const previous = points.length >= 2 ? points[points.length - 2] : null;
  const baselineCandidates = points.filter(
    (p) => p.periodStart.getTime() <= BASELINE_29N_CUTOFF.getTime(),
  );
  const baseline29n =
    baselineCandidates.length > 0 ? baselineCandidates[baselineCandidates.length - 1] : null;
  const deltaFromBaseline =
    baseline29n !== null ? Number((latest.value - baseline29n.value).toFixed(4)) : null;

  return {
    latest,
    previous: previous ? { periodKey: previous.periodKey, value: previous.value } : null,
    baseline29n: baseline29n ? { periodKey: baseline29n.periodKey, value: baseline29n.value } : null,
    deltaFromBaseline,
    sparkline: points.slice(-24).map((p) => ({
      periodKey: p.periodKey,
      periodStart: p.periodStart.toISOString(),
      value: p.value,
    })),
  };
}
