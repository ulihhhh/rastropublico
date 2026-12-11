import { useCallback, useEffect, useState } from 'react';
import {
  fetchParliamentInitiativeDetail,
  fetchParliamentInitiatives,
  fetchParliamentOverview,
  fetchParliamentTraceability,
  fetchParliamentVoteDetail,
  fetchParliamentVotes,
  type OverviewResponse,
  type ParliamentInitiativeDetailResponse,
  type ParliamentInitiativeRow,
  type ParliamentOverviewResponse,
  type ParliamentTraceabilityRow,
  type ParliamentVoteDetailResponse,
  type ParliamentVoteRow,
} from './api';

type SubView = 'iniciativas' | 'votaciones' | 'trazabilidad' | 'grupos';

const STATUS_META: Record<string, { label: string; tone: string }> = {
  aprobada: { label: 'Aprobada', tone: 'ok' },
  en_tramitacion: { label: 'En tramitación', tone: 'warn' },
  vetada_senado: { label: 'Vetada en Senado', tone: 'err' },
  rechazada: { label: 'Rechazada', tone: 'err' },
  retirada: { label: 'Retirada', tone: 'muted' },
  caducada: { label: 'Caducada', tone: 'muted' },
  otra: { label: 'Otra', tone: 'muted' },
};

const TYPE_LABELS: Record<string, string> = {
  proyecto_ley: 'Proyecto de Ley',
  proposicion_ley: 'Proposición de Ley',
  real_decreto_ley: 'Real Decreto-ley',
  proposicion_no_de_ley: 'PNL',
  mocion: 'Moción',
  reforma_estatuto: 'Reforma Estatuto',
  reforma_constitucional: 'Reforma Constitucional',
  other: 'Iniciativa',
};

const SENATE_OUTCOME_LABELS: Record<string, { label: string; tone: string }> = {
  vetoed: { label: 'Veto del Senado', tone: 'err' },
  amended: { label: 'Con enmiendas', tone: 'warn' },
  approved_without_amendments: { label: 'Aprobado sin enmiendas', tone: 'ok' },
};

const RELATION_LABELS: Record<string, { label: string; tone: string }> = {
  proposes: { label: 'Impulsa iniciativa', tone: 'ok' },
  votes_in_favor: { label: 'Vota SÍ', tone: 'ok' },
  votes_against: { label: 'Vota NO', tone: 'err' },
  abstains: { label: 'Se abstiene', tone: 'warn' },
  amends: { label: 'Enmienda', tone: 'warn' },
  vetoes: { label: 'Veta', tone: 'err' },
  related: { label: 'Relacionado', tone: 'muted' },
};

interface ParliamentTabProps {
  parties: OverviewResponse['parties'];
  policyAreaLabels: Record<string, string>;
}

