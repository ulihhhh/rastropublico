import fs from 'node:fs/promises';
import path from 'node:path';
import {
  db,
  indicatorDefinitions,
  indicatorObservations,
  ingestionRuns,
} from '@rastropublico/db';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  computeYoyChanges,
  parseEurostatRiskPremiumJson,
  parseEurostatSingleSeriesJson,
  parseIneSeriesJson,
  parsePeriodKeyBounds,
  type NormalizedObservation,
} from './indicators-core.js';

const USER_AGENT = 'RastroPublico/0.1 (ingesta indicadores oficiales; coste 0 EUR)';
const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../');

export interface IngestIndicatorsOptions {
  slugs?: string[];
  sinceYear?: number;
  dryRun?: boolean;
}

interface ApiFetcherDef {
  slug: string;
  label: string;
  url: (sinceYear: number) => string;
  parse: (json: unknown, url: string) => NormalizedObservation[];
}

const LIVE_INDICATOR_FETCHERS: ApiFetcherDef[] = [
  {
    slug: 'tasa-paro-epa',
    label: 'INE EPA — Tasa de paro (EPA453100)',
    url: (sinceYear) => {
      const quarters = Math.max(12, (new Date().getUTCFullYear() - sinceYear + 1) * 4);
      return `https://servicios.ine.es/wstempus/js/ES/DATOS_SERIE/EPA453100?nult=${quarters}`;
    },
    parse: parseIneSeriesJson,
  },
  {
    slug: 'ipc-general',
    label: 'INE IPC — Variación anual general (IPC251856)',
    url: (sinceYear) => {
      const months = Math.max(24, (new Date().getUTCFullYear() - sinceYear + 1) * 12);
      return `https://servicios.ine.es/wstempus/js/ES/DATOS_SERIE/IPC251856?nult=${months}`;
    },
    parse: parseIneSeriesJson,
  },
  {
    slug: 'pib-interanual',
    label: 'Eurostat / INE CNTR — PIB interanual volumen encadenado',
    url: (sinceYear) =>
      `https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/namq_10_gdp?geo=ES&unit=CLV_PCH_SM&s_adj=SCA&na_item=B1GQ&sinceTimePeriod=${sinceYear}-Q1`,
    parse: parseEurostatSingleSeriesJson,
  },
  {
    slug: 'deficit-publico',
    label: 'Eurostat / IGAE — Déficit público % PIB SEC 2010 (gov_10dd_edpt1)',
    url: (sinceYear) =>
      `https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/gov_10dd_edpt1?geo=ES&unit=PC_GDP&na_item=B9&sector=S13&sinceTimePeriod=${sinceYear}`,
    parse: parseEurostatSingleSeriesJson,
  },
  {
    slug: 'presion-fiscal',
    label: 'Eurostat / IGAE — Presión fiscal % PIB (gov_10a_taxag)',
    url: (sinceYear) =>
      `https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/gov_10a_taxag?geo=ES&unit=PC_GDP&na_item=D2_D5_D91_D61_M_D995&sector=S13&sinceTimePeriod=${sinceYear}`,
    parse: parseEurostatSingleSeriesJson,
  },
  {
    slug: 'prima-riesgo',
    label: 'Eurostat / BCE — Prima de riesgo mensual ES vs DE 10a (irt_lt_mcby_m)',
    url: (sinceYear) =>
      `https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/irt_lt_mcby_m?geo=ES&geo=DE&sinceTimePeriod=${sinceYear}-01`,
    parse: parseEurostatRiskPremiumJson,
  },
  // Fase 4: Cuentas públicas detalladas (BdE / IGAE / Eurostat)
  {
    slug: 'deuda-publica-pde',
    label: 'Eurostat / BdE — Deuda pública PDE % PIB (gov_10dd_edpt1)',
    url: (sinceYear) =>
      `https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/gov_10dd_edpt1?geo=ES&unit=PC_GDP&na_item=GD&sector=S13&sinceTimePeriod=${sinceYear}`,
    parse: parseEurostatSingleSeriesJson,
  },
  {
    slug: 'gasto-publico-pib',
    label: 'Eurostat / IGAE — Gasto público total % PIB (gov_10a_main)',
    url: (sinceYear) =>
      `https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/gov_10a_main?geo=ES&unit=PC_GDP&na_item=TE&sector=S13&sinceTimePeriod=${sinceYear}`,
    parse: parseEurostatSingleSeriesJson,
  },
  {
    slug: 'ingresos-publicos-pib',
    label: 'Eurostat / IGAE — Ingresos públicos totales % PIB (gov_10a_main)',
    url: (sinceYear) =>
      `https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/gov_10a_main?geo=ES&unit=PC_GDP&na_item=TR&sector=S13&sinceTimePeriod=${sinceYear}`,
    parse: parseEurostatSingleSeriesJson,
  },
];

