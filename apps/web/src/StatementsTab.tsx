import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  fetchStatementDetail,
  fetchStatements,
  submitStatementDecision,
  submitStatementIntake,
  type PartyRow,
  type SourceRow,
  type StatementDetailResponse,
  type StatementKind,
  type StatementQuoteStatus,
  type StatementRelationType,
  type StatementSummaryRow,
  type StatementVerificationTier,
} from './api';

interface StatementsTabProps {
  policyAreaLabels: Record<string, string>;
  fulfillmentLabels: Record<string, { label: string; tone: string }>;
  sources: SourceRow[];
  parties: PartyRow[];
  adminToken: string;
  onDataChanged: () => void;
}

export const STATEMENT_KIND_LABELS: Record<StatementKind, string> = {
  press_conference: 'Rueda de prensa',
  interview: 'Entrevista',
  official_note: 'Nota oficial',
  parliamentary_press: 'Portavoces Cortes',
  speech: 'Discurso / acto',
};

export const STATEMENT_TIER_META: Record<
  StatementVerificationTier,
  { label: string; cls: string; description: string }
> = {
  institutional_transcript: {
    label: 'Transcripción institucional',
    cls: 'tier-primary',
    description: 'Fuente oficial primaria (La Moncloa, Congreso, RTVE)',
  },
  party_primary_record: {
    label: 'Canal oficial de partido',
    cls: 'tier-corroborated',
    description: 'Sala de prensa o vídeo oficial del propio partido',
  },
  press_agency_quote: {
    label: 'Teletipo de agencia',
    cls: 'tier-press',
    description: 'Corte atribuido por agencia (EFE, Europa Press, Servimedia)',
  },
  media_report: {
    label: 'Cobertura de prensa',
    cls: 'tier-press',
    description: 'Relato de medio sin transcripción primaria aún verificada',
  },
};

export const STATEMENT_QUOTE_META: Record<StatementQuoteStatus, { label: string; tone: string }> = {
  verified: { label: '✓ Cita verificada', tone: 'ok' },
  partial: { label: '~ Cita parcial', tone: 'warn' },
  unverified: { label: 'Cita sin verificar', tone: 'warn' },
  pending: { label: 'Cita pendiente', tone: 'muted' },
  no_quote: { label: 'Sin cita literal', tone: 'muted' },
};

export const STATEMENT_RELATION_META: Record<
  StatementRelationType,
  { label: string; tone: string }
> = {
  reaffirms: { label: 'Ratifica compromiso', tone: 'ok' },
  clarifies: { label: 'Precisa método / plazo', tone: 'muted' },
  contextual: { label: 'Contextual (mismo tema)', tone: 'muted' },
  softens: { label: 'Matiza / rebaja', tone: 'warn' },
  contradicts_rhetoric: { label: 'Contradice en el discurso', tone: 'danger' },
};

