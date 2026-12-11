import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  fetchIndicators,
  fetchIndicatorSeries,
  upsertIndicatorObservation,
  type GovernmentTermRow,
  type IndicatorCategory,
  type IndicatorFrequency,
  type IndicatorObservationPoint,
  type IndicatorPolarity,
  type IndicatorSeriesResponse,
  type IndicatorSummaryRow,
} from './api';

interface IndicatorsTabProps {
  adminToken: string;
  onDataChanged: () => void;
}

const CATEGORY_LABELS: Record<'all' | IndicatorCategory, string> = {
  all: 'Todos los indicadores',
  empleo: 'Empleo',
  macro: 'Macroeconomía',
  fiscal: 'Fiscalidad y cuentas',
  precios_vivienda: 'Precios y vivienda',
  medios_publicos: 'Medios públicos',
  opinion_cis: 'Opinión y coyuntura (CIS)',
};

const FREQUENCY_LABELS: Record<IndicatorFrequency, string> = {
  daily: 'Diario',
  monthly: 'Mensual',
  quarterly: 'Trimestral',
  annual: 'Anual',
};

const ELECTION_29N_MS = new Date('2026-11-29T00:00:00Z').getTime();

function formatValue(value: number, unit: string): string {
  const decimals = unit === '€/m²' || unit === 'pb' ? 1 : unit === 'millones' ? 2 : 1;
  const formatted = new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
  return `${formatted} ${unit}`;
}

function formatDelta(delta: number, unit: string): string {
  const sign = delta > 0 ? '+' : '';
  const decimals = unit === '€/m²' || unit === 'pb' ? 1 : unit === 'millones' ? 2 : 1;
  const suffix = unit === '%' || unit === '% PIB' || unit === '% share' ? ' pp' : ` ${unit}`;
  return `${sign}${new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(delta)}${suffix}`;
}

function deltaTone(delta: number, polarity: IndicatorPolarity): string {
  if (Math.abs(delta) < 0.0001 || polarity === 'neutral') return 'muted';
  if (polarity === 'higher_better') return delta > 0 ? 'ok' : 'danger';
  return delta < 0 ? 'ok' : 'danger';
}

