import { useCallback, useEffect, useState } from 'react';
import {
  fetchAuditReports,
  fetchCnmvFilings,
  fetchConflictResolutions,
  fetchGovernanceOverview,
  fetchStateShareholdings,
  type AuditReportRow,
  type CnmvFilingRow,
  type ConflictResolutionRow,
  type GovernanceOverviewResponse,
  type StateShareholdingRow,
} from './api';

type SubView = 'sepi' | 'fiscalizacion' | 'oci' | 'cnmv';

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

const ORGANISM_LABELS: Record<string, string> = {
  tribunal_cuentas: 'Tribunal de Cuentas',
  airef: 'AIReF',
  igae: 'IGAE',
  other: 'Órgano fiscalizador',
};

const DECISION_META: Record<string, { label: string; tone: string }> = {
  authorized: { label: 'Autorizada', tone: 'warn' },
  authorized_with_conditions: { label: 'Autorizada c/ condiciones', tone: 'warn' },
  denied: { label: 'Denegada', tone: 'ok' },
  compatible: { label: 'Compatible', tone: 'muted' },
  incompatible: { label: 'Incompatible', tone: 'err' },
  other: { label: 'Otra', tone: 'muted' },
};

export function GovernanceTab() {
  const [subView, setSubView] = useState<SubView>('sepi');
  const [holderFilter, setHolderFilter] = useState('all');
  const [onlyIbex, setOnlyIbex] = useState(false);
  const [organismFilter, setOrganismFilter] = useState('all');
  const [onlyIrregularities, setOnlyIrregularities] = useState(false);
  const [onlyRevolvingDoor, setOnlyRevolvingDoor] = useState(false);
  const [searchQ, setSearchQ] = useState('');

  const [overview, setOverview] = useState<GovernanceOverviewResponse | null>(null);
  const [shareholdings, setShareholdings] = useState<StateShareholdingRow[]>([]);
  const [audits, setAudits] = useState<AuditReportRow[]>([]);
  const [conflicts, setConflicts] = useState<ConflictResolutionRow[]>([]);
  const [cnmv, setCnmv] = useState<CnmvFilingRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, sh, au, cf, cn] = await Promise.all([
        fetchGovernanceOverview(),
        fetchStateShareholdings({ holder: holderFilter, onlyIbex, q: searchQ }),
        fetchAuditReports({ organism: organismFilter, onlyIrregularities, q: searchQ }),
        fetchConflictResolutions({ onlyRevolvingDoor, q: searchQ }),
        fetchCnmvFilings({ q: searchQ }),
      ]);
      setOverview(ov);
      setShareholdings(sh.data);
      setAudits(au.data);
      setConflicts(cf.data);
      setCnmv(cn.data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [holderFilter, onlyIbex, organismFilter, onlyIrregularities, onlyRevolvingDoor, searchQ]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>Empresas estratégicas, fiscalización y conflictos de interés</h2>
          <p className="muted">
            Mapa de participaciones estatales (SEPI, FROB, ENAIRE) y cotizadas IBEX 35, hechos
            relevantes de la CNMV, informes del Tribunal de Cuentas y AIReF, y resoluciones de la
            Oficina de Conflictos de Intereses (OCI). Las series fiscales detalladas (deuda PDE,
            gasto e ingresos públicos) se consultan en la pestaña <strong>Indicadores</strong>.
          </p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => void loadData()}>
          Actualizar
        </button>
      </div>

      {overview && (
        <div className="kpi-grid" style={{ marginBottom: '1rem' }}>
          <div className="kpi-card">
            <span className="kpi-label">Participaciones estatales</span>
            <strong className="kpi-value">{overview.totals.shareholdings}</strong>
            <span className="kpi-sub">
              IBEX 35 participadas: {overview.totals.ibexWithStateCount} · Control mayoritario:{' '}
              {overview.totals.majorityControlCount}
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Informes TCU / AIReF</span>
            <strong className="kpi-value">{overview.totals.auditReports}</strong>
            <span className="kpi-sub">Con alertas / reparos: {overview.totals.irregularityAudits}</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Resoluciones OCI</span>
            <strong className="kpi-value">{overview.totals.conflictResolutions}</strong>
            <span className="kpi-sub">Puertas giratorias señaladas: {overview.totals.revolvingDoorCount}</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Comunicaciones CNMV</span>
            <strong className="kpi-value">{overview.totals.cnmvFilings}</strong>
            <span className="kpi-sub">Hechos relevantes e información privilegiada</span>
          </div>
        </div>
      )}

      <div className="filter-bar" style={{ marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
        <div className="tabs-inline" style={{ display: 'flex', gap: '0.35rem' }}>
          {(
            [
              ['sepi', `SEPI / IBEX 35 (${shareholdings.length})`],
              ['fiscalizacion', `TCU y AIReF (${audits.length})`],
              ['oci', `Conflictos OCI (${conflicts.length})`],
              ['cnmv', `CNMV (${cnmv.length})`],
            ] as Array<[SubView, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={subView === key ? 'btn-primary' : 'btn-secondary'}
              onClick={() => setSubView(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {subView === 'sepi' && (
          <>
            <select value={holderFilter} onChange={(e) => setHolderFilter(e.target.value)}>
              <option value="all">Todos los titulares</option>
              <option value="sepi">SEPI</option>
              <option value="frob">FROB</option>
              <option value="enaire">ENAIRE</option>
            </select>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.84rem' }}>
              <input
                type="checkbox"
                checked={onlyIbex}
                onChange={(e) => setOnlyIbex(e.target.checked)}
              />
              Solo IBEX 35
            </label>
          </>
        )}

        {subView === 'fiscalizacion' && (
          <>
            <select value={organismFilter} onChange={(e) => setOrganismFilter(e.target.value)}>
              <option value="all">Todos los órganos</option>
              <option value="tribunal_cuentas">Tribunal de Cuentas</option>
              <option value="airef">AIReF</option>
            </select>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.84rem' }}>
              <input
                type="checkbox"
                checked={onlyIrregularities}
                onChange={(e) => setOnlyIrregularities(e.target.checked)}
              />
              Solo con alertas/reparos
            </label>
          </>
        )}

        {subView === 'oci' && (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.84rem' }}>
            <input
              type="checkbox"
              checked={onlyRevolvingDoor}
              onChange={(e) => setOnlyRevolvingDoor(e.target.checked)}
            />
            Solo puertas giratorias
          </label>
        )}

        <input
          type="search"
          placeholder="Buscar empresa, ticker, cargo o informe..."
          value={searchQ}
          onChange={(e) => setSearchQ(e.target.value)}
          style={{ minWidth: '220px' }}
        />
      </div>

      {error && <div className="alert-err">{error}</div>}
      {loading && <p className="muted">Cargando datos de control y empresas estratégicas…</p>}

      {!loading && subView === 'sepi' && (
        <table className="data-table">
          <thead>
            <tr>
              <th>Empresa</th>
              <th>Ticker / NIF</th>
              <th>Titular público</th>
              <th>Participación</th>
              <th>Sector</th>
              <th>Fuente</th>
            </tr>
          </thead>
          <tbody>
            {shareholdings.map((s) => (
              <tr key={s.id}>
                <td>
                  <strong>{s.orgName}</strong>{' '}
                  {s.isIbex35 && <span className="pill">IBEX 35</span>}{' '}
                  {s.isMajorityControl && <span className="pill pill-ok">Control estatal</span>}
                </td>
                <td>
                  {s.bmeTicker ? <code>{s.bmeTicker}</code> : '—'}{' '}
                  {s.taxId ? <span className="muted" style={{ fontSize: '0.78rem' }}>{s.taxId}</span> : null}
                </td>
                <td>{s.holderName}</td>
                <td><strong>{s.ownershipPct.toFixed(2)}%</strong></td>
                <td>{s.sector}</td>
                <td>
                  <a href={s.sourceUrl} target="_blank" rel="noreferrer">
                    Oficial ↗
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {!loading && subView === 'fiscalizacion' && (
        <div>
          {audits.length === 0 ? (
            <div className="empty-box">
              Sin informes cargados aún. Ejecuta <code>npm run worker -- ingest-governance</code> o{' '}
              <code>import-governance --file=...</code>.
            </div>
          ) : (
            <div style={{ display: 'grid', gap: '0.7rem' }}>
              {audits.map((a) => (
                <article key={a.id} className="card" style={{ padding: '0.85rem 1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                      <span className="pill">{ORGANISM_LABELS[a.organism] ?? a.organism}</span>
                      {a.reportNumber && <span className="pill">Inf. #{a.reportNumber}</span>}
                      <span className="pill">{a.scope}</span>
                      {a.irregularitiesFlagged && <span className="pill pill-err">Con alertas/reparos</span>}
                    </div>
                    <span className="muted" style={{ fontSize: '0.82rem' }}>{fmtDate(a.publishedAt)}</span>
                  </div>
                  <h3 style={{ margin: '0.45rem 0 0.25rem', fontSize: '0.98rem' }}>{a.title}</h3>
                  {a.summary && <p className="muted" style={{ margin: '0 0 0.4rem', fontSize: '0.85rem' }}>{a.summary}</p>}
                  <a href={a.sourceUrl} target="_blank" rel="noreferrer" style={{ fontSize: '0.82rem' }}>
                    Ver informe oficial ↗
                  </a>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {!loading && subView === 'oci' && (
        <div>
          {conflicts.length === 0 ? (
            <div className="empty-box">
              Sin resoluciones de la OCI cargadas aún. Importa un dossier con{' '}
              <code>npm run worker -- import-governance --file=...</code>.
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Ex alto cargo</th>
                  <th>Cargo anterior</th>
                  <th>Entidad destino</th>
                  <th>Resolución</th>
                </tr>
              </thead>
              <tbody>
                {conflicts.map((c) => {
                  const meta = DECISION_META[c.decisionType] ?? DECISION_META.other;
                  return (
                    <tr key={c.id}>
                      <td>{fmtDate(c.resolutionDate)}</td>
                      <td>
                        <strong>{c.officialName}</strong>{' '}
                        {c.isRevolvingDoor && <span className="pill pill-err">Puerta giratoria</span>}
                      </td>
                      <td>{c.previousRole}</td>
                      <td>{c.targetEntityName}</td>
                      <td>
                        <span className={`pill pill-${meta.tone}`}>{meta.label}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {!loading && subView === 'cnmv' && (
        <div>
          {cnmv.length === 0 ? (
            <div className="empty-box">
              Sin hechos relevantes CNMV cargados aún. Ejecuta{' '}
              <code>npm run worker -- ingest-governance</code>.
            </div>
          ) : (
            <div style={{ display: 'grid', gap: '0.65rem' }}>
              {cnmv.map((f) => (
                <article key={f.id} className="card" style={{ padding: '0.8rem 1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                      <span className="pill">CNMV</span>
                      {f.bmeTicker && <span className="pill">{f.bmeTicker}</span>}
                      <span className="pill">{f.issuerName}</span>
                    </div>
                    <span className="muted" style={{ fontSize: '0.82rem' }}>{fmtDate(f.publishedAt)}</span>
                  </div>
                  <h3 style={{ margin: '0.4rem 0 0.25rem', fontSize: '0.96rem' }}>{f.title}</h3>
                  <a href={f.sourceUrl} target="_blank" rel="noreferrer" style={{ fontSize: '0.82rem' }}>
                    Comunicación oficial CNMV ↗
                  </a>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
