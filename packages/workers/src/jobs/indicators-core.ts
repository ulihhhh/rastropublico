// Núcleo determinista y sin red de la Fase 1.7 (coste 0 €):
// parseo de periodos, respuestas JSON de INE Tempus3 y Eurostat JSON-stat 2.0,
// cálculo de prima de riesgo (ES - DE en pb) y cálculo de deltas (interanual y desde línea base 29-N).

export interface NormalizedObservation {
  periodKey: string;
  periodStart: Date;
  periodEnd: Date;
  value: number;
  isProvisional: boolean;
  sourceUrl: string;
  notes?: string | null;
}

export const BASELINE_29N_ISO = '2026-11-29T23:59:59.999Z';

/** Convierte una clave canónica (`2026`, `2026-Q3`, `2026-11`, `2026-11-29`) en rango UTC exacto. */
export function parsePeriodKeyBounds(periodKey: string): { periodStart: Date; periodEnd: Date } | null {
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
    return {
      periodStart: new Date(Date.UTC(y, m - 1, d, 0, 0, 0)),
      periodEnd: new Date(Date.UTC(y, m - 1, d, 23, 59, 59)),
    };
  }
  return null;
}

/**
 * Parsea la respuesta JSON de INE Tempus3 (`DATOS_SERIE/<COD>`).
 * Códigos `FK_Periodo` estándar en Tempus3:
 * - Mensuales: 1..12 (enero..diciembre)
 * - Trimestrales: 19=Q1, 20=Q2, 21=Q3, 22=Q4
 * - Anuales: 28
 */
export function parseIneSeriesJson(
  raw: unknown,
  sourceUrl: string,
): NormalizedObservation[] {
  if (!raw || typeof raw !== 'object') return [];
  const data = (raw as { Data?: unknown }).Data;
  if (!Array.isArray(data)) return [];

  const out: NormalizedObservation[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const row = item as {
      Anyo?: number;
      FK_Periodo?: number;
      FK_TipoDato?: number;
      Valor?: number | null;
      Secreto?: boolean;
    };
    if (row.Secreto || typeof row.Valor !== 'number' || !Number.isFinite(row.Valor)) continue;
    if (typeof row.Anyo !== 'number' || typeof row.FK_Periodo !== 'number') continue;

    let periodKey: string | null = null;
    if (row.FK_Periodo >= 1 && row.FK_Periodo <= 12) {
      periodKey = `${row.Anyo}-${String(row.FK_Periodo).padStart(2, '0')}`;
    } else if (row.FK_Periodo >= 19 && row.FK_Periodo <= 22) {
      periodKey = `${row.Anyo}-Q${row.FK_Periodo - 18}`;
    } else if (row.FK_Periodo === 28) {
      periodKey = String(row.Anyo);
    }
    if (!periodKey) continue;
    const bounds = parsePeriodKeyBounds(periodKey);
    if (!bounds) continue;

    out.push({
      periodKey,
      periodStart: bounds.periodStart,
      periodEnd: bounds.periodEnd,
      value: Number(row.Valor.toFixed(4)),
      isProvisional: row.FK_TipoDato === 2 || row.FK_TipoDato === 3,
      sourceUrl,
    });
  }
  return out.sort((a, b) => a.periodStart.getTime() - b.periodStart.getTime());
}

/**
 * Parsea un dataset JSON-stat 2.0 de Eurostat para una sola serie (`geo=ES` fijo).
 */
export function parseEurostatSingleSeriesJson(
  raw: unknown,
  sourceUrl: string,
): NormalizedObservation[] {
  if (!raw || typeof raw !== 'object') return [];
  const obj = raw as {
    value?: Record<string, number>;
    dimension?: {
      time?: { category?: { index?: Record<string, number> } };
    };
  };
  const timeIndex = obj.dimension?.time?.category?.index;
  const values = obj.value;
  if (!timeIndex || !values) return [];

  const out: NormalizedObservation[] = [];
  for (const [periodKey, idx] of Object.entries(timeIndex)) {
    const val = values[String(idx)];
    if (typeof val !== 'number' || !Number.isFinite(val)) continue;
    const bounds = parsePeriodKeyBounds(periodKey);
    if (!bounds) continue;
    out.push({
      periodKey,
      periodStart: bounds.periodStart,
      periodEnd: bounds.periodEnd,
      value: Number(val.toFixed(4)),
      isProvisional: false,
      sourceUrl,
    });
  }
  return out.sort((a, b) => a.periodStart.getTime() - b.periodStart.getTime());
}

