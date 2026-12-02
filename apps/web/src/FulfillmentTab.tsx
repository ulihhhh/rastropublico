import { useCallback, useEffect, useState } from 'react';
import { fetchFulfillment, type FulfillmentResponse } from './api';

interface FulfillmentTabProps {
  policyAreaLabels: Record<string, string>;
  relationTypeLabels: Record<string, string>;
}

export function FulfillmentTab({
  policyAreaLabels,
  relationTypeLabels,
}: FulfillmentTabProps) {
  const [term, setTerm] = useState('all');
  const [data, setData] = useState<FulfillmentResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedParty, setExpandedParty] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchFulfillment(term);
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [term]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>Panel agregado de cumplimiento por partido y legislatura</h2>
          <p className="muted">
            Seguimiento verificable de compromisos publicados frente a disposiciones reales del BOE.
            Un compromiso solo cambia de estado tras aprobación humana y verificación literal contra
            el XML oficial (y solo se atribuye acción ejecutiva del BOE a partidos en el Gobierno
            activo de cada mandato).
          </p>
        </div>
      </div>

      {error && <div className="banner error">{error}</div>}

      <div className="filters-bar">
        <select
          className="select"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          aria-label="Filtrar por mandato de Gobierno"
        >
          <option value="all">Todos los mandatos</option>
          {(data?.terms ?? []).map((t) => (
            <option key={t.slug} value={t.slug}>
              {t.name} ({t.legislature} Leg.)
            </option>
          ))}
        </select>
        {data?.selectedTerm && (
          <span className="muted" style={{ fontSize: '0.86rem' }}>
            Gobierno activo en este tramo:{' '}
            <strong>{data.selectedTerm.governingPartySlugs.join(', ').toUpperCase()}</strong>
            {' · desde '}
            {new Date(data.selectedTerm.startsAt).toLocaleDateString('es-ES')}
            {data.selectedTerm.endsAt
              ? ` hasta ${new Date(data.selectedTerm.endsAt).toLocaleDateString('es-ES')}`
              : ' (en vigor)'}
          </span>
        )}
      </div>

      {loading && <p className="loading">Calculando métricas de cumplimiento...</p>}

      {!loading && data && (
        <>
          <div className="kpi-grid" style={{ marginBottom: '1.25rem' }}>
            <article className="kpi">
              <span className="kpi-label">Compromisos monitorizados</span>
              <strong className="kpi-value">
                {data.totals.commitmentsPublished.toLocaleString('es-ES')}
              </strong>
              <span className="kpi-sub">{data.byParty.length} partidos con programa extraído</span>
            </article>
            <article className="kpi">
              <span className="kpi-label">Con avance verificado</span>
              <strong className="kpi-value">{data.totals.activeCount}</strong>
              <span className="kpi-sub">
                {data.totals.statusCounts.enacted} cumplidos ·{' '}
                {data.totals.statusCounts.in_progress} en curso ·{' '}
                {data.totals.statusCounts.partial} parciales
              </span>
            </article>
            <article className="kpi">
              <span className="kpi-label">Cruces BOE aprobados</span>
              <strong className="kpi-value">{data.totals.approvedBoeMatches}</strong>
              <span className="kpi-sub">
                {data.totals.verifiedBoeQuotes} con cita literal verificada en XML
              </span>
            </article>
            <article className="kpi">
              <span className="kpi-label">Actividad BOE en el tramo</span>
              <strong className="kpi-value">{data.totals.boeRelevantCount}</strong>
              <span className="kpi-sub">
                normas sustantivas de {data.totals.boeActsCount} totales
              </span>
            </article>
          </div>

          <h3 className="subhead">Desglose por partido</h3>
          <div className="fulfillment-list">
            {data.byParty.map((row) => {
              const total = Math.max(1, row.totalCommitments);
              const enactedPct = (row.statusCounts.enacted / total) * 100;
              const inProgPct = (row.statusCounts.in_progress / total) * 100;
              const partialPct = (row.statusCounts.partial / total) * 100;
              const contraPct = (row.statusCounts.contradicted / total) * 100;
              const isOpen = expandedParty === row.party.slug;

              return (
                <article key={row.party.slug} className="fulfillment-card">
                  <div className="fulfillment-head">
                    <div className="item-meta" style={{ marginBottom: 0 }}>
                      <span
                        className="swatch"
                        style={{ backgroundColor: row.party.colorHex, marginRight: 0 }}
                      />
                      <strong>{row.party.shortName}</strong>
                      <span className="muted">
                        {row.party.fullName} · {row.party.seatsCongress29n} escaños
                      </span>
                      <span className={row.isGoverningInTerm ? 'badge ok' : 'badge muted'}>
                        {row.isGoverningInTerm
                          ? 'Gobierno activo en el tramo'
                          : 'Fuera del Ejecutivo en el tramo'}
                      </span>
                    </div>
                    <div className="item-meta" style={{ marginBottom: 0 }}>
                      <strong>{row.activeCount}</strong>
                      <span className="muted">/ {row.totalCommitments} con avance</span>
                      <span className="badge ok">{row.approvedBoeMatches} cruces BOE</span>
                      {row.verifiedBoeQuotes > 0 && (
                        <span className="badge ok">✓ {row.verifiedBoeQuotes} citas XML</span>
                      )}
                    </div>
                  </div>

                  <div
                    className="progress-track"
                    role="img"
                    aria-label={`Avance de ${row.party.shortName}: ${row.progressRatePct} %`}
                  >
                    {enactedPct > 0 && (
                      <div
                        className="progress-seg seg-enacted"
                        style={{ width: `${Math.max(enactedPct, 1)}%` }}
                        title={`Cumplidos: ${row.statusCounts.enacted}`}
                      />
                    )}
                    {inProgPct > 0 && (
                      <div
                        className="progress-seg seg-inprogress"
                        style={{ width: `${Math.max(inProgPct, 1.5)}%` }}
                        title={`En curso: ${row.statusCounts.in_progress}`}
                      />
                    )}
                    {partialPct > 0 && (
                      <div
                        className="progress-seg seg-partial"
                        style={{ width: `${Math.max(partialPct, 1)}%` }}
                        title={`Parciales: ${row.statusCounts.partial}`}
                      />
                    )}
                    {contraPct > 0 && (
                      <div
                        className="progress-seg seg-contra"
                        style={{ width: `${Math.max(contraPct, 1)}%` }}
                        title={`Contradichos: ${row.statusCounts.contradicted}`}
                      />
                    )}
                  </div>

                  <div className="fulfillment-meta-row">
                    <span>
                      Cumplidos: <strong>{row.statusCounts.enacted}</strong> · En curso:{' '}
                      <strong>{row.statusCounts.in_progress}</strong> · Parciales:{' '}
                      <strong>{row.statusCounts.partial}</strong> · Pendientes:{' '}
                      <strong>{row.statusCounts.pending}</strong> · Contradichos:{' '}
                      <strong>{row.statusCounts.contradicted}</strong>
                    </span>
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => setExpandedParty(isOpen ? null : row.party.slug)}
                    >
                      {isOpen
                        ? 'Ocultar desglose por áreas ▲'
                        : `Ver desglose en ${row.byArea.length} áreas ▾`}
                    </button>
                  </div>

                  {isOpen && (
                    <div className="table-wrap" style={{ marginTop: '0.75rem' }}>
                      <table>
                        <thead>
                          <tr>
                            <th>Área temática</th>
                            <th className="num">Compromisos</th>
                            <th className="num">Con avance</th>
                            <th className="num">Cruces BOE aprobados</th>
                          </tr>
                        </thead>
                        <tbody>
                          {row.byArea.map((a) => (
                            <tr key={a.policyArea}>
                              <td>{policyAreaLabels[a.policyArea] ?? a.policyArea}</td>
                              <td className="num">{a.total}</td>
                              <td className="num">
                                <strong>{a.activeCount}</strong>
                              </td>
                              <td className="num">{a.approvedMatches}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          <h3 className="subhead">Evidencia legislativa aprobada (BOE ↔ Compromisos)</h3>
          {data.recentApprovedMatches.length === 0 ? (
            <p className="muted">Todavía no hay cruces aprobados en este mandato.</p>
          ) : (
            <div className="commitment-list">
              {data.recentApprovedMatches.map((m) => (
                <article key={m.id} className="commitment-card">
                  <div className="item-meta">
                    <span
                      className="swatch"
                      style={{ backgroundColor: m.partyColor, marginRight: 0 }}
                    />
                    <strong>{m.partyShortName}</strong>
                    <code>{m.commitmentCode}</code>
                    <span className="badge ok">
                      {relationTypeLabels[m.relationType] ?? m.relationType}
                    </span>
                    {m.boeQuoteStatus === 'verified' && (
                      <span className="badge ok">✓ Cita en BOE</span>
                    )}
                    <span className="badge muted">
                      {policyAreaLabels[m.commitmentPolicyArea] ?? m.commitmentPolicyArea}
                    </span>
                    <code>{m.boeId}</code>
                    <span className="muted">
                      {new Date(m.boePublishedAt).toLocaleDateString('es-ES')}
                    </span>
                  </div>

                  <p className="item-summary">{m.commitmentSummary}</p>
                  <div className="boe-box">
                    <div>
                      <strong>{m.boeTitle}</strong>{' '}
                      <a href={m.boeSourceUrl} target="_blank" rel="noreferrer">
                        BOE oficial ↗
                      </a>
                      {m.boeXmlUrl && (
                        <>
                          {' · '}
                          <a href={m.boeXmlUrl} target="_blank" rel="noreferrer">
                            XML ↗
                          </a>
                        </>
                      )}
                    </div>
                    <div className="muted" style={{ marginTop: '0.25rem', fontSize: '0.84rem' }}>
                      {m.rationale}
                    </div>
                    {m.boeQuote && (
                      <div className="boe-quote" style={{ marginTop: '0.45rem' }}>
                        <div className="boe-quote-meta">
                          {m.boeArticle && <strong>{m.boeArticle}</strong>}
                          {m.analysisProvider && (
                            <span>
                              {m.analysisProvider}
                              {m.analysisModel ? `/${m.analysisModel}` : ''}
                            </span>
                          )}
                        </div>
                        <div>«{m.boeQuote}»</div>
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
