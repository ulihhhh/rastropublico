import { useCallback, useEffect, useState } from 'react';
import {
  fetchCommitments,
  fetchOverview,
  fetchReviewQueue,
  submitReviewDecision,
  type CommitmentRow,
  type OverviewResponse,
  type ReviewQueueItem,
} from './api';

type Tab = 'resumen' | 'programas' | 'compromisos' | 'fuentes' | 'cola';

const SOURCE_TYPE_LABEL: Record<string, string> = {
  official_primary: 'Fuente oficial primaria',
  institutional_audit: 'Órgano fiscalizador',
  party_official: 'Partido oficial',
  press_agency: 'Agencia de noticias',
  media: 'Medio de comunicación',
};

const MANIFESTO_STATUS_LABEL: Record<string, { label: string; tone: string }> = {
  archived: { label: 'PDF archivado (SHA-256)', tone: 'ok' },
  extracted: { label: 'Extraído y en revisión', tone: 'ok' },
  pending_download: { label: 'Pendiente de descarga', tone: 'warn' },
  needs_manual_pdf: { label: 'Requiere PDF oficial', tone: 'muted' },
};

const POLICY_AREA_LABELS: Record<string, string> = {
  economia_fiscalidad: 'Economía y fiscalidad',
  administracion_publica: 'Administración pública',
  vivienda: 'Vivienda',
  empleo_pensiones: 'Empleo y pensiones',
  sanidad: 'Sanidad',
  educacion_ciencia: 'Educación y ciencia',
  energia_clima: 'Energía y clima',
  justicia_regeneracion: 'Justicia y regeneración',
  territorio_ccaa: 'Territorio y CCAA',
  seguridad_defensa: 'Seguridad y defensa',
  interior_migracion: 'Interior y migración',
  politica_exterior_ue: 'Política exterior y UE',
  igualdad_derechos: 'Igualdad y derechos',
  infraestructuras_transporte: 'Infraestructuras y transporte',
  agricultura_rural: 'Agricultura y mundo rural',
  digitalizacion_industria: 'Digitalización e industria',
  otros: 'Otros',
};

const ACTION_TYPE_LABELS: Record<string, string> = {
  new_law: 'Nueva ley',
  reform: 'Reforma',
  repeal: 'Derogación',
  tax_change: 'Cambio fiscal',
  budget: 'Presupuesto / gasto',
  institutional: 'Institucional',
  territorial: 'Territorial',
  other: 'Otro',
};

const REVIEW_STATUS_META: Record<string, { label: string; tone: string }> = {
  published: { label: 'Publicado', tone: 'ok' },
  approved: { label: 'Aprobado', tone: 'ok' },
  edited: { label: 'Editado y publicado', tone: 'ok' },
  draft_ai: { label: 'Borrador IA', tone: 'warn' },
  pending: { label: 'Pendiente', tone: 'warn' },
  rejected: { label: 'Rechazado', tone: 'err' },
};