async function upsertObservations(
  indicatorId: number,
  observations: NormalizedObservation[],
  dryRun: boolean,
): Promise<number> {
  const withYoy = computeYoyChanges(observations);
  if (dryRun) return withYoy.length;

  let count = 0;
  for (const obs of withYoy) {
    await db
      .insert(indicatorObservations)
      .values({
        indicatorId,
        periodKey: obs.periodKey,
        periodStart: obs.periodStart,
        periodEnd: obs.periodEnd,
        value: obs.value.toFixed(4),
        yoyChange: obs.yoyChange !== null ? obs.yoyChange.toFixed(4) : null,
        isProvisional: obs.isProvisional,
        sourceUrl: obs.sourceUrl,
        notes: obs.notes ?? null,
        fetchedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [indicatorObservations.indicatorId, indicatorObservations.periodKey],
        set: {
          periodStart: obs.periodStart,
          periodEnd: obs.periodEnd,
          value: obs.value.toFixed(4),
          yoyChange: obs.yoyChange !== null ? obs.yoyChange.toFixed(4) : null,
          isProvisional: obs.isProvisional,
          sourceUrl: obs.sourceUrl,
          notes: obs.notes ?? null,
          fetchedAt: new Date(),
        },
      });
    count += 1;
  }
  return count;
}