export function ParliamentTab({ parties, policyAreaLabels }: ParliamentTabProps) {
  const [subView, setSubView] = useState<SubView>('iniciativas');
  const [chamber, setChamber] = useState<string>('all');
  const [legislature, setLegislature] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [partyFilter, setPartyFilter] = useState<string>('all');
  const [searchQ, setSearchQ] = useState<string>('');
  const [includePendingLinks, setIncludePendingLinks] = useState<boolean>(false);

  const [overview, setOverview] = useState<ParliamentOverviewResponse | null>(null);
  const [initiatives, setInitiatives] = useState<ParliamentInitiativeRow[]>([]);
  const [votes, setVotes] = useState<ParliamentVoteRow[]>([]);
  const [traceability, setTraceability] = useState<ParliamentTraceabilityRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedInitId, setSelectedInitId] = useState<number | null>(null);
  const [initDetail, setInitDetail] = useState<ParliamentInitiativeDetailResponse | null>(null);
  const [selectedVoteId, setSelectedVoteId] = useState<number | null>(null);
  const [voteDetail, setVoteDetail] = useState<ParliamentVoteDetailResponse | null>(null);
  const [voteGroupFilter, setVoteGroupFilter] = useState<string>('all');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, inits, vts, tr] = await Promise.all([
        fetchParliamentOverview({ chamber, legislature }),
        fetchParliamentInitiatives({
          chamber,
          legislature,
          status: statusFilter,
          party: partyFilter,
          q: searchQ,
          limit: 50,
        }),
        fetchParliamentVotes({ chamber, legislature, q: searchQ, limit: 50 }),
        fetchParliamentTraceability({
          party: partyFilter,
          includePending: includePendingLinks,
        }),
      ]);
      setOverview(ov);
      setInitiatives(inits.data);
      setVotes(vts.data);
      setTraceability(tr.data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [chamber, legislature, statusFilter, partyFilter, searchQ, includePendingLinks]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!selectedInitId) {
      setInitDetail(null);
      return;
    }
    void fetchParliamentInitiativeDetail(selectedInitId)
      .then(setInitDetail)
      .catch((err) => setError((err as Error).message));
  }, [selectedInitId]);

  useEffect(() => {
    if (!selectedVoteId) {
      setVoteDetail(null);
      return;
    }
    void fetchParliamentVoteDetail(selectedVoteId, voteGroupFilter)
      .then(setVoteDetail)
      .catch((err) => setError((err as Error).message));
  }, [selectedVoteId, voteGroupFilter]);

  const fmtDate = (iso: string | null) =>
    iso ? new Date(iso).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>Actividad parlamentaria — Congreso y Senado</h2>
          <p className="muted">
            Iniciativas legislativas, tramitación, enmiendas y vetos en el Senado, votaciones
            nominales del Pleno y trazabilidad frente a los compromisos electorales del 29-N.
          </p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => void loadData()}>
          Actualizar
        </button>
      </div>

      {overview && (
        <div className="kpi-grid" style={{ marginBottom: '1rem' }}>
          <div className="kpi-card">
            <span className="kpi-label">Iniciativas registradas</span>
            <strong className="kpi-value">{overview.totals.initiatives}</strong>
            <span className="kpi-sub">
              Congreso: {overview.totals.congresoInitiatives} · Senado: {overview.totals.senadoInitiatives}
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Votaciones del Pleno</span>
            <strong className="kpi-value">{overview.totals.votes}</strong>
            <span className="kpi-sub">Aprobadas: {overview.totals.passedVotes}</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Votos nominales</span>
            <strong className="kpi-value">{overview.totals.nominalRecords.toLocaleString('es-ES')}</strong>
            <span className="kpi-sub">Trazabilidad por escaño y grupo</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Cruces con compromisos</span>
            <strong className="kpi-value">{overview.totals.approvedLinks}</strong>
            <span className="kpi-sub">Pendientes en cola IA: {overview.totals.pendingLinks}</span>
          </div>
        </div>
      )}

      <div className="filter-bar" style={{ marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
        <div className="tabs-inline" style={{ display: 'flex', gap: '0.35rem' }}>
          {(
            [
              ['iniciativas', `Iniciativas (${initiatives.length})`],
              ['votaciones', `Votaciones (${votes.length})`],
              ['trazabilidad', `Trazabilidad voto ↔ programa (${traceability.length})`],
              ['grupos', `Grupos y cohesión (${overview?.groups.length ?? 0})`],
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

        <select value={chamber} onChange={(e) => setChamber(e.target.value)}>
          <option value="all">Todas las cámaras</option>
          <option value="congreso">Congreso</option>
          <option value="senado">Senado</option>
        </select>

        <select value={legislature} onChange={(e) => setLegislature(e.target.value)}>
          <option value="all">Todas las legislaturas</option>
          <option value="XVI">XVI Legislatura</option>
          <option value="XV">XV Legislatura</option>
        </select>

        {subView === 'iniciativas' && (
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">Todos los estados</option>
            <option value="en_tramitacion">En tramitación</option>
            <option value="aprobada">Aprobada</option>
            <option value="vetada_senado">Vetada en Senado</option>
            <option value="rechazada">Rechazada</option>
          </select>
        )}

        {(subView === 'iniciativas' || subView === 'trazabilidad') && (
          <select value={partyFilter} onChange={(e) => setPartyFilter(e.target.value)}>
            <option value="all">Todos los partidos</option>
            {parties.map((p) => (
              <option key={p.slug} value={p.slug}>
                {p.shortName}
              </option>
            ))}
          </select>
        )}

        {subView === 'trazabilidad' && (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.85rem' }}>
            <input
              type="checkbox"
              checked={includePendingLinks}
              onChange={(e) => setIncludePendingLinks(e.target.checked)}
            />
            Incluir pendientes de curación
          </label>
        )}

        {(subView === 'iniciativas' || subView === 'votaciones') && (
          <input
            type="search"
            placeholder="Buscar expediente, ley o tema..."
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            style={{ minWidth: '220px' }}
          />
        )}
      </div>

      {error && <div className="alert-err">{error}</div>}
      {loading && <p className="muted">Cargando datos parlamentarios…</p>}

      {!loading && subView === 'iniciativas' && (
        <div>
          {initiatives.length === 0 ? (
            <div className="empty-box">
              No hay iniciativas parlamentarias cargadas con estos filtros. Ejecuta{' '}
              <code>npm run worker -- ingest-congress --legislature=XV</code> o{' '}
              <code>npm run worker -- ingest-senate --legislature=XV</code>.
            </div>
          ) : (
            <div className="list-stack" style={{ display: 'grid', gap: '0.75rem' }}>
              {initiatives.map((init) => {
                const st = STATUS_META[init.status] ?? STATUS_META.otra;
                const senOut = init.senateOutcome ? SENATE_OUTCOME_LABELS[init.senateOutcome] : null;
                return (
                  <article key={init.id} className="card" style={{ padding: '0.9rem 1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
                        <span className="pill">{init.chamber === 'congreso' ? 'Congreso' : 'Senado'} · {init.legislature}</span>
                        <span className="pill">{init.expediente}</span>
                        <span className="pill">{TYPE_LABELS[init.initiativeType] ?? init.initiativeType}</span>
                        <span className={`pill pill-${st.tone}`}>{st.label}</span>
                        {senOut && <span className={`pill pill-${senOut.tone}`}>{senOut.label}</span>}
                        <span className="pill">
                          {policyAreaLabels[init.policyArea] ?? init.policyArea}
                        </span>
                      </div>
                      <span className="muted" style={{ fontSize: '0.82rem' }}>
                        {fmtDate(init.presentedAt)}
                      </span>
                    </div>

                    <h3 style={{ margin: '0.5rem 0 0.35rem', fontSize: '1rem' }}>{init.title}</h3>

                    <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', fontSize: '0.85rem', alignItems: 'center' }}>
                      {init.authorRaw && (
                        <span className="muted">
                          Autor: <strong>{init.authorPartyShortName ?? init.authorRaw}</strong>
                        </span>
                      )}
                      {init.amendmentsCount > 0 && (
                        <span className="muted">Enmiendas: <strong>{init.amendmentsCount}</strong></span>
                      )}
                      {init.relatedCongresoExpediente && (
                        <span className="muted">
                          Origen Congreso: <code>{init.relatedCongresoExpediente}</code>
                        </span>
                      )}
                      {init.boeId && (
                        <span className="pill pill-ok">BOE: {init.boeId}</span>
                      )}
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ marginLeft: 'auto', padding: '0.25rem 0.6rem', fontSize: '0.8rem' }}
                        onClick={() => setSelectedInitId(selectedInitId === init.id ? null : init.id)}
                      >
                        {selectedInitId === init.id ? 'Ocultar detalle' : 'Ver tramitación y votos'}
                      </button>
                      <a href={init.sourceUrl} target="_blank" rel="noreferrer" style={{ fontSize: '0.82rem' }}>
                        Fuente oficial ↗
                      </a>
                    </div>

                    {selectedInitId === init.id && initDetail && (
                      <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border)' }}>
                        {initDetail.initiative.tramitacionSteps.length > 0 && (
                          <div style={{ marginBottom: '0.6rem' }}>
                            <strong style={{ fontSize: '0.85rem' }}>Tramitación:</strong>
                            <ul style={{ margin: '0.3rem 0 0 1.2rem', fontSize: '0.83rem' }}>
                              {initDetail.initiative.tramitacionSteps.map((s, idx) => (
                                <li key={idx}>
                                  {s.date ? `[${s.date}] ` : ''}
                                  {s.description}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {initDetail.initiative.amendmentsMeta.length > 0 && (
                          <div style={{ marginBottom: '0.6rem' }}>
                            <strong style={{ fontSize: '0.85rem' }}>Enmiendas / vetos registrados:</strong>
                            <ul style={{ margin: '0.3rem 0 0 1.2rem', fontSize: '0.83rem' }}>
                              {initDetail.initiative.amendmentsMeta.slice(0, 10).map((a, idx) => (
                                <li key={idx}>
                                  {a.author ? <strong>{a.author}: </strong> : null}
                                  {a.summary ?? 'Enmienda'} {a.status ? `(${a.status})` : ''}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {initDetail.votes.length > 0 && (
                          <div style={{ marginBottom: '0.6rem' }}>
                            <strong style={{ fontSize: '0.85rem' }}>Votaciones vinculadas:</strong>
                            <div style={{ display: 'grid', gap: '0.35rem', marginTop: '0.3rem' }}>
                              {initDetail.votes.map((v) => (
                                <div key={v.id} style={{ fontSize: '0.83rem' }}>
                                  <span className={`pill pill-${v.passed ? 'ok' : 'err'}`}>
                                    {v.passed ? 'Aprobada' : 'Rechazada'} ({v.yesCount} Sí / {v.noCount} No / {v.abstainCount} Abst.)
                                  </span>{' '}
                                  {fmtDate(v.voteDate)} — {v.title}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        {initDetail.commitmentLinks.length > 0 && (
                          <div>
                            <strong style={{ fontSize: '0.85rem' }}>Compromisos 29-N vinculados:</strong>
                            <ul style={{ margin: '0.3rem 0 0 1.2rem', fontSize: '0.83rem' }}>
                              {initDetail.commitmentLinks.map((cl) => (
                                <li key={cl.id}>
                                  <strong>{cl.partyShortName}</strong> ({cl.commitmentCode}): {cl.commitmentSummary}{' '}
                                  <span className="pill">{cl.reviewStatus}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {!loading && subView === 'votaciones' && (
        <div>
          {votes.length === 0 ? (
            <div className="empty-box">
              No hay votaciones nominales cargadas con estos filtros.
            </div>
          ) : (
            <div className="list-stack" style={{ display: 'grid', gap: '0.75rem' }}>
              {votes.map((v) => (
                <article key={v.id} className="card" style={{ padding: '0.9rem 1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <span className="pill">{v.chamber === 'congreso' ? 'Congreso' : 'Senado'} · {v.legislature}</span>
                      <span className={`pill pill-${v.passed ? 'ok' : 'err'}`}>
                        {v.passed ? 'APROBADA' : 'RECHAZADA'}
                      </span>
                      {v.expedienteRef && <span className="pill">Exp. {v.expedienteRef}</span>}
                      <span className="pill">{policyAreaLabels[v.policyArea] ?? v.policyArea}</span>
                    </div>
                    <span className="muted" style={{ fontSize: '0.82rem' }}>{fmtDate(v.voteDate)}</span>
                  </div>

                  <h3 style={{ margin: '0.45rem 0 0.25rem', fontSize: '1rem' }}>{v.title}</h3>
                  {v.subject && v.subject !== v.title && (
                    <p className="muted" style={{ margin: '0 0 0.5rem', fontSize: '0.85rem' }}>{v.subject}</p>
                  )}

                  <div style={{ display: 'flex', gap: '0.85rem', flexWrap: 'wrap', fontSize: '0.85rem', marginBottom: '0.5rem' }}>
                    <strong style={{ color: '#166534' }}>Sí: {v.yesCount}</strong>
                    <strong style={{ color: '#991b1b' }}>No: {v.noCount}</strong>
                    <strong style={{ color: '#92400e' }}>Abstención: {v.abstainCount}</strong>
                    <span className="muted">No votan: {v.noVoteCount}</span>
                  </div>

                  {v.groupSummary.length > 0 && (
                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
                      {v.groupSummary.map((g) => {
                        const tone =
                          g.majorityVote === 'yes'
                            ? 'ok'
                            : g.majorityVote === 'no'
                              ? 'err'
                              : g.majorityVote === 'abstain' || g.majorityVote === 'split'
                                ? 'warn'
                                : 'muted';
                        return (
                          <span key={g.groupCode} className={`pill pill-${tone}`} style={{ fontSize: '0.78rem' }}>
                            {g.groupCode}: {g.yes}S / {g.no}N / {g.abstain}A
                          </span>
                        );
                      })}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: '0.25rem 0.6rem', fontSize: '0.8rem' }}
                      onClick={() => {
                        setVoteGroupFilter('all');
                        setSelectedVoteId(selectedVoteId === v.id ? null : v.id);
                      }}
                    >
                      {selectedVoteId === v.id ? 'Ocultar votos nominales' : 'Ver desglose nominal'}
                    </button>
                    <a href={v.sourceUrl} target="_blank" rel="noreferrer" style={{ fontSize: '0.82rem' }}>
                      Acta / Datos Abiertos ↗
                    </a>
                  </div>

                  {selectedVoteId === v.id && voteDetail && (
                    <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border)' }}>
                      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.5rem' }}>
                        <strong style={{ fontSize: '0.85rem' }}>
                          Votos nominales ({voteDetail.records.length}):
                        </strong>
                        <select
                          value={voteGroupFilter}
                          onChange={(e) => setVoteGroupFilter(e.target.value)}
                          style={{ fontSize: '0.82rem' }}
                        >
                          <option value="all">Todos los grupos</option>
                          {v.groupSummary.map((g) => (
                            <option key={g.groupCode} value={g.groupCode}>
                              {g.groupCode}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div style={{ maxHeight: '220px', overflowY: 'auto', fontSize: '0.82rem' }}>
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>Parlamentario</th>
                              <th>Grupo</th>
                              <th>Escaño</th>
                              <th>Voto</th>
                            </tr>
                          </thead>
                          <tbody>
                            {voteDetail.records.map((r) => (
                              <tr key={r.id}>
                                <td>{r.legislatorName}</td>
                                <td>{r.groupCode}</td>
                                <td>{r.seat ?? '—'}</td>
                                <td>
                                  <span
                                    className={`pill pill-${
                                      r.voteCast === 'yes'
                                        ? 'ok'
                                        : r.voteCast === 'no'
                                          ? 'err'
                                          : r.voteCast === 'abstain'
                                            ? 'warn'
                                            : 'muted'
                                    }`}
                                  >
                                    {r.rawVote}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {!loading && subView === 'trazabilidad' && (
        <div>
          {traceability.length === 0 ? (
            <div className="empty-box">
              No hay cruces aprobados todavía. Ejecuta <code>npm run worker -- match-parliament</code>{' '}
              y aprueba los candidatos desde la pestaña <strong>Curación IA</strong> (o marca
              «Incluir pendientes de curación»).
            </div>
          ) : (
            <div className="list-stack" style={{ display: 'grid', gap: '0.65rem' }}>
              {traceability.map((row) => {
                const rel = RELATION_LABELS[row.relationType] ?? RELATION_LABELS.related;
                return (
                  <article key={row.id} className="card" style={{ padding: '0.85rem 1rem' }}>
                    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
                      <span
                        className="pill"
                        style={{ backgroundColor: row.partyColorHex, color: '#fff', border: 'none' }}
                      >
                        {row.partyShortName}
                      </span>
                      <span className={`pill pill-${rel.tone}`}>{rel.label}</span>
                      <span className="pill">{row.commitmentCode}</span>
                      <span className="pill">Score {Number(row.score).toFixed(2)}</span>
                      <span className={`pill pill-${row.reviewStatus === 'approved' ? 'ok' : 'warn'}`}>
                        {row.reviewStatus === 'approved' ? 'Verificado' : 'Pendiente IA'}
                      </span>
                    </div>
                    <p style={{ margin: '0.45rem 0 0.25rem', fontWeight: 600, fontSize: '0.92rem' }}>
                      Compromiso 29-N: {row.commitmentSummary}
                    </p>
                    <p className="muted" style={{ margin: '0 0 0.35rem', fontSize: '0.85rem' }}>
                      {row.rationale}
                    </p>
                    <div style={{ display: 'flex', gap: '0.75rem', fontSize: '0.82rem', flexWrap: 'wrap' }}>
                      {row.initiativeTitle && row.initiativeSourceUrl && (
                        <a href={row.initiativeSourceUrl} target="_blank" rel="noreferrer">
                          Iniciativa {row.initiativeExpediente}: {row.initiativeTitle.slice(0, 75)} ↗
                        </a>
                      )}
                      {row.voteTitle && row.voteSourceUrl && (
                        <a href={row.voteSourceUrl} target="_blank" rel="noreferrer">
                          Votación ({fmtDate(row.voteDate)}): {row.voteTitle.slice(0, 75)} ↗
                        </a>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {!loading && subView === 'grupos' && overview && (
        <div style={{ display: 'grid', gap: '1.25rem' }}>
          {overview.partyVoteStats.length > 0 && (
            <div>
              <h3 style={{ marginBottom: '0.5rem' }}>Disciplina y sentido del voto por partido</h3>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Partido</th>
                    <th>Votaciones</th>
                    <th>Sí</th>
                    <th>No</th>
                    <th>Abstención</th>
                    <th>Dividido</th>
                    <th>Cohesión</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.partyVoteStats.map((s) => (
                    <tr key={s.partySlug}>
                      <td><strong>{s.partySlug}</strong></td>
                      <td>{s.votesParticipated}</td>
                      <td>{s.votedYes}</td>
                      <td>{s.votedNo}</td>
                      <td>{s.abstained}</td>
                      <td>{s.splitVotes}</td>
                      <td><span className="pill pill-ok">{s.cohesionPct}%</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div>
            <h3 style={{ marginBottom: '0.5rem' }}>Grupos parlamentarios registrados</h3>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Cámara</th>
                  <th>Leg.</th>
                  <th>Código</th>
                  <th>Grupo Parlamentario</th>
                  <th>Partido principal</th>
                  <th>Escaños</th>
                </tr>
              </thead>
              <tbody>
                {overview.groups.map((g) => (
                  <tr key={g.id}>
                    <td>{g.chamber === 'congreso' ? 'Congreso' : 'Senado'}</td>
                    <td>{g.legislature}</td>
                    <td><code>{g.code}</code></td>
                    <td>{g.name}</td>
                    <td>
                      {g.partyShortName ? (
                        <span
                          className="pill"
                          style={{
                            backgroundColor: g.partyColorHex ?? undefined,
                            color: g.partyColorHex ? '#fff' : undefined,
                          }}
                        >
                          {g.partyShortName}
                        </span>
                      ) : (
                        <span className="muted">Multi-partido ({g.memberPartySlugs.join(', ')})</span>
                      )}
                    </td>
                    <td>{g.seatCount ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
