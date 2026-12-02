import { useCallback, useEffect, useState } from 'react';
import {
  fetchCompare,
  fetchSimilarCommitments,
  type CompareResponse,
  type SimilarCommitmentsResponse,
} from './api';

interface CompareTabProps {
  policyAreaLabels: Record<string, string>;
  actionTypeLabels: Record<string, string>;
  fulfillmentLabels: Record<string, { label: string; tone: string }>;
}

export function CompareTab({
  policyAreaLabels,
  actionTypeLabels,
  fulfillmentLabels,
}: CompareTabProps) {
  const [selectedParties, setSelectedParties] = useState<string[]>(['pp', 'psoe', 'vox']);
  const [policyArea, setPolicyArea] = useState('vivienda');
  const [actionType, setActionType] = useState('all');
  const [importance, setImportance] = useState('all');
  const [q, setQ] = useState('');
  const [limitPerParty, setLimitPerParty] = useState(10);
  const [showMatrix, setShowMatrix] = useState(false);

  const [data, setData] = useState<CompareResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [similarOpenId, setSimilarOpenId] = useState<number | null>(null);
  const [similarData, setSimilarData] = useState<SimilarCommitmentsResponse | null>(null);
  const [similarLoading, setSimilarLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchCompare({
        parties: selectedParties,
        policyArea,
        actionType,
        importance,
        q,
        limitPerParty,
      });
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [selectedParties, policyArea, actionType, importance, q, limitPerParty]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleParty = (slug: string) => {
    setSelectedParties((prev) => {
      if (prev.includes(slug)) {
        if (prev.length <= 1) return prev;
        return prev.filter((p) => p !== slug);
      }
      if (prev.length >= 4) {
        return [...prev.slice(1), slug];
      }
      return [...prev, slug];
    });
  };

  const handleToggleSimilar = async (commitmentId: number) => {
    if (similarOpenId === commitmentId) {
      setSimilarOpenId(null);
      setSimilarData(null);
      return;
    }
    setSimilarOpenId(commitmentId);
    setSimilarLoading(true);
    try {
      const res = await fetchSimilarCommitments(commitmentId, { limit: 6, minSimilarity: 0.42 });
      setSimilarData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSimilarLoading(false);
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>Comparador de programas entre partidos (29-N 2026)</h2>
          <p className="muted">
            Compara lado a lado hasta 4 partidos por área temática, tipo de medida y relevancia.
            Pulsa <strong>Afines (pgvector)</strong> en cualquier compromiso para localizar al
            instante propuestas equivalentes de otros partidos (incluido catalán ↔ español).
          </p>
        </div>
      </div>

      {error && <div className="banner error">{error}</div>}

      {data && (
        <div className="party-pills" role="group" aria-label="Seleccionar partidos a comparar">
          {data.availableParties.map((p) => {
            const active = selectedParties.includes(p.slug);
            return (
              <button
                key={p.slug}
                type="button"
                className={active ? 'party-pill active' : 'party-pill'}
                style={active ? { borderColor: p.colorHex, backgroundColor: `${p.colorHex}18` } : undefined}
                onClick={() => toggleParty(p.slug)}
              >
                <span className="swatch" style={{ backgroundColor: p.colorHex, marginRight: 0 }} />
                <strong>{p.shortName}</strong>
                <span className="muted">({p.publishedCount})</span>
              </button>
            );
          })}
          <button
            type="button"
            className="btn"
            style={{ marginLeft: 'auto' }}
            onClick={() => setShowMatrix((v) => !v)}
          >
            {showMatrix ? 'Ocultar matriz por áreas' : 'Ver matriz de peso por áreas'}
          </button>
        </div>
      )}

      <div className="filters-bar">
        <select
          className="select"
          value={policyArea}
          onChange={(e) => setPolicyArea(e.target.value)}
          aria-label="Área temática"
        >
          <option value="all">Todas las áreas</option>
          {Object.entries(policyAreaLabels).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <select
          className="select"
          value={actionType}
          onChange={(e) => setActionType(e.target.value)}
          aria-label="Tipo de acción"
        >
          <option value="all">Todas las acciones</option>
          {Object.entries(actionTypeLabels).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <select
          className="select"
          value={importance}
          onChange={(e) => setImportance(e.target.value)}
          aria-label="Relevancia"
        >
          <option value="all">Toda relevancia</option>
          <option value="high">Solo alta</option>
          <option value="medium">Media</option>
          <option value="low">Baja</option>
        </select>
        <input
          type="search"
          className="input grow"
          placeholder="Buscar tema o palabra clave (ej. alquiler, IRPF, pensiones, nuclear)..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          className="select"
          value={limitPerParty}
          onChange={(e) => setLimitPerParty(Number(e.target.value))}
          aria-label="Compromisos por columna"
        >
          <option value={6}>6 / partido</option>
          <option value={10}>10 / partido</option>
          <option value={20}>20 / partido</option>
        </select>
      </div>

      {showMatrix && data && data.areaBreakdown.length > 0 && (
        <div className="table-wrap" style={{ marginBottom: '1.25rem' }}>
          <table>
            <thead>
              <tr>
                <th>Área temática (clic para filtrar)</th>
                {data.columns.map((col) => (
                  <th key={col.party.slug} className="num">
                    <span className="swatch" style={{ backgroundColor: col.party.colorHex }} />
                    {col.party.shortName}
                  </th>
                ))}
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {data.areaBreakdown.map((row) => (
                <tr
                  key={row.policyArea}
                  className={policyArea === row.policyArea ? 'matrix-row-active' : 'matrix-row'}
                  onClick={() => setPolicyArea(row.policyArea)}
                >
                  <td>
                    <strong>{policyAreaLabels[row.policyArea] ?? row.policyArea}</strong>
                  </td>
                  {data.columns.map((col) => (
                    <td key={col.party.slug} className="num">
                      {row.countsByParty[col.party.slug] ?? 0}
                    </td>
                  ))}
                  <td className="num">
                    <strong>{row.total}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {loading && <p className="loading">Cargando comparativa...</p>}

      {!loading && data && (
        <div className="compare-grid">
          {data.columns.map((col) => (
            <div
              key={col.party.slug}
              className="compare-col"
              style={{ borderTopColor: col.party.colorHex }}
            >
              <div className="compare-col-head">
                <div>
                  <span className="swatch" style={{ backgroundColor: col.party.colorHex }} />
                  <strong>{col.party.shortName}</strong>{' '}
                  <span className="muted">({col.party.seatsCongress29n} esc.)</span>
                </div>
                <span className="badge muted">
                  {col.totalMatching} medidas ({col.highCount} alta)
                </span>
              </div>

              {col.commitments.length === 0 ? (
                <p className="muted" style={{ fontSize: '0.86rem' }}>
                  Sin compromisos para este filtro.
                </p>
              ) : (
                <div className="compare-items">
                  {col.commitments.map((item) => {
                    const fMeta = fulfillmentLabels[item.fulfillmentStatus] ?? {
                      label: item.fulfillmentStatus,
                      tone: 'muted',
                    };
                    const isSimilarOpen = similarOpenId === item.id;
                    return (
                      <article key={item.id} className="compare-card">
                        <div className="item-meta">
                          <code>{item.code}</code>
                          <span className={`badge imp-${item.importanceLevel}`}>
                            {item.relevanceScore}
                          </span>
                          {item.fulfillmentStatus !== 'pending' && (
                            <span className={`badge ${fMeta.tone}`}>{fMeta.label}</span>
                          )}
                          {item.approvedMatchesCount > 0 && (
                            <span className="badge ok">
                              {item.approvedMatchesCount} BOE
                            </span>
                          )}
                          {item.pageNumber && <span className="muted">p.{item.pageNumber}</span>}
                        </div>

                        <p className="compare-summary">{item.summary}</p>
                        <blockquote className="quote compare-quote">
                          «{item.verbatimQuote}»
                        </blockquote>

                        <div className="compare-card-foot">
                          <span className="badge muted">
                            {actionTypeLabels[item.actionType] ?? item.actionType}
                          </span>
                          {item.hasEmbedding && (
                            <button
                              type="button"
                              className={isSimilarOpen ? 'btn-link active' : 'btn-link'}
                              onClick={() => void handleToggleSimilar(item.id)}
                            >
                              {isSimilarOpen ? 'Cerrar afines ▲' : 'Afines (pgvector) ▾'}
                            </button>
                          )}
                        </div>

                        {isSimilarOpen && (
                          <div className="similar-box">
                            {similarLoading ? (
                              <p className="muted" style={{ margin: 0, fontSize: '0.82rem' }}>
                                Buscando vecinos semánticos en pgvector...
                              </p>
                            ) : similarData && similarData.data.length > 0 ? (
                              <>
                                <div className="boe-quote-meta">
                                  <strong>Propuestas más afines en otros partidos</strong>
                                  <span>{similarData.embeddingModel}</span>
                                </div>
                                {similarData.data.map((sim) => (
                                  <div key={sim.id} className="similar-hit">
                                    <div className="boe-match-head">
                                      <span
                                        className="swatch"
                                        style={{ backgroundColor: sim.partyColor, marginRight: 0 }}
                                      />
                                      <strong>{sim.partyShortName}</strong>
                                      <code>{sim.code}</code>
                                      <span className="badge ok">
                                        {Math.round(sim.similarity * 100)} % afinidad
                                      </span>
                                    </div>
                                    <p style={{ margin: '0.2rem 0 0', fontSize: '0.82rem' }}>
                                      {sim.summary}
                                    </p>
                                  </div>
                                ))}
                              </>
                            ) : (
                              <p className="muted" style={{ margin: 0, fontSize: '0.82rem' }}>
                                No hay propuestas de otros partidos con afinidad ≥ 42 %.
                              </p>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
