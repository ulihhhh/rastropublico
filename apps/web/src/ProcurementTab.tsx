import { useCallback, useEffect, useState } from 'react';
import {
  fetchProcurementContracts,
  fetchProcurementEntities,
  fetchProcurementOverview,
  fetchSubsidyCalls,
  fetchSubsidyGrants,
  type ProcurementEntityRow,
  type ProcurementOverviewResponse,
  type PublicContractRow,
  type SubsidyCallRow,
  type SubsidyGrantRow,
} from './api';

type SubView = 'contratos' | 'subvenciones' | 'indicadores' | 'entidades';

const PROCEDURE_LABELS: Record<string, string> = {
  abierto: 'Abierto',
  restringido: 'Restringido',
  negociado_con_publicidad: 'Negociado c/ publ.',
  negociado_sin_publicidad: 'Negociado sin publ.',
  contrato_menor: 'Contrato menor',
  acuerdo_marco: 'Acuerdo marco',
  emergencia: 'Emergencia',
  other: 'Otro',
};

const fmtEur = (val: number | null | undefined) =>
  val !== null && val !== undefined
    ? val.toLocaleString('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
    : '—';

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

interface ProcurementTabProps {
  policyAreaLabels: Record<string, string>;
}

export function ProcurementTab({ policyAreaLabels }: ProcurementTabProps) {
  const [subView, setSubView] = useState<SubView>('contratos');
  const [feedKind, setFeedKind] = useState<string>('all');
  const [onlyModified, setOnlyModified] = useState(false);
  const [onlySingleBidder, setOnlySingleBidder] = useState(false);
  const [onlyMrr, setOnlyMrr] = useState(false);
  const [searchQ, setSearchQ] = useState('');

  const [overview, setOverview] = useState<ProcurementOverviewResponse | null>(null);
  const [contracts, setContracts] = useState<PublicContractRow[]>([]);
  const [calls, setCalls] = useState<SubsidyCallRow[]>([]);
  const [grants, setGrants] = useState<SubsidyGrantRow[]>([]);
  const [entities, setEntities] = useState<ProcurementEntityRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, ct, cl, gr, ent] = await Promise.all([
        fetchProcurementOverview(),
        fetchProcurementContracts({
          feedKind,
          onlyModified,
          onlySingleBidder,
          q: searchQ,
          limit: 50,
        }),
        fetchSubsidyCalls({ isMrr: onlyMrr, q: searchQ, limit: 30 }),
        fetchSubsidyGrants({ q: searchQ, limit: 30 }),
        fetchProcurementEntities(searchQ),
      ]);
      setOverview(ov);
      setContracts(ct.data);
      setCalls(cl.data);
      setGrants(gr.data);
      setEntities(ent.data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [feedKind, onlyModified, onlySingleBidder, onlyMrr, searchQ]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>Contratación pública (PLACSP) y Subvenciones (BDNS)</h2>
          <p className="muted">
            Seguimiento del dinero público sobre fuentes oficiales (ATOM/CODICE de PLACSP y API REST
            del SNPSAP/BDNS), normalización de entidades (NIF/CIF, DIR3, UTEs) e indicadores objetivos
            de concentración, modificados y recurrencia de contratos menores.
          </p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => void loadData()}>
          Actualizar
        </button>
      </div>

      {overview && (
        <div className="kpi-grid" style={{ marginBottom: '1rem' }}>
          <div className="kpi-card">
            <span className="kpi-label">Contratos PLACSP</span>
            <strong className="kpi-value">{overview.totals.contracts.toLocaleString('es-ES')}</strong>
            <span className="kpi-sub">
              Menores: {overview.totals.minorContracts} · Adjudicado: {fmtEur(overview.totals.totalAwardedEur)}
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Subvenciones BDNS</span>
            <strong className="kpi-value">{overview.totals.subsidyGrants.toLocaleString('es-ES')}</strong>
            <span className="kpi-sub">
              Convocatorias: {overview.totals.subsidyCalls} ({overview.totals.mrrCalls} MRR) · Concedido:{' '}
              {fmtEur(overview.totals.totalGrantedEur)}
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Indicadores objetivos</span>
            <strong className="kpi-value">
              HHI {overview.indicators.hhiConcentration.toLocaleString('es-ES')}
            </strong>
            <span className="kpi-sub">
              Modificados: {overview.indicators.modifiedContractsPct}% · Licitador único:{' '}
              {overview.indicators.singleBidderPct !== null
                ? `${overview.indicators.singleBidderPct}%`
                : '—'}
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Entidades normalizadas</span>
            <strong className="kpi-value">{overview.totals.organizations.toLocaleString('es-ES')}</strong>
            <span className="kpi-sub">
              Alias aprobados: {overview.totals.approvedAliases} · En cola IA: {overview.totals.pendingAliases}
            </span>
          </div>
        </div>
      )}

      <div className="filter-bar" style={{ marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
        <div className="tabs-inline" style={{ display: 'flex', gap: '0.35rem' }}>
          {(
            [
              ['contratos', `Contratos PLACSP (${contracts.length})`],
              ['subvenciones', `Subvenciones BDNS (${calls.length + grants.length})`],
              ['indicadores', 'Concentración y alertas'],
              ['entidades', `Entidades NIF/DIR3 (${entities.length})`],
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

        {subView === 'contratos' && (
          <>
            <select value={feedKind} onChange={(e) => setFeedKind(e.target.value)}>
              <option value="all">Licitaciones + menores</option>
              <option value="licitacion">Solo licitaciones</option>
              <option value="contrato_menor">Solo contratos menores</option>
            </select>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.84rem' }}>
              <input
                type="checkbox"
                checked={onlyModified}
                onChange={(e) => setOnlyModified(e.target.checked)}
              />
              Solo con modificados
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.84rem' }}>
              <input
                type="checkbox"
                checked={onlySingleBidder}
                onChange={(e) => setOnlySingleBidder(e.target.checked)}
              />
              Licitador único
            </label>
          </>
        )}

        {subView === 'subvenciones' && (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.84rem' }}>
            <input
              type="checkbox"
              checked={onlyMrr}
              onChange={(e) => setOnlyMrr(e.target.checked)}
            />
            Solo Fondos MRR (NextGen)
          </label>
        )}

        {subView !== 'indicadores' && (
          <input
            type="search"
            placeholder="Buscar expediente, NIF, empresa, órgano o BDNS..."
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            style={{ minWidth: '240px' }}
          />
        )}
      </div>

      {error && <div className="alert-err">{error}</div>}
      {loading && <p className="muted">Cargando contratación pública y subvenciones…</p>}

      {!loading && subView === 'contratos' && (
        <div>
          {contracts.length === 0 ? (
            <div className="empty-box">
              No hay contratos cargados con estos filtros. Ejecuta{' '}
              <code>npm run worker -- ingest-placsp --feed=all --max-pages=1</code>.
            </div>
          ) : (
            <div style={{ display: 'grid', gap: '0.7rem' }}>
              {contracts.map((c) => (
                <article key={c.id} className="card" style={{ padding: '0.85rem 1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                      <span className="pill">{c.feedKind === 'contrato_menor' ? 'Contrato menor' : 'Licitación'}</span>
                      <span className="pill">{c.expediente}</span>
                      <span className="pill">{PROCEDURE_LABELS[c.procedureType] ?? c.procedureType}</span>
                      <span className="pill">{policyAreaLabels[c.policyArea] ?? c.policyArea}</span>
                      {c.isUte && <span className="pill pill-warn">UTE</span>}
                      {c.offersReceived === 1 && <span className="pill pill-warn">1 oferta</span>}
                      {c.overrunPct !== null && c.overrunPct > 0 && (
                        <span className="pill pill-err">Sobrecoste +{c.overrunPct}%</span>
                      )}
                    </div>
                    <span className="muted" style={{ fontSize: '0.82rem' }}>
                      {fmtDate(c.awardedAt ?? c.publishedAt)}
                    </span>
                  </div>

                  <h3 style={{ margin: '0.45rem 0 0.35rem', fontSize: '0.98rem' }}>{c.title}</h3>

                  <div style={{ display: 'flex', gap: '0.9rem', flexWrap: 'wrap', fontSize: '0.84rem', alignItems: 'center' }}>
                    <span className="muted">
                      Órgano: <strong>{c.contractingBodyName}</strong>
                      {c.contractingBodyDir3 ? ` (${c.contractingBodyDir3})` : ''}
                    </span>
                    {c.awardeeName && (
                      <span className="muted">
                        Adjudicatario: <strong>{c.awardeeName}</strong>
                        {c.awardeeTaxId ? ` [${c.awardeeTaxId}]` : ''}
                      </span>
                    )}
                    <span>
                      Importe: <strong>{fmtEur(c.finalAmountEur ?? c.awardAmountEur ?? c.budgetAmountEur)}</strong>
                    </span>
                    <a
                      href={c.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      style={{ marginLeft: 'auto', fontSize: '0.82rem' }}
                    >
                      PLACSP ↗
                    </a>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {!loading && subView === 'subvenciones' && (
        <div style={{ display: 'grid', gap: '1.25rem' }}>
          <div>
            <h3 style={{ marginBottom: '0.5rem' }}>Concesiones a beneficiarios ({grants.length})</h3>
            {grants.length === 0 ? (
              <div className="empty-box">
                Sin concesiones cargadas. Ejecuta <code>npm run worker -- ingest-bdns --target=all --pages=1</code>.
              </div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Beneficiario</th>
                    <th>NIF/CIF</th>
                    <th>Convocatoria / BDNS</th>
                    <th>Importe</th>
                  </tr>
                </thead>
                <tbody>
                  {grants.map((g) => (
                    <tr key={g.id}>
                      <td>{fmtDate(g.grantedAt)}</td>
                      <td><strong>{g.beneficiaryName}</strong></td>
                      <td><code>{g.beneficiaryTaxId ?? '—'}</code></td>
                      <td>
                        <a href={g.sourceUrl} target="_blank" rel="noreferrer">
                          BDNS {g.bdnsCode}
                        </a>
                        {g.callTitle ? ` — ${g.callTitle.slice(0, 75)}` : ''}
                      </td>
                      <td><strong>{fmtEur(g.amountEur)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div>
            <h3 style={{ marginBottom: '0.5rem' }}>Convocatorias registradas ({calls.length})</h3>
            {calls.length === 0 ? (
              <div className="empty-box">Sin convocatorias BDNS cargadas.</div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>BDNS</th>
                    <th>Título</th>
                    <th>Órgano convocante</th>
                    <th>Presupuesto</th>
                    <th>MRR</th>
                  </tr>
                </thead>
                <tbody>
                  {calls.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <a href={c.sourceUrl} target="_blank" rel="noreferrer">
                          <code>{c.bdnsCode}</code>
                        </a>
                      </td>
                      <td>{c.title}</td>
                      <td>{c.grantingBodyName}</td>
                      <td>{fmtEur(c.budgetAmountEur)}</td>
                      <td>{c.isMrr ? <span className="pill pill-ok">NextGen</span> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {!loading && subView === 'indicadores' && overview && (
        <div style={{ display: 'grid', gap: '1.25rem' }}>
          <div>
            <h3 style={{ marginBottom: '0.5rem' }}>
              Concentración de adjudicatarios (HHI: {overview.indicators.hhiConcentration})
            </h3>
            {overview.indicators.topAwardees.length === 0 ? (
              <div className="empty-box">Aún no hay adjudicaciones suficientes para calcular concentración.</div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Adjudicatario</th>
                    <th>NIF/CIF</th>
                    <th>Contratos</th>
                    <th>Importe total</th>
                    <th>Cuota</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.indicators.topAwardees.map((a) => (
                    <tr key={a.key}>
                      <td><strong>{a.awardeeName}</strong></td>
                      <td><code>{a.awardeeTaxId ?? '—'}</code></td>
                      <td>{a.contractsCount}</td>
                      <td>{fmtEur(a.totalAmountEur)}</td>
                      <td><span className="pill">{a.sharePct}%</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div>
            <h3 style={{ marginBottom: '0.5rem' }}>
              Recurrencia de contratos menores (≥ 3 al mismo adjudicatario por el mismo órgano)
            </h3>
            {overview.indicators.minorRecurrenceFlags.length === 0 ? (
              <div className="empty-box">
                Sin patrones de recurrencia de contratos menores detectados en los datos cargados.
              </div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Órgano de contratación</th>
                    <th>Adjudicatario</th>
                    <th>NIF/CIF</th>
                    <th>Nº menores</th>
                    <th>Acumulado</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.indicators.minorRecurrenceFlags.map((flag, i) => (
                    <tr key={i}>
                      <td>{flag.contractingBodyName}</td>
                      <td><strong>{flag.awardeeName}</strong></td>
                      <td><code>{flag.awardeeTaxId ?? '—'}</code></td>
                      <td><span className="pill pill-warn">{flag.minorContractsCount}</span></td>
                      <td><strong>{fmtEur(flag.totalMinorAmountEur)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {!loading && subView === 'entidades' && (
        <div>
          {entities.length === 0 ? (
            <div className="empty-box">No hay entidades registradas aún.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Entidad</th>
                  <th>Tipo</th>
                  <th>NIF/CIF</th>
                  <th>DIR3</th>
                  <th>Contratos ganados</th>
                  <th>Subvenciones</th>
                </tr>
              </thead>
              <tbody>
                {entities.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <strong>{e.name}</strong>{' '}
                      {e.isIbex35 && <span className="pill">IBEX 35</span>}{' '}
                      {e.isStateOwned && <span className="pill">SEPI/Pública</span>}
                    </td>
                    <td>{e.orgType}</td>
                    <td><code>{e.taxId ?? '—'}</code></td>
                    <td><code>{e.dir3Code ?? '—'}</code></td>
                    <td>
                      {e.contractsWonCount > 0
                        ? `${e.contractsWonCount} (${fmtEur(e.contractsWonEur)})`
                        : '—'}
                    </td>
                    <td>
                      {e.grantsCount > 0 ? `${e.grantsCount} (${fmtEur(e.grantsEur)})` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