function MiniSparkline({ points }: { points: Array<{ value: number }> }) {
  if (points.length < 2) return null;
  const vals = points.map((p) => p.value);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const w = 160;
  const h = 36;
  const pad = 3;
  const coords = points.map((p, i) => {
    const x = pad + (i / (points.length - 1)) * (w - pad * 2);
    const y = h - pad - ((p.value - min) / span) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg
      className="indicator-sparkline"
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden="true"
      preserveAspectRatio="none"
    >
      <polyline fill="none" stroke="#143d59" strokeWidth="2" points={coords.join(' ')} />
    </svg>
  );
}

function SeriesSvgChart({
  observations,
  unit,
  governmentTerms,
}: {
  observations: IndicatorObservationPoint[];
  unit: string;
  governmentTerms: GovernmentTermRow[];
}) {
  if (observations.length === 0) {
    return (
      <div className="empty-box">
        Todavía no hay observaciones cargadas para este indicador.
      </div>
    );
  }

  const w = 760;
  const h = 250;
  const padL = 58;
  const padR = 24;
  const padT = 24;
  const padB = 34;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const times = observations.map((o) => new Date(o.periodStart).getTime());
  const values = observations.map((o) => o.value);
  const minT = Math.min(...times);
  const maxT = Math.max(...times, minT + 86_400_000);
  const rawMinV = Math.min(...values);
  const rawMaxV = Math.max(...values);
  const marginV = (rawMaxV - rawMinV) * 0.12 || Math.abs(rawMaxV) * 0.1 || 1;
  const minV = rawMinV - marginV;
  const maxV = rawMaxV + marginV;

  const xOf = (t: number) =>
    observations.length === 1
      ? padL + innerW / 2
      : padL + ((t - minT) / (maxT - minT)) * innerW;
  const yOf = (v: number) => padT + innerH - ((v - minV) / (maxV - minV)) * innerH;

  const linePoints = observations
    .map((o, i) => `${xOf(times[i]).toFixed(1)},${yOf(o.value).toFixed(1)}`)
    .join(' ');

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => {
    const v = minV + frac * (maxV - minV);
    return { v, y: yOf(v) };
  });

  const show29NLine = ELECTION_29N_MS >= minT && ELECTION_29N_MS <= maxT;
  const x29N = xOf(ELECTION_29N_MS);

  return (
    <div className="indicator-chart-wrap">
      <svg viewBox={`0 0 ${w} ${h}`} className="indicator-chart-svg" role="img" aria-label="Evolución temporal del indicador">
        {/* Bandas de mandatos de Gobierno */}
        {governmentTerms.map((term, idx) => {
          const tStart = Math.max(minT, new Date(term.startsAt).getTime());
          const tEnd = Math.min(maxT, term.endsAt ? new Date(term.endsAt).getTime() : maxT);
          if (tEnd <= tStart) return null;
          const bx = xOf(tStart);
          const bw = Math.max(2, xOf(tEnd) - bx);
          return (
            <g key={term.slug}>
              <rect
                x={bx}
                y={padT}
                width={bw}
                height={innerH}
                fill={idx % 2 === 0 ? 'rgba(20, 61, 89, 0.06)' : 'rgba(180, 83, 9, 0.06)'}
              />
              <text x={bx + 6} y={padT + 13} fontSize="10" fill="#475569">
                {term.legislature} Leg.
              </text>
            </g>
          );
        })}

        {/* Rejilla horizontal y etiquetas Y */}
        {yTicks.map((tk, i) => (
          <g key={i}>
            <line
              x1={padL}
              y1={tk.y}
              x2={w - padR}
              y2={tk.y}
              stroke="#e2e8f0"
              strokeDasharray="3 3"
            />
            <text x={padL - 8} y={tk.y + 3} fontSize="10" textAnchor="end" fill="#64748b">
              {tk.v.toFixed(unit === '€/m²' || unit === 'pb' ? 0 : 1)}
            </text>
          </g>
        ))}

        {/* Línea de referencia 29-N 2026 */}
        {show29NLine && (
          <g>
            <line
              x1={x29N}
              y1={padT}
              x2={x29N}
              y2={padT + innerH}
              stroke="#b45309"
              strokeWidth="1.5"
              strokeDasharray="4 3"
            />
            <text x={x29N - 4} y={padT - 6} fontSize="10" textAnchor="end" fill="#b45309" fontWeight="700">
              29-N 2026
            </text>
          </g>
        )}

        {/* Serie */}
        {observations.length >= 2 && (
          <polyline fill="none" stroke="#143d59" strokeWidth="2.4" points={linePoints} />
        )}

        {/* Puntos con tooltip nativo */}
        {observations.map((o, i) => (
          <circle
            key={o.periodKey}
            cx={xOf(times[i])}
            cy={yOf(o.value)}
            r={observations.length > 40 ? 2.8 : 4}
            fill={o.isProvisional ? '#d97706' : '#143d59'}
            stroke="#fff"
            strokeWidth="1.2"
          >
            <title>
              {`${o.periodKey}: ${formatValue(o.value, unit)}${
                o.yoyChange !== null ? ` (interanual: ${formatDelta(o.yoyChange, unit)})` : ''
              }${o.notes ? ` — ${o.notes}` : ''}`}
            </title>
          </circle>
        ))}

        {/* Etiquetas X (inicio, medio y fin) */}
        <text x={padL} y={h - 10} fontSize="10" fill="#64748b">
          {observations[0].periodKey}
        </text>
        {observations.length >= 3 && (
          <text x={padL + innerW / 2} y={h - 10} fontSize="10" textAnchor="middle" fill="#64748b">
            {observations[Math.floor(observations.length / 2)].periodKey}
          </text>
        )}
        <text x={w - padR} y={h - 10} fontSize="10" textAnchor="end" fill="#64748b">
          {observations[observations.length - 1].periodKey}
        </text>
      </svg>
    </div>
  );
}

