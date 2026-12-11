import { useCallback, useEffect, useState } from 'react';
import {
  fetchConstitutionalCases,
  fetchTerritorialOverview,
  type ConstitutionalCaseRow,
  type TerritorialOverviewResponse,
} from './api';

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

const KIND_LABELS: Record<string, string> = {
  recurso_inconstitucionalidad: 'Recurso inconstitucionalidad',
  conflicto_competencias: 'Conflicto de competencias',
  cuestion_inconstitucionalidad: 'Cuestión inconstitucionalidad',
  impugnacion_art_161_2: 'Impugnación art. 161.2 CE',
  other: 'Procedimiento TC',
};

const STATUS_META: Record<string, { label: string; tone: string }> = {
  admitido: { label: 'Admitido a trámite', tone: 'warn' },
  suspendido: { label: 'Suspendido (art. 161.2)', tone: 'err' },
  resuelto_estimado: { label: 'Estimado (inconstitucional)', tone: 'err' },
  resuelto_parcial: { label: 'Estimado parcialmente', tone: 'warn' },
  resuelto_desestimado: { label: 'Desestimado', tone: 'ok' },
  extinguido: { label: 'Extinguido', tone: 'muted' },
  other: { label: 'En seguimiento', tone: 'muted' },
};

interface TerritorialTabProps {
  policyAreaLabels: Record<string, string>;
  onOpenIndicators?: () => void;
}

export function TerritorialTab({ policyAreaLabels, onOpenIndicators }: TerritorialTabProps) {
  const [ccaaFilter, setCcaaFilter] = useState('all');
  const [kindFilter, setKindFilter] = useState('all');
  const [onlySuspended, setOnlySuspended] = useState(false);
  const [searchQ, setSearchQ] = useState('');

  const [overview, setOverview] = useState<TerritorialOverviewResponse | null>(null);
  const [cases, setCases] = useState<ConstitutionalCaseRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, list] = await Promise.all([
        fetchTerritorialOverview(),
        fetchConstitutionalCases({
          ccaa: ccaaFilter,
          caseKind: kindFilter,
          onlySuspended,
          q: searchQ,
        }),
      ]);
      setOverview(ov);
      setCases(list.data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [ccaaFilter, kindFilter, onlySuspended, searchQ]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>Eje Estado ↔ CCAA (Tribunal Constitucional y CIS)</h2>
          <p className="muted">
            Recursos de inconstitucionalidad, conflictos positivos de competencias, suspensiones
            cautelares (art. 161.2 CE) extraídos de publicaciones oficiales del BOE y series de
            coyuntura y modelo territorial del CIS.
          </p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => void loadData()}>
          Actualizar
        </button>
      </div>

      {overview && (
        <div className="kpi-grid" style={{ marginBottom: '1rem' }}>
          <div className="kpi-card">
            <span className="kpi-label">Recursos y conflictos TC</span>
            <strong className="kpi-value">{overview.totals.cases}</strong>
            <span className="kpi-sub">Con suspensión art. 161.2: {overview.totals.suspendedCases}</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">CC.AA. con litigiosidad</span>
            <strong className="kpi-value">{overview.totals.ccaaCount}</strong>
            <span className="kpi-sub">Trazabilidad BOE ↔ Tribunal Constitucional</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Series CIS registradas</span>
            <strong className="kpi-value">{overview.totals.cisIndicators}</strong>
            <span className="kpi-sub">
              {onOpenIndicators ? (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: '0.15rem 0.5rem', fontSize: '0.75rem', marginTop: '0.2rem' }}
                  onClick={onOpenIndicators}
                >
                  Ver gráficas CIS en Indicadores →
                </button>
              ) : (
                'Disponibles en Indicadores'
              )}
            </span>
          </div>
        </div>
      )}

      {overview && overview.byCcaa.length > 0 && (
        <div style={{ marginBottom: '1rem' }}>
          <h3 style={{ marginBottom: '0.45rem', fontSize: '0.95rem' }}>Litigiosidad por Comunidad Autónoma</h3>
          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={ccaaFilter === 'all' ? 'btn-primary' : 'btn-secondary'}
              style={{ fontSize: '0.8rem', padding: '0.25rem 0.6rem' }}
              onClick={() => setCcaaFilter('all')}
            >
              Todas ({overview.totals.cases})
            </button>
            {overview.byCcaa.map((row) => (
              <button
                key={row.ccaa}
                type="button"
                className={ccaaFilter === row.ccaa ? 'btn-primary' : 'btn-secondary'}
                style={{ fontSize: '0.8rem', padding: '0.25rem 0.6rem' }}
                onClick={() => setCcaaFilter(row.ccaa)}
              >
                {row.ccaa} ({row.total})
                {row.suspended > 0 ? ` · ${row.suspended} susp.` : ''}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="filter-bar" style={{ marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
        <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
          <option value="all">Todos los procedimientos</option>
          <option value="recurso_inconstitucionalidad">Recurso de inconstitucionalidad</option>
          <option value="conflicto_competencias">Conflicto de competencias</option>
          <option value="cuestion_inconstitucionalidad">Cuestión de inconstitucionalidad</option>
          <option value="impugnacion_art_161_2">Impugnación art. 161.2 CE</option>
        </select>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.84rem' }}>
          <input
            type="checkbox"
            checked={onlySuspended}
            onChange={(e) => setOnlySuspended(e.target.checked)}
          />
          Solo con suspensión art. 161.2 CE
        </label>

        <input
          type="search"
          placeholder="Buscar recurso, norma impugnada o CCAA..."
          value={searchQ}
          onChange={(e) => setSearchQ(e.target.value)}
          style={{ minWidth: '240px' }}
        />
      </div>

      {error && <div className="alert-err">{error}</div>}
      {loading && <p className="muted">Cargando recursos del Tribunal Constitucional…</p>}

      {!loading && cases.length === 0 ? (
        <div className="empty-box">
          No hay recursos o conflictos del Tribunal Constitucional cargados con estos filtros.
          Ejecuta <code>npm run worker -- ingest-tc</code> para extraer automáticamente las
          publicaciones del TC desde el BOE.
        </div>
      ) : (
        <div style={{ display: 'grid', gap: '0.7rem' }}>
          {cases.map((c) => {
            const st = STATUS_META[c.status] ?? STATUS_META.other;
            return (
              <article key={c.id} className="card" style={{ padding: '0.85rem 1rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                    <span className="pill">{KIND_LABELS[c.caseKind] ?? c.caseKind}</span>
                    {c.caseNumber && <span className="pill">N.º {c.caseNumber}</span>}
                    {c.autonomousCommunity && <span className="pill">{c.autonomousCommunity}</span>}
                    <span className={`pill pill-${st.tone}`}>{st.label}</span>
                    <span className="pill">{policyAreaLabels[c.policyArea] ?? c.policyArea}</span>
                  </div>
                  <span className="muted" style={{ fontSize: '0.82rem' }}>{fmtDate(c.filedAt)}</span>
                </div>
                <h3 style={{ margin: '0.45rem 0 0.3rem', fontSize: '0.96rem' }}>{c.title}</h3>
                <div style={{ display: 'flex', gap: '0.8rem', flexWrap: 'wrap', fontSize: '0.83rem', alignItems: 'center' }}>
                  <span className="muted">Promotor: <strong>{c.appellant}</strong></span>
                  {c.respondent && <span className="muted">Frente a: <strong>{c.respondent}</strong></span>}
                  <a
                    href={c.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{ marginLeft: 'auto', fontSize: '0.82rem' }}
                  >
                    Publicación oficial BOE / TC ↗
                  </a>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