/**
 * Parsea `irt_lt_mcby_m?geo=ES&geo=DE` (JSON-stat 2.0) y calcula la prima de riesgo mensual
 * en puntos básicos: `(rendimiento_ES - rendimiento_DE) * 100`.
 */
export function parseEurostatRiskPremiumJson(
  raw: unknown,
  sourceUrl: string,
): NormalizedObservation[] {
  if (!raw || typeof raw !== 'object') return [];
  const obj = raw as {
    id?: string[];
    size?: number[];
    value?: Record<string, number>;
    dimension?: {
      geo?: { category?: { index?: Record<string, number> } };
      time?: { category?: { index?: Record<string, number> } };
    };
  };
  const ids = obj.id;
  const sizes = obj.size;
  const geoIdx = obj.dimension?.geo?.category?.index;
  const timeIdx = obj.dimension?.time?.category?.index;
  const values = obj.value;
  if (!ids || !sizes || !geoIdx || !timeIdx || !values) return [];
  if (geoIdx.ES === undefined || geoIdx.DE === undefined) return [];

  const geoPos = ids.indexOf('geo');
  const timePos = ids.indexOf('time');
  if (geoPos < 0 || timePos < 0) return [];

  // Strides del tensor JSON-stat (row-major)
  const strides = new Array<number>(sizes.length).fill(1);
  for (let i = sizes.length - 2; i >= 0; i -= 1) {
    strides[i] = strides[i + 1] * sizes[i + 1];
  }

  const out: NormalizedObservation[] = [];
  for (const [periodKey, tIdx] of Object.entries(timeIdx)) {
    const flatEs = geoIdx.ES * strides[geoPos] + tIdx * strides[timePos];
    const flatDe = geoIdx.DE * strides[geoPos] + tIdx * strides[timePos];
    const esVal = values[String(flatEs)];
    const deVal = values[String(flatDe)];
    if (typeof esVal !== 'number' || typeof deVal !== 'number') continue;
    const bounds = parsePeriodKeyBounds(periodKey);
    if (!bounds) continue;

    const spreadBp = Number(((esVal - deVal) * 100).toFixed(1));
    out.push({
      periodKey,
      periodStart: bounds.periodStart,
      periodEnd: bounds.periodEnd,
      value: spreadBp,
      isProvisional: false,
      sourceUrl,
      notes: `Bono ES 10a: ${esVal.toFixed(2)} % · Bund DE 10a: ${deVal.toFixed(2)} %`,
    });
  }
  return out.sort((a, b) => a.periodStart.getTime() - b.periodStart.getTime());
}

/** Calcula la variación interanual (`yoyChange`) comparando con el mismo periodo del año anterior. */
export function computeYoyChanges(
  observations: NormalizedObservation[],
): Array<NormalizedObservation & { yoyChange: number | null }> {
  const byKey = new Map(observations.map((o) => [o.periodKey, o.value]));
  return observations.map((obs) => {
    const prevKey = previousYearPeriodKey(obs.periodKey);
    const prevVal = prevKey ? byKey.get(prevKey) : undefined;
    const yoyChange =
      prevVal !== undefined ? Number((obs.value - prevVal).toFixed(4)) : null;
    return { ...obs, yoyChange };
  });
}

export function previousYearPeriodKey(periodKey: string): string | null {
  const m = /^(\d{4})(.*)$/.exec(periodKey);
  if (!m) return null;
  return `${Number(m[1]) - 1}${m[2]}`;
}
