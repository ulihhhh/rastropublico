import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  fetchCaseDetail,
  fetchCases,
  submitCaseIntake,
  verifyBoeAnchor,
  type CaseDetailResponse,
  type CaseEventEntryKind,
  type CaseEventVerificationTier,
  type CaseStatus,
  type CaseSummaryRow,
  type OfficialAnchor,
  type PartyRow,
  type SourceRow,
} from './api';

interface CasesTabProps {
  policyAreaLabels: Record<string, string>;
  fulfillmentLabels: Record<string, { label: string; tone: string }>;
  sources: SourceRow[];
  parties: PartyRow[];
  adminToken: string;
  onDataChanged: () => void;
}

const CASE_STATUS_META: Record<CaseStatus, { label: string; tone: string }> = {
  monitoring: { label: 'En vigilancia', tone: 'warn' },
  active: { label: 'Caso activo', tone: 'ok' },
  resolved: { label: 'Cerrado', tone: 'muted' },
  archived: { label: 'Archivado', tone: 'muted' },
};

export const VERIFICATION_TIER_META: Record<
  CaseEventVerificationTier,
  { label: string; cls: string; description: string }
> = {
  primary_official: {
    label: 'Registro oficial primario',
    cls: 'tier-primary',
    description: 'Documento o asiento oficial (BOE, PLACSP, Congreso)',
  },
  corroborated_official: {
    label: 'Prensa + respaldo oficial',
    cls: 'tier-corroborated',
    description: 'Noticia contextual vinculada a documento oficial verificable',
  },
  press_only: {
    label: 'Solo prensa (sin asiento oficial)',
    cls: 'tier-press',
    description: 'Información periodística sin acto oficial publicado todavía',
  },
  classified_no_public_record: {
    label: 'Clasificado / sin registro público',
    cls: 'tier-classified',
    description: 'Actuación reservada o bajo secretos oficiales no publicada en BOE/PLACSP',
  },
};

const ORG_ROLE_LABELS: Record<string, string> = {
  contractor: 'Adjudicatario',
  contracting_body: 'Órgano contratante',
  alternative_provider: 'Alternativa industrial',
  regulator: 'Regulador / supervisor',
  mentioned: 'Entidad citada',
  related: 'Relacionada',
};

function formatEur(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '';
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 0,
  }).format(amount);
}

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