function formatDateEs(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('es-ES', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatTimestamp(sec: number | null | undefined): string | null {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return null;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export function StatementsTab({
  policyAreaLabels,
  fulfillmentLabels,
  sources,
  parties,
  adminToken,
  onDataChanged,
}: StatementsTabProps) {
  const [items, setItems] = useState<StatementSummaryRow[]>([]);
  const [total, setTotal] = useState(0);
  const [facets, setFacets] = useState<{
    byParty: Array<{ slug: string; shortName: string; colorHex: string; count: number }>;
    byTier: Array<{ tier: string; count: number }>;
  }>({ byParty: [], byTier: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [filterParty, setFilterParty] = useState('all');
  const [filterTier, setFilterTier] = useState('all');
  const [filterKind, setFilterKind] = useState('all');
  const [filterArea, setFilterArea] = useState('all');
  const [filterQuote, setFilterQuote] = useState('all');
  const [filterReview, setFilterReview] = useState('all');
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [filterQuery, setFilterQuery] = useState('');

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<StatementDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Moderation form for selected draft statement
  const [modCanonicalUrl, setModCanonicalUrl] = useState('');
  const [modMediaUrl, setModMediaUrl] = useState('');
  const [modQuoteStatus, setModQuoteStatus] = useState<'' | 'verified' | 'partial' | 'unverified'>(
    '',
  );
  const [modBusy, setModBusy] = useState(false);
  const [modFeedback, setModFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(
    null,
  );

  // Quick manual intake form
  const [showIntake, setShowIntake] = useState(false);
  const [formSpeaker, setFormSpeaker] = useState('');
  const [formRole, setFormRole] = useState('');
  const [formParty, setFormParty] = useState('');
  const [formKind, setFormKind] = useState<StatementKind>('press_conference');
  const [formDate, setFormDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [formArea, setFormArea] = useState('economia_fiscalidad');
  const [formTitle, setFormTitle] = useState('');
  const [formSummary, setFormSummary] = useState('');
  const [formQuote, setFormQuote] = useState('');
  const [formSourceSlug, setFormSourceSlug] = useState('moncloa');
  const [formCanonicalUrl, setFormCanonicalUrl] = useState('');
  const [formMediaUrl, setFormMediaUrl] = useState('');
  const [formTimestamp, setFormTimestamp] = useState('');
  const [formAutoPublish, setFormAutoPublish] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [intakeFeedback, setIntakeFeedback] = useState<{
    tone: 'ok' | 'error';
    text: string;
  } | null>(null);

  const loadStatements = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchStatements({
        party: filterParty,
        tier: filterTier,
        kind: filterKind,
        policyArea: filterArea,
        quoteStatus: filterQuote,
        reviewStatus: filterReview,
        from: filterFrom,
        to: filterTo,
        q: filterQuery,
        limit: 50,
      });
      setItems(res.data);
      setTotal(res.total);
      setFacets(res.facets);
      setError(null);
      if (res.data.length > 0) {
        setSelectedId((prev) => (prev && res.data.some((s) => s.id === prev) ? prev : res.data[0].id));
      } else {
        setSelectedId(null);
        setDetail(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [
    filterParty,
    filterTier,
    filterKind,
    filterArea,
    filterQuote,
    filterReview,
    filterFrom,
    filterTo,
    filterQuery,
  ]);

  useEffect(() => {
    void loadStatements();
  }, [loadStatements]);

  const loadDetail = useCallback(async (id: number) => {
    setDetailLoading(true);
    setModFeedback(null);
    try {
      const res = await fetchStatementDetail(id);
      setDetail(res);
      setModCanonicalUrl(res.statement.canonicalUrl ?? '');
      setModMediaUrl(res.statement.mediaUrl ?? '');
      setModQuoteStatus('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedId !== null) {
      void loadDetail(selectedId);
    }
  }, [selectedId, loadDetail]);

  const handleIntakeSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setIntakeFeedback(null);
    try {
      const res = await submitStatementIntake(
        {
          speaker: formSpeaker.trim(),
          speakerRole: formRole.trim() || undefined,
          partySlug: formParty || undefined,
          statementKind: formKind,
          eventDate: formDate,
          policyArea: formArea,
          title: formTitle.trim(),
          summary: formSummary.trim(),
          verbatimQuote: formQuote.trim() || undefined,
          sourceSlug: formSourceSlug || undefined,
          canonicalUrl: formCanonicalUrl.trim() || undefined,
          mediaUrl: formMediaUrl.trim() || undefined,
          mediaTimestampSec: formTimestamp.trim() ? Number(formTimestamp.trim()) : undefined,
          autoPublish: formAutoPublish,
        },
        adminToken,
      );
      setIntakeFeedback({
        tone: 'ok',
        text: `Declaración #${res.statement.id} registrada (${res.statement.reviewStatus}). Siguiente paso opcional: ${res.nextStep}`,
      });
      setFormTitle('');
      setFormSummary('');
      setFormQuote('');
      setFormCanonicalUrl('');
      setFormMediaUrl('');
      setFormTimestamp('');
      await loadStatements();
      setSelectedId(res.statement.id);
      onDataChanged();
    } catch (err) {
      setIntakeFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleModerate = async (action: 'approve' | 'reject') => {
    if (!detail) return;
    setModBusy(true);
    setModFeedback(null);
    try {
      const res = await submitStatementDecision(
        detail.statement.id,
        {
          action,
          canonicalUrl: modCanonicalUrl.trim() || undefined,
          mediaUrl: modMediaUrl.trim() || undefined,
          quoteVerificationStatus: modQuoteStatus || undefined,
        },
        adminToken,
      );
      setModFeedback({
        tone: 'ok',
        text:
          action === 'approve'
            ? `Declaración #${res.statement.id} publicada (sin alterar fulfillment_status).`
            : `Declaración #${res.statement.id} rechazada junto a sus propuestas pendientes.`,
      });
      await loadStatements();
      if (action === 'approve') {
        await loadDetail(detail.statement.id);
      }
      onDataChanged();
    } catch (err) {
      setModFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setModBusy(false);
    }
  };

  const statementSources = sources.filter((s) =>
    ['official_primary', 'party_official', 'press_agency', 'media'].includes(s.sourceType),
  );

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>Comparecencias y declaraciones públicas (Fase 1.6)</h2>
          <p className="muted" style={{ margin: '0.25rem 0 0' }}>
            Ruedas de prensa, entrevistas y notas oficiales contrastadas con los programas del 29-N.
            Las declaraciones <strong>nunca modifican el estado de cumplimiento</strong> de un
            compromiso (reservado a BOE, Congreso/Senado y Presupuestos).
          </p>
        </div>
        <div className="btn-row" style={{ marginTop: 0 }}>
          <button
            type="button"
            className={showIntake ? 'btn' : 'btn primary'}
            onClick={() => setShowIntake((v) => !v)}
          >
            {showIntake ? 'Cerrar formulario' : '+ Registrar comparecencia'}
          </button>
        </div>
      </div>

      {showIntake && (
        <form className="intake-panel" onSubmit={handleIntakeSubmit}>
          <div className="intake-head">
            <strong>Alta manual asistida de comparecencia o declaración</strong>
            <span className="muted">
              Entra como <code>draft_ai</code> salvo marcar publicación directa. Sin URL localizada
              se marca <code>pending_url</code> y nivel <em>Cobertura de prensa</em>.
            </span>
          </div>
          <div className="intake-grid">
            <label className="field">
              Orador / portavoz *
              <input
                className="input"
                required
                placeholder="Ej. Alberto Núñez Feijóo, Santiago Abascal, Elma Saiz..."
                value={formSpeaker}
                onChange={(e) => setFormSpeaker(e.target.value)}
              />
            </label>
            <label className="field">
              Cargo / rol
              <input
                className="input"
                placeholder="Ej. Presidente del PP, Portavoz del Gobierno en funciones"
                value={formRole}
                onChange={(e) => setFormRole(e.target.value)}
              />
            </label>
            <label className="field">
              Partido
              <select
                className="select"
                value={formParty}
                onChange={(e) => setFormParty(e.target.value)}
              >
                <option value="">Sin partido / institucional</option>
                {parties.map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.shortName} — {p.fullName}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Tipo de acto
              <select
                className="select"
                value={formKind}
                onChange={(e) => setFormKind(e.target.value as StatementKind)}
              >
                {Object.entries(STATEMENT_KIND_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Fecha del acto *
              <input
                type="date"
                className="input"
                required
                value={formDate}
                onChange={(e) => setFormDate(e.target.value)}
              />
            </label>
            <label className="field">
              Área temática
              <select
                className="select"
                value={formArea}
                onChange={(e) => setFormArea(e.target.value)}
              >
                {Object.entries(policyAreaLabels).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Fuente registrada
              <select
                className="select"
                value={formSourceSlug}
                onChange={(e) => setFormSourceSlug(e.target.value)}
              >
                <option value="">Sin fuente registrada</option>
                {statementSources.map((s) => (
                  <option key={s.slug} value={s.slug}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              URL canónica (nota / noticia / transcripción)
              <input
                type="url"
                className="input"
                placeholder="https://www.lamoncloa.gob.es/..."
                value={formCanonicalUrl}
                onChange={(e) => setFormCanonicalUrl(e.target.value)}
              />
            </label>
            <label className="field">
              URL vídeo / audio (YouTube, RTVE Play)
              <input
                type="url"
                className="input"
                placeholder="https://www.youtube.com/watch?v=..."
                value={formMediaUrl}
                onChange={(e) => setFormMediaUrl(e.target.value)}
              />
            </label>
            <label className="field">
              Segundo del corte (opcional)
              <input
                type="number"
                min={0}
                max={86400}
                className="input"
                placeholder="Ej. 145"
                value={formTimestamp}
                onChange={(e) => setFormTimestamp(e.target.value)}
              />
            </label>
          </div>
          <label className="field" style={{ marginTop: '0.5rem' }}>
            Titular descriptivo *
            <input
              className="input"
              required
              minLength={4}
              placeholder="Ej. Feijóo sitúa el blindaje de pensiones entre las prioridades de su contrato con España"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
            />
          </label>
          <label className="field" style={{ marginTop: '0.5rem' }}>
            Resumen neutro *
            <textarea
              className="textarea"
              rows={2}
              required
              minLength={10}
              placeholder="Resumen objetivo del contenido programático o político de la declaración..."
              value={formSummary}
              onChange={(e) => setFormSummary(e.target.value)}
            />
          </label>
          <label className="field" style={{ marginTop: '0.5rem' }}>
            Cita literal (opcional; se verificará contra transcripción con analyze-statement)
            <textarea
              className="textarea"
              rows={2}
              placeholder="Texto literal entrecomillado si se dispone de él..."
              value={formQuote}
              onChange={(e) => setFormQuote(e.target.value)}
            />
          </label>
          <div className="btn-row" style={{ alignItems: 'center' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
              <input
                type="checkbox"
                checked={formAutoPublish}
                onChange={(e) => setFormAutoPublish(e.target.checked)}
              />
              Publicar directamente (omitir estado borrador)
            </label>
            <button type="submit" className="btn primary" disabled={submitting}>
              {submitting ? 'Guardando...' : 'Guardar comparecencia'}
            </button>
          </div>
          {intakeFeedback && (
            <div
              className={`banner ${intakeFeedback.tone === 'error' ? 'error' : ''}`}
              style={{ marginTop: '0.6rem' }}
            >
              {intakeFeedback.text}
            </div>
          )}
        </form>
      )}

      {facets.byParty.length > 0 && (
        <div className="statement-facets">
          <button
            type="button"
            className={`facet-pill ${filterParty === 'all' ? 'active' : ''}`}
            onClick={() => setFilterParty('all')}
          >
            Todos ({total})
          </button>
          {facets.byParty.map((fp) => (
            <button
              key={fp.slug}
              type="button"
              className={`facet-pill ${filterParty === fp.slug ? 'active' : ''}`}
              onClick={() => setFilterParty(filterParty === fp.slug ? 'all' : fp.slug)}
            >
              <span className="swatch" style={{ backgroundColor: fp.colorHex }} />
              {fp.shortName} ({fp.count})
            </button>
          ))}
        </div>
      )}

      <div className="filters" style={{ marginTop: '0.65rem' }}>
        <select
          className="select"
          aria-label="Filtrar por partido"
          value={filterParty}
          onChange={(e) => setFilterParty(e.target.value)}
        >
          <option value="all">Todos los partidos</option>
          {parties.map((p) => (
            <option key={p.slug} value={p.slug}>
              {p.shortName}
            </option>
          ))}
        </select>

        <select
          className="select"
          aria-label="Filtrar por nivel de verificación"
          value={filterTier}
          onChange={(e) => setFilterTier(e.target.value)}
        >
          <option value="all">Todos los niveles</option>
          {Object.entries(STATEMENT_TIER_META).map(([k, m]) => (
            <option key={k} value={k}>
              {m.label}
            </option>
          ))}
        </select>

        <select
          className="select"
          aria-label="Filtrar por tipo de acto"
          value={filterKind}
          onChange={(e) => setFilterKind(e.target.value)}
        >
          <option value="all">Todos los actos</option>
          {Object.entries(STATEMENT_KIND_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>

        <select
          className="select"
          aria-label="Filtrar por área"
          value={filterArea}
          onChange={(e) => setFilterArea(e.target.value)}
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
          aria-label="Filtrar por estado de cita"
          value={filterQuote}
          onChange={(e) => setFilterQuote(e.target.value)}
        >
          <option value="all">Todas las citas</option>
          {Object.entries(STATEMENT_QUOTE_META).map(([k, m]) => (
            <option key={k} value={k}>
              {m.label}
            </option>
          ))}
        </select>

        <select
          className="select"
          aria-label="Filtrar por estado editorial"
          value={filterReview}
          onChange={(e) => setFilterReview(e.target.value)}
        >
          <option value="all">Publicadas y borradores</option>
          <option value="published">Solo publicadas</option>
          <option value="draft_ai">Solo borradores / pistas</option>
        </select>

        <input
          type="date"
          className="input"
          aria-label="Desde fecha"
          value={filterFrom}
          onChange={(e) => setFilterFrom(e.target.value)}
        />
        <input
          type="date"
          className="input"
          aria-label="Hasta fecha"
          value={filterTo}
          onChange={(e) => setFilterTo(e.target.value)}
        />

        <input
          type="search"
          className="input"
          placeholder="Buscar orador, titular o cita..."
          value={filterQuery}
          onChange={(e) => setFilterQuery(e.target.value)}
        />
      </div>

      {error && <div className="banner error">{error}</div>}

      {loading ? (
        <p className="loading">Cargando comparecencias...</p>
      ) : items.length === 0 ? (
        <div className="empty-box" style={{ marginTop: '0.85rem' }}>
          No hay comparecencias que coincidan con estos filtros. Puedes registrar una manualmente o
          ejecutar <code>npm run worker -- radar-press --days=7</code>.
        </div>
      ) : (
        <div className="cases-layout" style={{ marginTop: '0.85rem' }}>
          <aside className="cases-list">
            {items.map((st) => {
              const tierMeta = STATEMENT_TIER_META[st.verificationTier];
              const quoteMeta = STATEMENT_QUOTE_META[st.quoteVerificationStatus];
              const isSelected = st.id === selectedId;
              return (
                <button
                  key={st.id}
                  type="button"
                  className={`case-list-item ${isSelected ? 'active' : ''}`}
                  onClick={() => setSelectedId(st.id)}
                >
                  <div className="item-meta">
                    <span className="timeline-date">{formatDateEs(st.eventDate)}</span>
                    {st.partyShortName && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                        {st.partyColor && (
                          <span
                            className="swatch"
                            style={{ backgroundColor: st.partyColor, marginRight: 0 }}
                          />
                        )}
                        <strong>{st.partyShortName}</strong>
                      </span>
                    )}
                    <span className={`badge ${tierMeta?.cls ?? 'muted'}`}>
                      {tierMeta?.label ?? st.verificationTier}
                    </span>
                    {st.reviewStatus === 'draft_ai' && <span className="badge warn">Borrador</span>}
                  </div>
                  <div style={{ fontWeight: 700, margin: '0.25rem 0 0.2rem', textAlign: 'left' }}>
                    {st.title}
                  </div>
                  <div className="muted" style={{ fontSize: '0.82rem', textAlign: 'left' }}>
                    {st.speaker} · {STATEMENT_KIND_LABELS[st.statementKind] ?? st.statementKind}
                    {' · '}
                    <span className={`badge ${quoteMeta?.tone ?? 'muted'}`} style={{ fontSize: '0.72rem' }}>
                      {quoteMeta?.label ?? st.quoteVerificationStatus}
                    </span>
                    {st.urlStatus === 'pending_url' && (
                      <>
                        {' '}
                        <span className="badge warn" style={{ fontSize: '0.72rem' }}>
                          URL pendiente
                        </span>
                      </>
                    )}
                    {st.contrastLinksCount > 0 && (
                      <> · {st.contrastLinksCount} contraste(s) 29-N</>
                    )}
                  </div>
                </button>
              );
            })}
          </aside>

          <div className="case-detail">
            {detailLoading || !detail ? (
              <p className="loading">Cargando detalle de declaración...</p>
            ) : (
              <>
                <div className="item-meta" style={{ marginBottom: '0.45rem' }}>
                  <span className="timeline-date">{formatDateEs(detail.statement.eventDate)}</span>
                  {detail.statement.partyShortName && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                      {detail.statement.partyColor && (
                        <span
                          className="swatch"
                          style={{ backgroundColor: detail.statement.partyColor, marginRight: 0 }}
                        />
                      )}
                      <strong>{detail.statement.partyShortName}</strong>
                    </span>
                  )}
                  <span
                    className={`badge ${
                      STATEMENT_TIER_META[detail.statement.verificationTier]?.cls ?? 'muted'
                    }`}
                    title={STATEMENT_TIER_META[detail.statement.verificationTier]?.description}
                  >
                    {STATEMENT_TIER_META[detail.statement.verificationTier]?.label ??
                      detail.statement.verificationTier}
                  </span>
                  <span className="badge muted">
                    {STATEMENT_KIND_LABELS[detail.statement.statementKind] ??
                      detail.statement.statementKind}
                  </span>
                  <span className="badge muted">
                    {policyAreaLabels[detail.statement.policyArea] ?? detail.statement.policyArea}
                  </span>
                  <span
                    className={`badge ${
                      STATEMENT_QUOTE_META[detail.statement.quoteVerificationStatus]?.tone ?? 'muted'
                    }`}
                  >
                    {STATEMENT_QUOTE_META[detail.statement.quoteVerificationStatus]?.label ??
                      detail.statement.quoteVerificationStatus}
                  </span>
                  {detail.statement.reviewStatus === 'draft_ai' && (
                    <span className="badge warn">Borrador / pista</span>
                  )}
                  {detail.statement.reviewStatus === 'published' && (
                    <span className="badge ok">Publicada</span>
                  )}
                </div>

                <h3 style={{ margin: '0.2rem 0 0.35rem' }}>{detail.statement.title}</h3>
                <p className="muted" style={{ margin: '0 0 0.65rem', fontSize: '0.88rem' }}>
                  <strong>{detail.statement.speaker}</strong>
                  {detail.statement.speakerRole ? ` — ${detail.statement.speakerRole}` : ''}
                  {detail.statement.sourceName ? ` · Fuente: ${detail.statement.sourceName}` : ''}
                  {detail.statement.transcriptSha256 && (
                    <>
                      {' · '}
                      <code>SHA-256 {detail.statement.transcriptSha256.slice(0, 12)}…</code>
                    </>
                  )}
                </p>

                <p className="timeline-summary">{detail.statement.summary}</p>

                {detail.statement.verbatimQuote && (
                  <blockquote className="quote" style={{ margin: '0.5rem 0 0.75rem' }}>
                    «{detail.statement.verbatimQuote}»
                    {detail.statement.quoteVerificationMeta?.note && (
                      <div className="muted" style={{ fontSize: '0.78rem', marginTop: '0.25rem' }}>
                        {detail.statement.quoteVerificationMeta.note} (sim.{' '}
                        {Math.round(detail.statement.quoteVerificationMeta.similarity * 100)} %)
                      </div>
                    )}
                  </blockquote>
                )}

                <div className="timeline-links" style={{ marginBottom: '0.85rem' }}>
                  {detail.statement.canonicalUrl ? (
                    <a href={detail.statement.canonicalUrl} target="_blank" rel="noreferrer">
                      {detail.statement.urlStatus === 'redirect'
                        ? 'Enlace de descubrimiento (redirect) ↗'
                        : 'Ver fuente original ↗'}
                    </a>
                  ) : (
                    <span className="badge warn">
                      URL primaria pendiente — localizar fuente antes de publicar
                    </span>
                  )}
                  {detail.statement.mediaUrl && (
                    <a href={detail.statement.mediaUrl} target="_blank" rel="noreferrer">
                      Ver vídeo / audio
                      {formatTimestamp(detail.statement.mediaTimestampSec)
                        ? ` (${formatTimestamp(detail.statement.mediaTimestampSec)})`
                        : ''}{' '}
                      ↗
                    </a>
                  )}
                  {detail.statement.additionalSources.map((src, idx) => (
                    <a
                      key={`${src.url}-${idx}`}
                      href={src.url}
                      target="_blank"
                      rel="noreferrer"
                      className="additional-source-link"
                    >
                      {src.name} ↗
                    </a>
                  ))}
                </div>

                {detail.statement.reviewStatus === 'draft_ai' && (
                  <div className="intake-panel" style={{ marginBottom: '1rem' }}>
                    <div className="intake-head">
                      <strong>Curación de borrador / pista</strong>
                      <span className="muted">
                        Para publicar una pista sin enlace es obligatorio aportar la URL primaria o
                        de agencia.
                      </span>
                    </div>
                    <div className="intake-grid">
                      <label className="field">
                        URL canónica (obligatoria para publicar)
                        <input
                          type="url"
                          className="input"
                          placeholder="https://www.lamoncloa.gob.es/... o https://www.pp.es/..."
                          value={modCanonicalUrl}
                          onChange={(e) => setModCanonicalUrl(e.target.value)}
                        />
                      </label>
                      <label className="field">
                        URL vídeo / audio (opcional)
                        <input
                          type="url"
                          className="input"
                          placeholder="https://www.youtube.com/watch?v=..."
                          value={modMediaUrl}
                          onChange={(e) => setModMediaUrl(e.target.value)}
                        />
                      </label>
                      <label className="field">
                        Estado de verificación de cita (opcional)
                        <select
                          className="select"
                          value={modQuoteStatus}
                          onChange={(e) =>
                            setModQuoteStatus(
                              e.target.value as '' | 'verified' | 'partial' | 'unverified',
                            )
                          }
                        >
                          <option value="">Mantener estado actual</option>
                          <option value="verified">✓ Verificada literalmente</option>
                          <option value="partial">~ Parcial</option>
                          <option value="unverified">Sin verificar</option>
                        </select>
                      </label>
                    </div>
                    <div className="btn-row">
                      <button
                        type="button"
                        className="btn primary"
                        disabled={modBusy}
                        onClick={() => void handleModerate('approve')}
                      >
                        Aprobar y publicar
                      </button>
                      <button
                        type="button"
                        className="btn danger"
                        disabled={modBusy}
                        onClick={() => void handleModerate('reject')}
                      >
                        Rechazar pista
                      </button>
                    </div>
                    {modFeedback && (
                      <div
                        className={`banner ${modFeedback.tone === 'error' ? 'error' : ''}`}
                        style={{ marginTop: '0.5rem' }}
                      >
                        {modFeedback.text}
                      </div>
                    )}
                  </div>
                )}

                <div className="case-commitments-section">
                  <h4>Contraste discursivo frente a programas del 29-N ({detail.links.length})</h4>
                  {detail.links.length === 0 ? (
                    <p className="muted" style={{ fontSize: '0.88rem' }}>
                      Sin contrastes semánticos todavía. Ejecuta{' '}
                      <code>
                        npm run worker -- analyze-statement --statement={detail.statement.id}{' '}
                        --contrast-only
                      </code>{' '}
                      para proponer enlaces en <em>Curación IA</em>.
                    </p>
                  ) : (
                    <div className="case-commitments-list">
                      {detail.links.map((lk) => {
                        const relMeta = STATEMENT_RELATION_META[lk.relationType] ?? {
                          label: lk.relationType,
                          tone: 'muted',
                        };
                        const fulMeta = fulfillmentLabels[lk.fulfillmentStatus] ?? {
                          label: lk.fulfillmentStatus,
                          tone: 'muted',
                        };
                        return (
                          <article key={lk.id} className="case-commitment-card">
                            <div className="item-meta" style={{ marginBottom: '0.3rem' }}>
                              <span
                                className="swatch"
                                style={{ backgroundColor: lk.commitmentPartyColor, marginRight: 0 }}
                              />
                              <strong>{lk.commitmentPartyShortName}</strong>
                              <code>{lk.commitmentCode}</code>
                              <span className={`badge ${relMeta.tone}`}>{relMeta.label}</span>
                              <span className="badge muted">
                                sim. {Math.round(Number(lk.score) * 100)} %
                              </span>
                              <span className={`badge ${lk.reviewStatus === 'approved' ? 'ok' : 'warn'}`}>
                                {lk.reviewStatus === 'approved' ? 'Curado' : 'Pendiente curación'}
                              </span>
                              <span
                                className={`badge ${fulMeta.tone}`}
                                title="Estado legal/ejecutivo del compromiso (independiente de declaraciones)"
                              >
                                Cumplimiento: {fulMeta.label}
                              </span>
                              {lk.commitmentPage && (
                                <span className="muted">Pág. {lk.commitmentPage}</span>
                              )}
                            </div>
                            <p style={{ margin: '0.2rem 0 0.35rem', fontWeight: 600 }}>
                              {lk.commitmentSummary}
                            </p>
                            <blockquote className="quote" style={{ margin: '0.25rem 0 0.35rem' }}>
                              «{lk.commitmentQuote}»
                            </blockquote>
                            <p className="muted" style={{ margin: 0, fontSize: '0.82rem' }}>
                              {lk.rationale}
                              {lk.analysisModel ? ` (${lk.analysisProvider}/${lk.analysisModel})` : ''}
                            </p>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
