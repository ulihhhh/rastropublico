import { useEffect, useState } from 'react';
import { fetchOverview, type OverviewResponse } from './api';

type Tab = 'resumen' | 'programas' | 'fuentes' | 'cola';

const SOURCE_TYPE_LABEL: Record<string, string> = {
  official_primary: 'Fuente oficial primaria',
  institutional_audit: 'Órgano fiscalizador',
  party_official: 'Partido oficial',
  press_agency: 'Agencia de noticias',
  media: 'Medio de comunicación',
};

const MANIFESTO_STATUS_LABEL: Record<string, { label: string; tone: string }> = {
  archived: { label: 'PDF archivado (SHA-256)', tone: 'ok' },
  extracted: { label: 'Extraído y vectorizado', tone: 'ok' },
  pending_download: { label: 'Pendiente de descarga', tone: 'warn' },
  needs_manual_pdf: { label: 'Requiere PDF oficial', tone: 'muted' },
};

function formatBytes(bytes: number | null): string {
  if (!bytes) return '—';
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function App() {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('resumen');

  useEffect(() => {
    fetchOverview()
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  const totalSeatsShown =
    data?.parties.reduce((acc, party) => acc + party.seatsCongress29n, 0) ?? 0;

  return (
    <div className="shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">Observatorio de datos públicos · España · Legislatura 29-N 2026</p>
          <h1>Rastro Público</h1>
        </div>
        <nav className="tabs" aria-label="Secciones principales">
          {(
            [
              ['resumen', 'Resumen 29-N'],
              ['programas', 'Programas'],
              ['fuentes', 'Fuentes oficiales'],
              ['cola', 'Curación IA'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={tab === key ? 'tab active' : 'tab'}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      <main className="content">
        {error && (
          <div className="banner error">
            <strong>No se pudo conectar con la API:</strong> {error}. Asegúrate de tener arrancado{' '}
            <code>npm run dev:api</code>.
          </div>
        )}

        {!data && !error && <p className="loading">Cargando datos desde PostgreSQL...</p>}

        {data && (
          <>
            <section className="kpi-grid">
              <article className="kpi">
                <span className="kpi-label">Partidos registrados</span>
                <strong className="kpi-value">{data.stats.partiesCount}</strong>
                <span className="kpi-sub">Escrutinio provisional 29-N</span>
              </article>
              <article className="kpi">
                <span className="kpi-label">Programas archivados</span>
                <strong className="kpi-value">
                  {data.stats.manifestosArchived} / {data.stats.manifestosTotal}
                </strong>
                <span className="kpi-sub">Con hash SHA-256 verificable</span>
              </article>
              <article className="kpi">
                <span className="kpi-label">Compromisos extraídos</span>
                <strong className="kpi-value">{data.stats.commitmentsCount}</strong>
                <span className="kpi-sub">Base para cruce con el BOE</span>
              </article>
              <article className="kpi">
                <span className="kpi-label">Fuentes oficiales</span>
                <strong className="kpi-value">{data.stats.sourcesCount}</strong>
                <span className="kpi-sub">BOE, Congreso, PLACSP, BDNS, IBEX...</span>
              </article>
            </section>

            {tab === 'resumen' && (
              <section className="card">
                <div className="card-head">
                  <div>
                    <h2>Línea base electoral — Congreso (29-N 2026)</h2>
                    <p className="muted">
                      Datos provisionales pendientes de escrutinio general y voto CERA. Mayoría
                      absoluta: <strong>176 escaños</strong> (total mostrado: {totalSeatsShown} de
                      350).
                    </p>
                  </div>
                </div>

                <div className="seat-bar" role="img" aria-label="Reparto provisional de escaños">
                  {data.parties.map((party) => (
                    <div
                      key={party.slug}
                      style={{
                        width: `${(party.seatsCongress29n / 350) * 100}%`,
                        backgroundColor: party.colorHex,
                      }}
                      title={`${party.shortName}: ${party.seatsCongress29n} escaños`}
                    />
                  ))}
                  <div className="majority-marker" title="Mayoría absoluta: 176 escaños" />
                </div>

                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Partido</th>
                        <th>Ámbito</th>
                        <th className="num">Escaños</th>
                        <th className="num">Votos</th>
                        <th className="num">%</th>
                        <th>Estado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.parties.map((party) => (
                        <tr key={party.slug}>
                          <td>
                            <span
                              className="swatch"
                              style={{ backgroundColor: party.colorHex }}
                            />
                            <strong>{party.shortName}</strong>{' '}
                            <span className="muted">{party.fullName}</span>
                          </td>
                          <td>{party.territory}</td>
                          <td className="num">
                            <strong>{party.seatsCongress29n}</strong>
                          </td>
                          <td className="num">
                            {party.votes29n ? party.votes29n.toLocaleString('es-ES') : '—'}
                          </td>
                          <td className="num">
                            {party.voteSharePct29n ? `${party.voteSharePct29n} %` : '—'}
                          </td>
                          <td>
                            <span className="badge muted">{party.electionDataStatus}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {tab === 'programas' && (
              <section className="card">
                <div className="card-head">
                  <div>
                    <h2>Archivo inmutable de programas electorales (29-N 2026)</h2>
                    <p className="muted">
                      Los PDFs se guardan en <code>docs/programas/2026-11-29/</code> con huella{' '}
                      <code>SHA-256</code>. Si un partido requiere descarga manual, colócalo ahí y
                      ejecuta <code>npm run worker -- archive-manifestos</code>.
                    </p>
                  </div>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Partido</th>
                        <th>Documento</th>
                        <th>Estado</th>
                        <th className="num">Tamaño</th>
                        <th>SHA-256</th>
                        <th>Fuente</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.manifestos.map((doc) => {
                        const meta = MANIFESTO_STATUS_LABEL[doc.status] ?? {
                          label: doc.status,
                          tone: 'muted',
                        };
                        return (
                          <tr key={doc.id}>
                            <td>
                              <span
                                className="swatch"
                                style={{ backgroundColor: doc.partyColor }}
                              />
                              <strong>{doc.partyShortName}</strong>
                            </td>
                            <td>
                              <div>{doc.title}</div>
                              {doc.localRelPath && (
                                <small className="muted">
                                  <code>{doc.localRelPath}</code>
                                </small>
                              )}
                            </td>
                            <td>
                              <span className={`badge ${meta.tone}`}>{meta.label}</span>
                            </td>
                            <td className="num">{formatBytes(doc.fileSizeBytes)}</td>
                            <td>
                              <code>{doc.sha256 ? `${doc.sha256.slice(0, 12)}…` : '—'}</code>
                            </td>
                            <td>
                              {doc.officialUrl ? (
                                <a href={doc.officialUrl} target="_blank" rel="noreferrer">
                                  PDF oficial
                                </a>
                              ) : doc.fallbackPageUrl ? (
                                <a href={doc.fallbackPageUrl} target="_blank" rel="noreferrer">
                                  Web partido
                                </a>
                              ) : (
                                '—'
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {tab === 'fuentes' && (
              <section className="card">
                <div className="card-head">
                  <div>
                    <h2>Registro de fuentes oficiales y fiscalizadoras</h2>
                    <p className="muted">
                      Toda norma, votación, contrato, subvención o serie económica apunta a una de
                      estas fuentes primarias.
                    </p>
                  </div>
                </div>
                <div className="source-grid">
                  {data.sources.map((src) => (
                    <article key={src.slug} className="source-item">
                      <div className="source-top">
                        <strong>{src.name}</strong>
                        <span className="badge ok">
                          {SOURCE_TYPE_LABEL[src.sourceType] ?? src.sourceType}
                        </span>
                      </div>
                      <p className="muted">{src.description}</p>
                      <a href={src.baseUrl} target="_blank" rel="noreferrer">
                        {src.baseUrl}
                      </a>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {tab === 'cola' && (
              <section className="card">
                <div className="card-head">
                  <div>
                    <h2>Bandeja de curación asistida por IA y ejecuciones</h2>
                    <p className="muted">
                      Ninguna propuesta de la IA pasa a estado público sin revisión humana.
                    </p>
                  </div>
                </div>

                {data.pendingReviews.length === 0 ? (
                  <p className="muted">
                    No hay propuestas pendientes en la cola ahora mismo. Se poblará en cuanto
                    ejecutes la extracción de compromisos o la ingesta del BOE.
                  </p>
                ) : (
                  <ul>
                    {data.pendingReviews.map((item) => (
                      <li key={item.id}>
                        <strong>{item.taskType}</strong> ({item.provider}/{item.model}) —{' '}
                        {item.targetTable}
                      </li>
                    ))}
                  </ul>
                )}

                <h3 className="subhead">Últimas ejecuciones de extractores</h3>
                {data.recentRuns.length === 0 ? (
                  <p className="muted">Aún no se ha ejecutado ningún worker.</p>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Job</th>
                          <th>Estado</th>
                          <th className="num">Procesados</th>
                          <th className="num">Actualizados</th>
                          <th>Inicio</th>
                          <th>Notas</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.recentRuns.map((run) => (
                          <tr key={run.id}>
                            <td>
                              <code>{run.jobName}</code>
                            </td>
                            <td>
                              <span
                                className={`badge ${run.status === 'succeeded' ? 'ok' : run.status === 'failed' ? 'err' : 'warn'}`}
                              >
                                {run.status}
                              </span>
                            </td>
                            <td className="num">{run.itemsProcessed}</td>
                            <td className="num">{run.itemsUpdated}</td>
                            <td>{new Date(run.startedAt).toLocaleString('es-ES')}</td>
                            <td className="muted">{run.errorMessage ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