function formatBytes(bytes: number | null): string {
  if (!bytes) return '—';
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function readStringField(obj: Record<string, unknown>, key: string): string {
  const val = obj[key];
  return typeof val === 'string' ? val : '';
}

function readNumberField(obj: Record<string, unknown>, key: string): string {
  const val = obj[key];
  return typeof val === 'number' && Number.isFinite(val) ? String(val) : '';
}

interface ReviewCardProps {
  item: ReviewQueueItem;
  busy: boolean;
  onDecision: (input: {
    id: number;
    action: 'approve' | 'edit' | 'reject';
    reviewerNotes?: string;
    editedPayload?: {
      policyArea?: string;
      actionType?: string;
      summary?: string;
      verbatimQuote?: string;
      pageNumber?: number | null;
    };
  }) => Promise<void>;
}

function ReviewCard({ item, busy, onDecision }: ReviewCardProps) {
  const payload = item.proposedPayload ?? {};
  const initialPolicyArea = readStringField(payload, 'policyArea') || 'otros';
  const initialActionType = readStringField(payload, 'actionType') || 'other';
  const initialSummary = readStringField(payload, 'summary');
  const initialQuote = readStringField(payload, 'verbatimQuote');
  const initialPage = readNumberField(payload, 'pageNumber');

  const [policyArea, setPolicyArea] = useState(initialPolicyArea);
  const [actionType, setActionType] = useState(initialActionType);
  const [summary, setSummary] = useState(initialSummary);
  const [verbatimQuote, setVerbatimQuote] = useState(initialQuote);
  const [pageNumber, setPageNumber] = useState(initialPage);
  const [reviewerNotes, setReviewerNotes] = useState(item.reviewerNotes ?? '');
  const [editing, setEditing] = useState(false);

  const isDirty =
    policyArea !== initialPolicyArea ||
    actionType !== initialActionType ||
    summary !== initialSummary ||
    verbatimQuote !== initialQuote ||
    pageNumber !== initialPage;

  const statusMeta = REVIEW_STATUS_META[item.status] ?? { label: item.status, tone: 'muted' };
  const partyShortName = readStringField(payload, 'partyShortName');
  const code = readStringField(payload, 'code');
  const confidencePct = item.confidence ? `${Math.round(Number(item.confidence) * 100)} %` : null;

  return (
    <article className="review-card">
      <div className="item-meta">
        <span className={`badge ${statusMeta.tone}`}>{statusMeta.label}</span>
        {partyShortName && <strong>{partyShortName}</strong>}
        {code && <code>{code}</code>}
        <span className="badge muted">
          {POLICY_AREA_LABELS[policyArea] ?? policyArea}
        </span>
        <span className="badge muted">
          {ACTION_TYPE_LABELS[actionType] ?? actionType}
        </span>
        {pageNumber && <span className="muted">Pág. {pageNumber}</span>}
        <span className="muted">
          {item.provider}/{item.model}
          {confidencePct ? ` · conf. ${confidencePct}` : ''}
        </span>
      </div>

      {!editing ? (
        <>
          <p className="item-summary">{summary || '(Sin resumen)'}</p>
          {verbatimQuote && <blockquote className="quote">«{verbatimQuote}»</blockquote>}
        </>
      ) : (
        <div className="review-editor">
          <div className="review-grid">
            <label className="field">
              Área temática
              <select
                className="select"
                value={policyArea}
                onChange={(e) => setPolicyArea(e.target.value)}
              >
                {Object.entries(POLICY_AREA_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Tipo de acción
              <select
                className="select"
                value={actionType}
                onChange={(e) => setActionType(e.target.value)}
              >
                {Object.entries(ACTION_TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Página
              <input
                type="number"
                min={1}
                className="input"
                value={pageNumber}
                onChange={(e) => setPageNumber(e.target.value)}
              />
            </label>
          </div>
          <label className="field">
            Resumen del compromiso
            <textarea
              className="textarea"
              rows={2}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
            />
          </label>
          <label className="field" style={{ marginTop: '0.5rem' }}>
            Cita literal
            <textarea
              className="textarea"
              rows={3}
              value={verbatimQuote}
              onChange={(e) => setVerbatimQuote(e.target.value)}
            />
          </label>
        </div>
      )}

      {item.status === 'pending' && (
        <>
          <label className="field" style={{ marginTop: '0.5rem' }}>
            Notas de revisión (opcional)
            <input
              type="text"
              className="input"
              placeholder="Contexto, corrección o motivo de rechazo..."
              value={reviewerNotes}
              onChange={(e) => setReviewerNotes(e.target.value)}
            />
          </label>

          <div className="btn-row">
            {!isDirty ? (
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  onDecision({
                    id: item.id,
                    action: 'approve',
                    reviewerNotes: reviewerNotes || undefined,
                  })
                }
              >
                Aprobar y publicar
              </button>
            ) : (
              <button
                type="button"
                className="btn accent"
                disabled={busy}
                onClick={() =>
                  onDecision({
                    id: item.id,
                    action: 'edit',
                    reviewerNotes: reviewerNotes || undefined,
                    editedPayload: {
                      policyArea,
                      actionType,
                      summary,
                      verbatimQuote,
                      pageNumber: pageNumber ? Number(pageNumber) : null,
                    },
                  })
                }
              >
                Guardar edición y publicar
              </button>
            )}
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => setEditing((prev) => !prev)}
            >
              {editing ? 'Cerrar edición' : 'Editar'}
            </button>
            <button
              type="button"
              className="btn danger"
              disabled={busy}
              onClick={() =>
                onDecision({
                  id: item.id,
                  action: 'reject',
                  reviewerNotes: reviewerNotes || undefined,
                })
              }
            >
              Rechazar
            </button>
          </div>
        </>
      )}

      {item.status !== 'pending' && item.reviewerNotes && (
        <p className="muted" style={{ margin: '0.4rem 0 0', fontSize: '0.84rem' }}>
          Nota de revisión: {item.reviewerNotes}
        </p>
      )}
    </article>
  );
}

export function App() {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('resumen');

  // Filtros de compromisos
  const [commitments, setCommitments] = useState<CommitmentRow[]>([]);
  const [commitmentsLoading, setCommitmentsLoading] = useState(false);
  const [partyFilter, setPartyFilter] = useState('all');
  const [areaFilter, setAreaFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Cola de curación
  const [queueStatus, setQueueStatus] = useState('pending');
  const [queueItems, setQueueItems] = useState<ReviewQueueItem[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);
  const [queueFeedback, setQueueFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(
    null,
  );
  const [busyId, setBusyId] = useState<number | null>(null);
  const [adminToken, setAdminToken] = useState(
    () => sessionStorage.getItem('rp_admin_token') ?? '',
  );

  const loadOverview = useCallback(async () => {
    try {
      const overview = await fetchOverview();
      setData(overview);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const loadCommitments = useCallback(async () => {
    setCommitmentsLoading(true);
    try {
      const rows = await fetchCommitments({
        party: partyFilter,
        policyArea: areaFilter,
        reviewStatus: statusFilter,
        q: searchQuery,
      });
      setCommitments(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCommitmentsLoading(false);
    }
  }, [partyFilter, areaFilter, statusFilter, searchQuery]);

  const loadQueue = useCallback(async () => {
    setQueueLoading(true);
    try {
      const rows = await fetchReviewQueue(queueStatus);
      setQueueItems(rows);
    } catch (err) {
      setQueueFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setQueueLoading(false);
    }
  }, [queueStatus]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (tab === 'compromisos') {
      void loadCommitments();
    }
  }, [tab, loadCommitments]);

  useEffect(() => {
    if (tab === 'cola') {
      void loadQueue();
    }
  }, [tab, loadQueue]);

  const handleAdminTokenChange = (value: string) => {
    setAdminToken(value);
    if (value.trim()) {
      sessionStorage.setItem('rp_admin_token', value.trim());
    } else {
      sessionStorage.removeItem('rp_admin_token');
    }
  };

  const handleDecision: ReviewCardProps['onDecision'] = async (input) => {
    setBusyId(input.id);
    setQueueFeedback(null);
    try {
      await submitReviewDecision({ ...input, adminToken });
      setQueueFeedback({
        tone: 'ok',
        text:
          input.action === 'reject'
            ? `Propuesta #${input.id} rechazada.`
            : `Propuesta #${input.id} validada y publicada.`,
      });
      await Promise.all([loadOverview(), loadQueue()]);
    } catch (err) {
      setQueueFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyId(null);
    }
  };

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
              ['compromisos', 'Compromisos'],
              ['fuentes', 'Fuentes oficiales'],
              [
                'cola',
                data && data.stats.pendingReviewsCount > 0
                  ? `Curación IA (${data.stats.pendingReviewsCount})`
                  : 'Curación IA',
              ],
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
                <span className="kpi-label">Congreso 29-N</span>
                <strong className="kpi-value">
                  {data.stats.partiesCount} partidos
                </strong>
                <span className="kpi-sub">{totalSeatsShown} / 350 escaños (provisional)</span>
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
                <span className="kpi-sub">
                  {data.stats.commitmentsPublishedCount} publicados ·{' '}
                  {data.stats.pendingReviewsCount} pendientes
                </span>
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
                        <th className="num">Págs.</th>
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
                            <td className="num">{doc.pageCount ?? '—'}</td>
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

            {tab === 'compromisos' && (
              <section className="card">
                <div className="card-head">
                  <div>
                    <h2>Compromisos electorales extraídos (29-N 2026)</h2>
                    <p className="muted">
                      Cada compromiso enlaza a su cita literal y número de página del programa
                      original. Solo los marcados como <strong>Publicado</strong> han pasado
                      revisión humana.
                    </p>
                  </div>
                </div>

                <div className="filters-bar">
                  <select
                    className="select"
                    aria-label="Filtrar por partido"
                    value={partyFilter}
                    onChange={(e) => setPartyFilter(e.target.value)}
                  >
                    <option value="all">Todos los partidos</option>
                    {data.parties.map((p) => (
                      <option key={p.slug} value={p.slug}>
                        {p.shortName}
                      </option>
                    ))}
                  </select>

                  <select
                    className="select"
                    aria-label="Filtrar por área"
                    value={areaFilter}
                    onChange={(e) => setAreaFilter(e.target.value)}
                  >
                    <option value="all">Todas las áreas</option>
                    {Object.entries(POLICY_AREA_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>

                  <select
                    className="select"
                    aria-label="Filtrar por estado"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                  >
                    <option value="all">Todos los estados</option>
                    <option value="published">Solo publicados</option>
                    <option value="draft_ai">Borrador IA</option>
                    <option value="rejected">Rechazados</option>
                  </select>

                  <input
                    type="search"
                    className="input grow"
                    placeholder="Buscar por resumen, cita o código..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>

                {commitmentsLoading ? (
                  <p className="loading">Buscando compromisos...</p>
                ) : commitments.length === 0 ? (
                  <p className="muted">
                    No hay compromisos que coincidan con estos filtros. Ejecuta{' '}
                    <code>npm run worker -- extract-manifesto --party=pp --limit-pages=6</code>{' '}
                    para extraer las primeras propuestas.
                  </p>
                ) : (
                  <div className="commitment-list">
                    {commitments.map((c) => {
                      const st = REVIEW_STATUS_META[c.reviewStatus] ?? {
                        label: c.reviewStatus,
                        tone: 'muted',
                      };
                      return (
                        <article key={c.id} className="commitment-card">
                          <div className="item-meta">
                            <span
                              className="swatch"
                              style={{ backgroundColor: c.partyColor }}
                            />
                            <strong>{c.partyShortName}</strong>
                            <code>{c.code}</code>
                            <span className={`badge ${st.tone}`}>{st.label}</span>
                            <span className="badge muted">
                              {POLICY_AREA_LABELS[c.policyArea] ?? c.policyArea}
                            </span>
                            <span className="badge muted">
                              {ACTION_TYPE_LABELS[c.actionType] ?? c.actionType}
                            </span>
                            {c.pageNumber && <span className="muted">Pág. {c.pageNumber}</span>}
                          </div>
                          <p className="item-summary">{c.summary}</p>
                          <blockquote className="quote">«{c.verbatimQuote}»</blockquote>
                        </article>
                      );
                    })}
                  </div>
                )}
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

                <div className="filters-bar">
                  <select
                    className="select"
                    aria-label="Filtrar cola por estado"
                    value={queueStatus}
                    onChange={(e) => setQueueStatus(e.target.value)}
                  >
                    <option value="pending">Pendientes</option>
                    <option value="approved">Aprobadas</option>
                    <option value="edited">Editadas</option>
                    <option value="rejected">Rechazadas</option>
                    <option value="all">Todas</option>
                  </select>

                  {data.stats.adminAuthRequired && (
                    <input
                      type="password"
                      className="input grow"
                      placeholder="Token de administración (ADMIN_API_TOKEN)..."
                      value={adminToken}
                      onChange={(e) => handleAdminTokenChange(e.target.value)}
                    />
                  )}
                </div>

                {queueFeedback && (
                  <div className={`banner ${queueFeedback.tone === 'ok' ? 'ok' : 'error'}`}>
                    {queueFeedback.text}
                  </div>
                )}

                {queueLoading ? (
                  <p className="loading">Cargando cola de revisión...</p>
                ) : queueItems.length === 0 ? (
                  <p className="muted">
                    No hay propuestas en estado «{queueStatus}». Ejecuta{' '}
                    <code>npm run worker -- extract-manifesto --party=pp --limit-pages=6</code>{' '}
                    para poblar la bandeja.
                  </p>
                ) : (
                  <div className="review-list">
                    {queueItems.map((item) => (
                      <ReviewCard
                        key={item.id}
                        item={item}
                        busy={busyId === item.id}
                        onDecision={handleDecision}
                      />
                    ))}
                  </div>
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
                          <th className="num">Creados</th>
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
                            <td className="num">{run.itemsCreated}</td>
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