export function IndicatorsTab({ adminToken, onDataChanged }: IndicatorsTabProps) {
  const [category, setCategory] = useState<'all' | IndicatorCategory>('all');
  const [indicators, setIndicators] = useState<IndicatorSummaryRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [series, setSeries] = useState<IndicatorSeriesResponse | null>(null);
  const [seriesLoading, setSeriesLoading] = useState(false);

  // Manual observation upsert form
  const [showForm, setShowForm] = useState(false);
  const [formPeriod, setFormPeriod] = useState('2026-12');
  const [formValue, setFormValue] = useState('');
  const [formUrl, setFormUrl] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formProvisional, setFormProvisional] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formFeedback, setFormFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(
    null,
  );

  const loadIndicators = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchIndicators(category);
      setIndicators(res.data);
      setError(null);
      if (res.data.length > 0) {
        setSelectedSlug((prev) =>
          prev && res.data.some((d) => d.slug === prev) ? prev : res.data[0].slug,
        );
      } else {
        setSelectedSlug(null);
        setSeries(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [category]);

  useEffect(() => {
    void loadIndicators();
  }, [loadIndicators]);

  const loadSeries = useCallback(async (slug: string) => {
    setSeriesLoading(true);
    setFormFeedback(null);
    try {
      const res = await fetchIndicatorSeries(slug);
      setSeries(res);
      setFormUrl(res.indicator.sourceBaseUrl ?? '');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSeriesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedSlug) {
      void loadSeries(selectedSlug);
    }
  }, [selectedSlug, loadSeries]);

  const handleUpsert = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSlug) return;
    setSaving(true);
    setFormFeedback(null);
    try {
      await upsertIndicatorObservation(
        selectedSlug,
        {
          periodKey: formPeriod.trim(),
          value: Number(formValue),
          isProvisional: formProvisional,
          sourceUrl: formUrl.trim() || undefined,
          notes: formNotes.trim() || undefined,
        },
        adminToken,
      );
      setFormFeedback({
        tone: 'ok',
        text: `Observación ${formPeriod.trim()} guardada en ${selectedSlug}.`,
      });
      setFormValue('');
      setFormNotes('');
      await Promise.all([loadIndicators(), loadSeries(selectedSlug)]);
      onDataChanged();
    } catch (err) {
      setFormFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>Indicadores técnicos y evolución del país (Fase 1.7 · Línea base 29-N)</h2>
          <p className="muted" style={{ margin: '0.25rem 0 0' }}>
            Series temporales oficiales (INE, Eurostat, IGAE, BCE, TGSS, MIVAU) y métrica etiquetada
            de audiencia de RTVE, cruzadas con los mandatos de Gobierno para seguir la evolución
            desde la foto de salida del 29-N de 2026.
          </p>
        </div>
      </div>

      <div className="statement-facets" style={{ marginBottom: '0.9rem' }}>
        {(Object.entries(CATEGORY_LABELS) as Array<['all' | IndicatorCategory, string]>).map(
          ([key, label]) => (
            <button
              key={key}
              type="button"
              className={`facet-pill ${category === key ? 'active' : ''}`}
              onClick={() => setCategory(key)}
            >
              {label}
            </button>
          ),
        )}
      </div>

      {error && <div className="banner error">{error}</div>}

      {loading ? (
        <p className="loading">Cargando indicadores...</p>
      ) : (
        <>
          <div className="indicators-grid">
            {indicators.map((ind) => {
              const isSelected = ind.slug === selectedSlug;
              const yoy = ind.latest?.yoyChange ?? null;
              return (
                <button
                  key={ind.slug}
                  type="button"
                  className={`indicator-card ${isSelected ? 'active' : ''}`}
                  onClick={() => setSelectedSlug(ind.slug)}
                >
                  <div className="item-meta" style={{ marginBottom: '0.35rem' }}>
                    <span className="badge muted">{FREQUENCY_LABELS[ind.frequency]}</span>
                    {ind.isIndustryMetric ? (
                      <span className="badge warn">Métrica audiencia</span>
                    ) : (
                      <span className="badge ok">Estadística oficial</span>
                    )}
                    {ind.latest && <span className="muted">{ind.latest.periodKey}</span>}
                  </div>
                  <div className="indicator-card-title">{ind.shortName}</div>
                  <div className="indicator-card-value">
                    {ind.latest ? formatValue(ind.latest.value, ind.unit) : 'Sin datos'}
                  </div>
                  <div className="indicator-card-deltas">
                    {yoy !== null && (
                      <span className={`badge ${deltaTone(yoy, ind.polarity)}`}>
                        Interanual: {formatDelta(yoy, ind.unit)}
                      </span>
                    )}
                    {ind.baseline29n && (
                      <span className="muted" style={{ fontSize: '0.78rem' }}>
                        Base 29-N ({ind.baseline29n.periodKey}):{' '}
                        <strong>{formatValue(ind.baseline29n.value, ind.unit)}</strong>
                      </span>
                    )}
                  </div>
                  <MiniSparkline points={ind.sparkline} />
                </button>
              );
            })}
          </div>

          {selectedSlug && (
            <div className="indicator-detail-panel">
              {seriesLoading || !series ? (
                <p className="loading">Cargando serie histórica...</p>
              ) : (
                <>
                  <div className="card-head" style={{ marginBottom: '0.5rem' }}>
                    <div>
                      <div className="item-meta" style={{ marginBottom: '0.3rem' }}>
                        <span className="badge muted">
                          {FREQUENCY_LABELS[series.indicator.frequency]}
                        </span>
                        {series.indicator.isIndustryMetric ? (
                          <span className="badge warn">Métrica de audiencia (servicio público/industria)</span>
                        ) : (
                          <span className="badge ok">Estadística oficial primaria</span>
                        )}
                        {series.indicator.sourceSeriesCode && (
                          <code>{series.indicator.sourceSeriesCode}</code>
                        )}
                        <span className="muted">{series.observations.length} observaciones</span>
                      </div>
                      <h3 style={{ margin: '0.15rem 0' }}>{series.indicator.name}</h3>
                    </div>
                    <button
                      type="button"
                      className={showForm ? 'btn' : 'btn primary'}
                      onClick={() => setShowForm((v) => !v)}
                    >
                      {showForm ? 'Cerrar formulario' : '+ Registrar / actualizar dato'}
                    </button>
                  </div>

                  {series.indicator.methodologyNote && (
                    <p className="muted" style={{ margin: '0 0 0.75rem', fontSize: '0.88rem' }}>
                      {series.indicator.methodologyNote}{' '}
                      {series.indicator.sourceBaseUrl && (
                        <a href={series.indicator.sourceBaseUrl} target="_blank" rel="noreferrer">
                          {series.indicator.sourceName ?? 'Fuente oficial'} ↗
                        </a>
                      )}
                    </p>
                  )}

                  {showForm && (
                    <form className="intake-panel" style={{ marginBottom: '1rem' }} onSubmit={handleUpsert}>
                      <div className="intake-head">
                        <strong>Registrar o actualizar observación ({series.indicator.shortName})</strong>
                        <span className="muted">
                          Útil para boletines mensuales/trimestrales (TGSS, MIVAU, RTVE). La variación
                          interanual se calcula automáticamente si existe el mismo periodo del año anterior.
                        </span>
                      </div>
                      <div className="intake-grid">
                        <label className="field">
                          Periodo (YYYY, YYYY-Q1..Q4 o YYYY-MM) *
                          <input
                            className="input"
                            required
                            placeholder="2026-12 o 2026-Q3"
                            value={formPeriod}
                            onChange={(e) => setFormPeriod(e.target.value)}
                          />
                        </label>
                        <label className="field">
                          Valor ({series.indicator.unit}) *
                          <input
                            type="number"
                            step="any"
                            className="input"
                            required
                            placeholder="Ej. 12.7"
                            value={formValue}
                            onChange={(e) => setFormValue(e.target.value)}
                          />
                        </label>
                        <label className="field">
                          URL de fuente oficial
                          <input
                            type="url"
                            className="input"
                            value={formUrl}
                            onChange={(e) => setFormUrl(e.target.value)}
                          />
                        </label>
                        <label className="field">
                          Nota metodológica / detalle
                          <input
                            className="input"
                            placeholder="Ej. Serie original TGSS / Nota RTVE Prensa"
                            value={formNotes}
                            onChange={(e) => setFormNotes(e.target.value)}
                          />
                        </label>
                      </div>
                      <div className="btn-row" style={{ alignItems: 'center' }}>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                          <input
                            type="checkbox"
                            checked={formProvisional}
                            onChange={(e) => setFormProvisional(e.target.checked)}
                          />
                          Dato provisional / avance
                        </label>
                        <button type="submit" className="btn primary" disabled={saving}>
                          {saving ? 'Guardando...' : 'Guardar observación'}
                        </button>
                      </div>
                      {formFeedback && (
                        <div
                          className={`banner ${formFeedback.tone === 'error' ? 'error' : ''}`}
                          style={{ marginTop: '0.5rem' }}
                        >
                          {formFeedback.text}
                        </div>
                      )}
                    </form>
                  )}

                  <SeriesSvgChart
                    observations={series.observations}
                    unit={series.indicator.unit}
                    governmentTerms={series.governmentTerms}
                  />

                  {series.observations.length > 0 && (
                    <div className="table-wrap" style={{ marginTop: '0.9rem' }}>
                      <table>
                        <thead>
                          <tr>
                            <th>Periodo</th>
                            <th>Valor</th>
                            <th>Var. interanual</th>
                            <th>Estado</th>
                            <th>Notas / Fuente</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[...series.observations]
                            .reverse()
                            .slice(0, 12)
                            .map((obs) => (
                              <tr key={obs.periodKey}>
                                <td>
                                  <strong>{obs.periodKey}</strong>
                                </td>
                                <td>{formatValue(obs.value, series.indicator.unit)}</td>
                                <td>
                                  {obs.yoyChange !== null ? (
                                    <span
                                      className={`badge ${deltaTone(obs.yoyChange, series.indicator.polarity)}`}
                                    >
                                      {formatDelta(obs.yoyChange, series.indicator.unit)}
                                    </span>
                                  ) : (
                                    '—'
                                  )}
                                </td>
                                <td>
                                  {obs.isProvisional ? (
                                    <span className="badge warn">Provisional</span>
                                  ) : (
                                    <span className="badge ok">Definitivo</span>
                                  )}
                                </td>
                                <td style={{ fontSize: '0.84rem' }}>
                                  {obs.notes ?? ''}
                                  {obs.sourceUrl && (
                                    <>
                                      {obs.notes ? ' · ' : ''}
                                      <a href={obs.sourceUrl} target="_blank" rel="noreferrer">
                                        Fuente ↗
                                      </a>
                                    </>
                                  )}
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