export function CasesTab({
  policyAreaLabels,
  fulfillmentLabels,
  sources,
  parties,
  adminToken,
  onDataChanged,
}: CasesTabProps) {
  const [cases, setCases] = useState<CaseSummaryRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [filterArea, setFilterArea] = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterQuery, setFilterQuery] = useState('');

  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [detail, setDetail] = useState<CaseDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Quick assisted intake form state
  const [showIntake, setShowIntake] = useState(false);
  const [targetCaseMode, setTargetCaseMode] = useState<'existing' | 'new'>('existing');
  const [formCaseSlug, setFormCaseSlug] = useState('');
  const [formCaseTitle, setFormCaseTitle] = useState('');
  const [formPolicyArea, setFormPolicyArea] = useState('seguridad_defensa');
  const [formEntryKind, setFormEntryKind] = useState<CaseEventEntryKind>('press_report');
  const [formVerificationTier, setFormVerificationTier] =
    useState<CaseEventVerificationTier>('press_only');
  const [formEventDate, setFormEventDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [formTitle, setFormTitle] = useState('');
  const [formSummary, setFormSummary] = useState('');
  const [formUrl, setFormUrl] = useState('');
  const [formSourceSlug, setFormSourceSlug] = useState('el-confidencial');
  const [formAuthor, setFormAuthor] = useState('');
  const [formBoeInput, setFormBoeInput] = useState('');
  const [formExpediente, setFormExpediente] = useState('');
  const [formOrgName, setFormOrgName] = useState('');
  const [formOrgTaxId, setFormOrgTaxId] = useState('');
  const [formOrgRole, setFormOrgRole] = useState('contractor');
  const [formAutoPublish, setFormAutoPublish] = useState(false);
  const [verifiedPreview, setVerifiedPreview] = useState<OfficialAnchor | null>(null);
  const [verifyingBoe, setVerifyingBoe] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [intakeFeedback, setIntakeFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(
    null,
  );

  const loadCases = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchCases({
        policyArea: filterArea,
        status: filterStatus,
        q: filterQuery,
      });
      setCases(res.data);
      setError(null);
      if (res.data.length > 0) {
        setSelectedSlug((prev) =>
          prev && res.data.some((c) => c.slug === prev) ? prev : res.data[0].slug,
        );
        setFormCaseSlug((prev) => prev || res.data[0].slug);
      } else {
        setSelectedSlug(null);
        setDetail(null);
        setTargetCaseMode('new');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [filterArea, filterStatus, filterQuery]);

  useEffect(() => {
    void loadCases();
  }, [loadCases]);

  const loadDetail = useCallback(async (slug: string) => {
    setDetailLoading(true);
    try {
      const res = await fetchCaseDetail(slug);
      setDetail(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedSlug) {
      void loadDetail(selectedSlug);
    }
  }, [selectedSlug, loadDetail]);

  const handleVerifyBoe = async () => {
    const cleanId = formBoeInput.trim().toUpperCase();
    if (!cleanId) return;
    setVerifyingBoe(true);
    setIntakeFeedback(null);
    try {
      const res = await verifyBoeAnchor(cleanId, adminToken);
      setVerifiedPreview(res.anchor);
      if (res.anchor.verificationStatus === 'verified_aeboe') {
        if (!formTitle && res.anchor.title) setFormTitle(res.anchor.title);
        if (!formUrl && res.anchor.url) setFormUrl(res.anchor.url);
        if (res.anchor.publishedAt) setFormEventDate(res.anchor.publishedAt);
        if (!formOrgName && res.anchor.contractorName) setFormOrgName(res.anchor.contractorName);
        if (!formOrgTaxId && res.anchor.contractorTaxId) setFormOrgTaxId(res.anchor.contractorTaxId);
        setIntakeFeedback({
          tone: 'ok',
          text: `Verificado contra XML oficial de AEBOE (${res.anchor.externalId} · SHA-256 ${res.anchor.xmlSha256?.slice(0, 12)}…).`,
        });
      } else {
        setIntakeFeedback({
          tone: 'error',
          text: `No se pudo descargar el XML oficial de ${cleanId} ahora mismo; se guardará como enlace externo.`,
        });
      }
    } catch (err) {
      setIntakeFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setVerifyingBoe(false);
    }
  };

  const handleSubmitIntake = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setIntakeFeedback(null);
    try {
      const boeIds = formBoeInput
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      const expedientes = formExpediente
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await submitCaseIntake(
        {
          ...(targetCaseMode === 'existing' && formCaseSlug
            ? { caseSlug: formCaseSlug }
            : { caseTitle: formCaseTitle, policyArea: formPolicyArea }),
          entryKind: formEntryKind,
          verificationTier: formVerificationTier,
          eventDate: formEventDate,
          title: formTitle,
          summary: formSummary,
          canonicalUrl: formUrl,
          sourceSlug: formSourceSlug !== 'custom' ? formSourceSlug : undefined,
          author: formAuthor.trim() || null,
          boeIds,
          expedientes,
          organizations: formOrgName.trim()
            ? [
                {
                  name: formOrgName.trim(),
                  taxId: formOrgTaxId.trim() || null,
                  role: formOrgRole,
                },
              ]
            : [],
          autoPublish: formAutoPublish,
        },
        adminToken,
      );

      setIntakeFeedback({
        tone: 'ok',
        text: res.queueId
          ? `Entrada registrada en "${res.case.title}" y enviada a Curación IA (#${res.queueId}). Anclas BOE verificadas: ${res.verifiedAnchorsCount}.`
          : `Entrada publicada en "${res.case.title}". Anclas BOE verificadas: ${res.verifiedAnchorsCount}.`,
      });
      setFormTitle('');
      setFormSummary('');
      setFormUrl('');
      setFormAuthor('');
      setFormBoeInput('');
      setFormExpediente('');
      setFormOrgName('');
      setFormOrgTaxId('');
      setVerifiedPreview(null);
      setSelectedSlug(res.case.slug);
      await loadCases();
      await loadDetail(res.case.slug);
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

  const mediaAndOfficialSources = sources.filter(
    (s) =>
      s.sourceType === 'media' ||
      s.sourceType === 'press_agency' ||
      s.slug === 'boe' ||
      s.slug === 'placsp' ||
      s.slug === 'congreso',
  );

  return (
    <div className="cases-tab">
      <section className="card">
        <div className="card-head">
          <div>
            <h2>Casos en seguimiento y radar contextual (Fase 1.5)</h2>
            <p className="muted">
              Cronologías mixtas que separan siempre el <strong>rastro oficial primario</strong>{' '}
              (BOE-B, PLACSP, Congreso) de la <strong>cobertura periodística</strong> (metadatos y
              enlace, nunca texto de pago). La prensa aporta contexto pero no altera por sí sola el
              cumplimiento de compromisos del 29-N.
            </p>
          </div>
          <button
            type="button"
            className="btn primary"
            onClick={() => setShowIntake((prev) => !prev)}
          >
            {showIntake ? 'Cerrar formulario' : '+ Registrar noticia / hito'}
          </button>
        </div>

        {showIntake && (
          <form className="intake-panel" onSubmit={handleSubmitIntake}>
            <div className="intake-head">
              <h3>Entrada manual asistida</h3>
              <p className="muted">
                Introduce metadatos públicos y un resumen neutro propio. Si citas un anuncio{' '}
                <code>BOE-B-*</code>, puedes verificarlo en vivo contra el XML oficial de AEBOE.
              </p>
            </div>

            {intakeFeedback && (
              <div className={`banner ${intakeFeedback.tone === 'error' ? 'error' : 'ok'}`}>
                {intakeFeedback.text}
              </div>
            )}

            <div className="intake-grid">
              <label className="field">
                Destino del hito
                <select
                  className="select"
                  value={targetCaseMode}
                  onChange={(e) => setTargetCaseMode(e.target.value as 'existing' | 'new')}
                >
                  <option value="existing" disabled={cases.length === 0}>
                    Añadir a un caso existente
                  </option>
                  <option value="new">Crear nuevo caso en seguimiento</option>
                </select>
              </label>

              {targetCaseMode === 'existing' && cases.length > 0 ? (
                <label className="field">
                  Caso existente
                  <select
                    className="select"
                    value={formCaseSlug}
                    onChange={(e) => setFormCaseSlug(e.target.value)}
                  >
                    {cases.map((c) => (
                      <option key={c.slug} value={c.slug}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <>
                  <label className="field">
                    Título del nuevo caso
                    <input
                      className="input"
                      required
                      placeholder="Ej. Contrato Palantir — Defensa (SIFAS/CIFAS)"
                      value={formCaseTitle}
                      onChange={(e) => setFormCaseTitle(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    Área temática
                    <select
                      className="select"
                      value={formPolicyArea}
                      onChange={(e) => setFormPolicyArea(e.target.value)}
                    >
                      {Object.entries(policyAreaLabels).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}

              <label className="field">
                Tipo de entrada
                <select
                  className="select"
                  value={formEntryKind}
                  onChange={(e) => {
                    const nextKind = e.target.value as CaseEventEntryKind;
                    setFormEntryKind(nextKind);
                    if (nextKind === 'official_record') {
                      setFormVerificationTier('primary_official');
                      setFormSourceSlug('boe');
                    } else if (formVerificationTier === 'primary_official') {
                      setFormVerificationTier('press_only');
                    }
                  }}
                >
                  <option value="press_report">Noticia / cobertura periodística</option>
                  <option value="official_record">Registro oficial primario (BOE / PLACSP / Congreso)</option>
                </select>
              </label>

              <label className="field">
                Nivel de respaldo oficial
                <select
                  className="select"
                  value={formVerificationTier}
                  onChange={(e) =>
                    setFormVerificationTier(e.target.value as CaseEventVerificationTier)
                  }
                >
                  {Object.entries(VERIFICATION_TIER_META).map(([k, m]) => (
                    <option key={k} value={k}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                Fecha del hito
                <input
                  type="date"
                  className="input"
                  required
                  value={formEventDate}
                  onChange={(e) => setFormEventDate(e.target.value)}
                />
              </label>

              <label className="field">
                Fuente principal
                <select
                  className="select"
                  value={formSourceSlug}
                  onChange={(e) => setFormSourceSlug(e.target.value)}
                >
                  {mediaAndOfficialSources.map((s) => (
                    <option key={s.slug} value={s.slug}>
                      {s.name}
                    </option>
                  ))}
                  <option value="custom">Otra fuente (detectar por URL)</option>
                </select>
              </label>
            </div>

            <div className="boe-verify-bar">
              <label className="field" style={{ flex: 1 }}>
                Referencia BOE-B / BOE-A (opcional, verificación en vivo contra AEBOE XML)
                <input
                  className="input"
                  placeholder="Ej. BOE-B-2023-33369"
                  value={formBoeInput}
                  onChange={(e) => setFormBoeInput(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="btn"
                disabled={verifyingBoe || !formBoeInput.trim()}
                onClick={() => void handleVerifyBoe()}
              >
                {verifyingBoe ? 'Verificando AEBOE...' : 'Verificar en AEBOE'}
              </button>
            </div>

            {verifiedPreview && (
              <div className="boe-box">
                <div className="item-meta">
                  <span
                    className={`badge ${
                      verifiedPreview.verificationStatus === 'verified_aeboe' ? 'ok' : 'warn'
                    }`}
                  >
                    {verifiedPreview.verificationStatus === 'verified_aeboe'
                      ? '✓ XML AEBOE verificado'
                      : 'Enlace externo'}
                  </span>
                  <code>{verifiedPreview.externalId}</code>
                  {verifiedPreview.publishedAt && <span>{verifiedPreview.publishedAt}</span>}
                  {verifiedPreview.amountEur !== null && verifiedPreview.amountEur !== undefined && (
                    <strong>{formatEur(verifiedPreview.amountEur)}</strong>
                  )}
                  {verifiedPreview.procedure && (
                    <span className="badge muted">{verifiedPreview.procedure}</span>
                  )}
                </div>
                {verifiedPreview.title && <p style={{ margin: '0.35rem 0 0' }}>{verifiedPreview.title}</p>}
                {verifiedPreview.contractorName && (
                  <p className="muted" style={{ margin: '0.25rem 0 0', fontSize: '0.82rem' }}>
                    Adjudicatario: <strong>{verifiedPreview.contractorName}</strong>
                    {verifiedPreview.contractorTaxId ? ` (NIF ${verifiedPreview.contractorTaxId})` : ''}
                    {verifiedPreview.xmlSha256
                      ? ` · SHA-256 ${verifiedPreview.xmlSha256.slice(0, 14)}…`
                      : ''}
                  </p>
                )}
              </div>
            )}

            <div className="intake-grid">
              <label className="field" style={{ gridColumn: '1 / -1' }}>
                Titular / descripción corta del hito
                <input
                  className="input"
                  required
                  placeholder="Ej. El CIFAS prorroga tres años el contrato de Palantir bajo secreto oficial"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                />
              </label>

              <label className="field" style={{ gridColumn: '1 / -1' }}>
                Resumen neutro propio (1–3 frases, sin copiar artículos de pago)
                <textarea
                  className="textarea"
                  rows={3}
                  required
                  placeholder="Resume los hechos verificables, atribuyendo explícitamente qué afirma la prensa y qué consta en registro oficial."
                  value={formSummary}
                  onChange={(e) => setFormSummary(e.target.value)}
                />
              </label>

              <label className="field">
                URL canónica de la fuente
                <input
                  type="url"
                  className="input"
                  required
                  placeholder="https://..."
                  value={formUrl}
                  onChange={(e) => setFormUrl(e.target.value)}
                />
              </label>

              <label className="field">
                Autor / firma (opcional)
                <input
                  className="input"
                  placeholder="Ej. Agustín Marco"
                  value={formAuthor}
                  onChange={(e) => setFormAuthor(e.target.value)}
                />
              </label>

              <label className="field">
                Expediente PLACSP (opcional)
                <input
                  className="input"
                  placeholder="Ej. 2023/SP02002001/00001311E"
                  value={formExpediente}
                  onChange={(e) => setFormExpediente(e.target.value)}
                />
              </label>

              <label className="field">
                Entidad implicada (opcional)
                <input
                  className="input"
                  placeholder="Ej. Palantir Technologies Spain, S.L."
                  value={formOrgName}
                  onChange={(e) => setFormOrgName(e.target.value)}
                />
              </label>

              <label className="field">
                NIF / CIF de la entidad (opcional)
                <input
                  className="input"
                  placeholder="Ej. B87858502"
                  value={formOrgTaxId}
                  onChange={(e) => setFormOrgTaxId(e.target.value)}
                />
              </label>

              <label className="field">
                Rol de la entidad
                <select
                  className="select"
                  value={formOrgRole}
                  onChange={(e) => setFormOrgRole(e.target.value)}
                >
                  {Object.entries(ORG_ROLE_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="intake-actions">
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={formAutoPublish}
                  onChange={(e) => setFormAutoPublish(e.target.checked)}
                />
                Publicar directamente (sin pasar por la bandeja de Curación IA)
              </label>
              <button type="submit" className="btn primary" disabled={submitting}>
                {submitting ? 'Guardando...' : 'Guardar entrada'}
              </button>
            </div>
          </form>
        )}

        <div className="filters-bar" style={{ marginTop: '0.75rem' }}>
          <input
            type="search"
            className="input"
            placeholder="Buscar caso por título, resumen o slug..."
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
          />
          <select
            className="select"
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
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
          >
            <option value="all">Todos los estados</option>
            {Object.entries(CASE_STATUS_META).map(([k, m]) => (
              <option key={k} value={k}>
                {m.label}
              </option>
            ))}
          </select>
        </div>

        {error && <div className="banner error">{error}</div>}
        {loading && <p className="loading">Cargando casos en seguimiento...</p>}

        {!loading && cases.length === 0 && (
          <p className="muted">
            Todavía no hay casos registrados. Usa «+ Registrar noticia / hito» o el worker{' '}
            <code>npm run worker -- intake-news</code>.
          </p>
        )}

        {cases.length > 0 && (
          <div className="cases-layout">
            <aside className="cases-list" aria-label="Listado de casos">
              {cases.map((c) => {
                const st = CASE_STATUS_META[c.status] ?? { label: c.status, tone: 'muted' };
                const active = c.slug === selectedSlug;
                return (
                  <button
                    key={c.slug}
                    type="button"
                    className={active ? 'case-list-item active' : 'case-list-item'}
                    onClick={() => setSelectedSlug(c.slug)}
                  >
                    <div className="item-meta">
                      <span className={`badge ${st.tone}`}>{st.label}</span>
                      {c.reviewStatus === 'draft_ai' && (
                        <span className="badge warn">Borrador</span>
                      )}
                      <span className="badge muted">
                        {policyAreaLabels[c.policyArea] ?? c.policyArea}
                      </span>
                    </div>
                    <strong>{c.title}</strong>
                    <p className="muted case-list-summary">{c.summary}</p>
                    <div className="case-list-stats">
                      <span>{c.officialEventsCount} oficiales</span>
                      <span>·</span>
                      <span>{c.pressEventsCount} prensa</span>
                      {c.classifiedEventsCount > 0 && (
                        <>
                          <span>·</span>
                          <span className="classified-text">
                            {c.classifiedEventsCount} clasificado
                          </span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
            </aside>

            <div className="case-detail-pane">
              {detailLoading && <p className="loading">Cargando cronología del caso...</p>}
              {!detailLoading && detail && (
                <>
                  <header className="case-detail-header">
                    <div className="item-meta">
                      <span
                        className={`badge ${
                          CASE_STATUS_META[detail.case.status]?.tone ?? 'muted'
                        }`}
                      >
                        {CASE_STATUS_META[detail.case.status]?.label ?? detail.case.status}
                      </span>
                      <span className="badge muted">
                        {policyAreaLabels[detail.case.policyArea] ?? detail.case.policyArea}
                      </span>
                      {detail.case.reviewStatus === 'draft_ai' && (
                        <span className="badge warn">Pendiente de curación</span>
                      )}
                    </div>
                    <h3>{detail.case.title}</h3>
                    <p>{detail.case.summary}</p>
                    {detail.case.nextMilestoneAt && (
                      <div className="milestone-alert">
                        <strong>Próximo hito vigilado:</strong>{' '}
                        {formatDateEs(detail.case.nextMilestoneAt)}
                        {detail.case.nextMilestoneLabel
                          ? ` — ${detail.case.nextMilestoneLabel}`
                          : ''}
                      </div>
                    )}
                  </header>

                  {(detail.organizations.length > 0 || detail.parties.length > 0) && (
                    <section className="case-actors">
                      <h4>Entidades y actores implicados</h4>
                      <div className="actor-grid">
                        {detail.organizations.map((org) => (
                          <article key={org.linkId} className="actor-card">
                            <div className="item-meta">
                              <strong>{org.name}</strong>
                              <span className="badge muted">
                                {ORG_ROLE_LABELS[org.role] ?? org.role}
                              </span>
                            </div>
                            <div className="item-meta" style={{ marginTop: '0.25rem' }}>
                              {org.taxId && <code>NIF {org.taxId}</code>}
                              {org.isStateOwned && (
                                <span className="badge ok">Participada pública / SEPI</span>
                              )}
                              {org.isIbex35 && (
                                <span className="badge warn">
                                  IBEX 35{org.bmeTicker ? ` · ${org.bmeTicker}` : ''}
                                </span>
                              )}
                            </div>
                            {org.rationale && (
                              <p className="muted" style={{ fontSize: '0.82rem', margin: '0.3rem 0 0' }}>
                                {org.rationale}
                              </p>
                            )}
                          </article>
                        ))}
                        {detail.parties.map((p) => {
                          const fullParty = parties.find((x) => x.slug === p.slug);
                          return (
                            <article key={p.linkId} className="actor-card">
                              <div className="item-meta">
                                <span
                                  className="swatch"
                                  style={{ backgroundColor: p.colorHex, marginRight: 0 }}
                                />
                                <strong>{p.shortName}</strong>
                                <span className="badge muted">{p.role}</span>
                                {fullParty && (
                                  <span className="muted" style={{ fontSize: '0.78rem' }}>
                                    {fullParty.seatsCongress29n} escaños
                                  </span>
                                )}
                              </div>
                              {p.rationale && (
                                <p className="muted" style={{ fontSize: '0.82rem', margin: '0.3rem 0 0' }}>
                                  {p.rationale}
                                </p>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  <section className="case-timeline-section">
                    <h4>Cronología verificada ({detail.events.length} hitos)</h4>
                    <ol className="case-timeline">
                      {detail.events.map((ev) => {
                        const tierMeta =
                          VERIFICATION_TIER_META[ev.verificationTier] ??
                          VERIFICATION_TIER_META.press_only;
                        return (
                          <li
                            key={ev.id}
                            className={`timeline-item ${
                              ev.entryKind === 'official_record' ? 'is-official' : 'is-press'
                            }`}
                          >
                            <div className="timeline-meta">
                              <time className="timeline-date">{formatDateEs(ev.eventDate)}</time>
                              <span
                                className={`badge ${tierMeta.cls}`}
                                title={tierMeta.description}
                              >
                                {tierMeta.label}
                              </span>
                              {ev.reviewStatus === 'draft_ai' && (
                                <span className="badge warn">En Curación IA</span>
                              )}
                              {ev.sourceName && (
                                <span className="muted">
                                  Fuente: <strong>{ev.sourceName}</strong>
                                  {ev.author ? ` (${ev.author})` : ''}
                                </span>
                              )}
                            </div>

                            <h5 className="timeline-title">{ev.title}</h5>
                            <p className="timeline-summary">{ev.summary}</p>

                            {ev.officialAnchors.length > 0 && (
                              <div className="anchor-list">
                                {ev.officialAnchors.map((a, idx) => (
                                  <div key={`${a.externalId}-${idx}`} className="anchor-chip">
                                    <span
                                      className={`badge ${
                                        a.verificationStatus === 'verified_aeboe' ? 'ok' : 'muted'
                                      }`}
                                    >
                                      {a.verificationStatus === 'verified_aeboe'
                                        ? '✓ XML AEBOE'
                                        : a.kind.toUpperCase()}
                                    </span>
                                    <code>{a.externalId}</code>
                                    {a.amountEur !== null && a.amountEur !== undefined && (
                                      <strong>{formatEur(a.amountEur)}</strong>
                                    )}
                                    {a.procedure && <span className="muted">{a.procedure}</span>}
                                    {a.xmlSha256 && (
                                      <span
                                        className="muted"
                                        title={`SHA-256 XML oficial: ${a.xmlSha256}`}
                                      >
                                        SHA-256 {a.xmlSha256.slice(0, 10)}…
                                      </span>
                                    )}
                                    {a.url && (
                                      <a href={a.url} target="_blank" rel="noreferrer">
                                        Documento ↗
                                      </a>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}

                            <div className="timeline-links">
                              <a href={ev.canonicalUrl} target="_blank" rel="noreferrer">
                                Ver fuente principal ({ev.sourceName ?? 'enlace'}) ↗
                              </a>
                              {ev.additionalSources.map((src, idx) => (
                                <a
                                  key={`${src.url}-${idx}`}
                                  href={src.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="additional-source-link"
                                  title={src.angle ?? src.name}
                                >
                                  + {src.name} ↗
                                </a>
                              ))}
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  </section>

                  {detail.commitments.length > 0 && (
                    <section className="case-commitments-section">
                      <h4>Compromisos 29-N relacionados (contexto semántico)</h4>
                      <p className="muted" style={{ fontSize: '0.84rem', marginTop: 0 }}>
                        Cruce automático vía <code>pgvector</code> / curación. Estos vínculos son
                        contextuales y no modifican el estado de cumplimiento legislativo.
                      </p>
                      <div className="case-commitments-list">
                        {detail.commitments.map((c) => {
                          const fl = fulfillmentLabels[c.fulfillmentStatus] ?? {
                            label: c.fulfillmentStatus,
                            tone: 'muted',
                          };
                          return (
                            <article key={c.linkId} className="case-commitment-card">
                              <div className="item-meta">
                                <span
                                  className="swatch"
                                  style={{ backgroundColor: c.partyColor, marginRight: 0 }}
                                />
                                <strong>{c.partyShortName}</strong>
                                <code>{c.code}</code>
                                <span className={`badge ${fl.tone}`}>{fl.label}</span>
                                {c.score && (
                                  <span className="muted">
                                    similitud {Math.round(Number(c.score) * 100)} %
                                  </span>
                                )}
                              </div>
                              <p style={{ margin: '0.35rem 0 0' }}>{c.summary}</p>
                            </article>
                          );
                        })}
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