export async function runIngestIndicators(options: IngestIndicatorsOptions = {}): Promise<void> {
  const sinceYear = options.sinceYear ?? 2018;
  const dryRun = Boolean(options.dryRun);
  const selected = options.slugs?.length
    ? LIVE_INDICATOR_FETCHERS.filter((f) => options.slugs!.includes(f.slug))
    : LIVE_INDICATOR_FETCHERS;

  const [run] = await db
    .insert(ingestionRuns)
    .values({
      jobName: 'ingest-indicators',
      sourceSlug: `since=${sinceYear}${dryRun ? ':dry-run' : ''}`,
      status: 'running',
    })
    .returning({ id: ingestionRuns.id });

  let totalObs = 0;
  let failed = 0;
  try {
    const defs = await db
      .select({ id: indicatorDefinitions.id, slug: indicatorDefinitions.slug })
      .from(indicatorDefinitions);
    const idBySlug = new Map(defs.map((d) => [d.slug, d.id]));

    for (const fetcher of selected) {
      const indicatorId = idBySlug.get(fetcher.slug);
      if (!indicatorId) {
        console.warn(`  [${fetcher.slug}] no existe en indicator_definitions (ejecuta npm run db:seed)`);
        failed += 1;
        continue;
      }
      const url = fetcher.url(sinceYear);
      try {
        const res = await fetch(url, {
          headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(20000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json: unknown = await res.json();
        const parsed = fetcher
          .parse(json, url)
          .filter((o) => o.periodStart.getUTCFullYear() >= sinceYear);
        const saved = await upsertObservations(indicatorId, parsed, dryRun);
        totalObs += saved;
        const latest = parsed[parsed.length - 1];
        console.log(
          `  ✓ [${fetcher.slug}] ${saved} obs (${parsed[0]?.periodKey ?? '—'} → ${latest?.periodKey ?? '—'}: ${latest?.value ?? '—'})`,
        );
      } catch (err) {
        failed += 1;
        console.warn(`  ✗ [${fetcher.slug}] ERROR: ${(err as Error).message}`);
      }
    }

    await db
      .update(ingestionRuns)
      .set({
        status: failed === 0 ? 'succeeded' : failed === selected.length ? 'failed' : 'partial',
        itemsProcessed: selected.length,
        itemsUpdated: dryRun ? 0 : totalObs,
        errorMessage: failed > 0 ? `${failed}/${selected.length} series con error` : null,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));

    console.log(
      `ingest-indicators completado: ${totalObs} observaciones ${dryRun ? '(dry-run)' : 'actualizadas'}; ${failed} error(es).`,
    );
  } catch (err) {
    await db
      .update(ingestionRuns)
      .set({ status: 'failed', errorMessage: (err as Error).message, finishedAt: new Date() })
      .where(eq(ingestionRuns.id, run.id));
    throw err;
  }
}

const IMPORT_SCHEMA = z.object({
  series: z.array(
    z.object({
      slug: z.string().min(2),
      observations: z.array(
        z.object({
          periodKey: z.string().min(4),
          value: z.number(),
          isProvisional: z.boolean().optional().default(false),
          sourceUrl: z.string().url(),
          notes: z.string().max(400).optional(),
        }),
      ),
    }),
  ),
});

async function resolveInputPath(filePath: string): Promise<string> {
  if (path.isAbsolute(filePath)) return filePath;
  const fromCwd = path.resolve(filePath);
  try {
    await fs.access(fromCwd);
    return fromCwd;
  } catch {
    return path.resolve(REPO_ROOT, filePath);
  }
}

export async function runImportIndicators(options: { filePath: string; dryRun?: boolean }): Promise<void> {
  const resolvedPath = await resolveInputPath(options.filePath);
  const parsedFile = IMPORT_SCHEMA.parse(JSON.parse(await fs.readFile(resolvedPath, 'utf8')));

  const [run] = await db
    .insert(ingestionRuns)
    .values({
      jobName: 'import-indicators',
      sourceSlug: path.basename(resolvedPath),
      status: 'running',
    })
    .returning({ id: ingestionRuns.id });

  let totalObs = 0;
  try {
    const defs = await db
      .select({ id: indicatorDefinitions.id, slug: indicatorDefinitions.slug })
      .from(indicatorDefinitions);
    const idBySlug = new Map(defs.map((d) => [d.slug, d.id]));

    for (const s of parsedFile.series) {
      const indicatorId = idBySlug.get(s.slug);
      if (!indicatorId) throw new Error(`Indicador desconocido: ${s.slug}`);
      const normalized: NormalizedObservation[] = [];
      for (const o of s.observations) {
        const bounds = parsePeriodKeyBounds(o.periodKey);
        if (!bounds) throw new Error(`periodKey inválido (${s.slug}): ${o.periodKey}`);
        normalized.push({
          periodKey: o.periodKey,
          periodStart: bounds.periodStart,
          periodEnd: bounds.periodEnd,
          value: o.value,
          isProvisional: o.isProvisional,
          sourceUrl: o.sourceUrl,
          notes: o.notes ?? null,
        });
      }
      const saved = await upsertObservations(indicatorId, normalized, Boolean(options.dryRun));
      totalObs += saved;
      console.log(`  ✓ [${s.slug}] ${saved} obs importadas`);
    }

    await db
      .update(ingestionRuns)
      .set({
        status: 'succeeded',
        itemsProcessed: parsedFile.series.length,
        itemsUpdated: options.dryRun ? 0 : totalObs,
        finishedAt: new Date(),
      })
      .where(eq(ingestionRuns.id, run.id));
    console.log(`import-indicators completado: ${totalObs} observaciones.`);
  } catch (err) {
    await db
      .update(ingestionRuns)
      .set({ status: 'failed', errorMessage: (err as Error).message, finishedAt: new Date() })
      .where(eq(ingestionRuns.id, run.id));
    throw err;
  }
}
