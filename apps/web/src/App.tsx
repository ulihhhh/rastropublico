import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchBoeActs,
  fetchCommitments,
  fetchOverview,
  fetchReviewQueue,
  submitApproveByFilter,
  submitBulkReviewDecision,
  submitReviewDecision,
  type BoeActRow,
  type BoeQuoteVerificationMeta,
  type BoeQuoteVerificationStatus,
  type CaseEventVerificationTier,
  type CommitmentRow,
  type ImportanceLevel,
  type OfficialAnchor,
  type OverviewResponse,
  type QuoteVerificationMeta,
  type QuoteVerificationStatus,
  type ReviewQueueItem,
  type StatementQuoteStatus,
  type StatementRelationType,
  type StatementVerificationTier,
} from './api';
import { CasesTab, VERIFICATION_TIER_META } from './CasesTab';
import { CompareTab } from './CompareTab';
import { FulfillmentTab } from './FulfillmentTab';
import { GovernanceTab } from './GovernanceTab';
import { IndicatorsTab } from './IndicatorsTab';
import { ParliamentTab } from './ParliamentTab';
import { ProcurementTab } from './ProcurementTab';
import { TerritorialTab } from './TerritorialTab';
import {
  STATEMENT_QUOTE_META,
  STATEMENT_RELATION_META,
  STATEMENT_TIER_META,
  StatementsTab,
} from './StatementsTab';

type Tab =
  | 'resumen'
  | 'programas'
  | 'compromisos'
  | 'comparador'
  | 'cumplimiento'
  | 'boe'
  | 'parlamento'
  | 'territorial'
  | 'contratacion'
  | 'control'
  | 'casos'
  | 'comparecencias'
  | 'indicadores'
  | 'fuentes'
  | 'cola';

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

const IMPORTANCE_META: Record<ImportanceLevel, { label: string; cls: string }> = {
  high: { label: 'Relevancia alta', cls: 'imp-high' },
  medium: { label: 'Relevancia media', cls: 'imp-medium' },
  low: { label: 'Relevancia baja', cls: 'imp-low' },
};

const REVIEW_STATUS_META: Record<string, { label: string; tone: string }> = {
  published: { label: 'Publicado', tone: 'ok' },
  approved: { label: 'Aprobado', tone: 'ok' },
  edited: { label: 'Editado y publicado', tone: 'ok' },
  draft_ai: { label: 'Borrador IA', tone: 'warn' },
  pending: { label: 'Pendiente', tone: 'warn' },
  rejected: { label: 'Rechazado', tone: 'err' },
};

const RELATION_TYPE_LABELS: Record<string, string> = {
  enacts: 'Cumple / promulga',
  advances: 'Avanza (en curso)',
  partial: 'Cumplimiento parcial',
  contradicts: 'Contradice',
  related: 'Relacionado',
};

const FULFILLMENT_STATUS_LABELS: Record<string, { label: string; tone: string }> = {
  enacted: { label: 'Cumplido', tone: 'ok' },
  in_progress: { label: 'En curso', tone: 'ok' },
  partial: { label: 'Parcial', tone: 'warn' },
  contradicted: { label: 'Contradicho', tone: 'err' },
  abandoned: { label: 'Abandonado', tone: 'err' },
  pending: { label: 'Pendiente', tone: 'muted' },
};

const COMMITMENTS_PAGE_SIZE = 40;
const BOE_PAGE_SIZE = 30;
const QUEUE_PAGE_SIZE = 25;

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

function ImportanceBadge({
  level,
  score,
  reasons,
  source,
}: {
  level: ImportanceLevel | null | undefined;
  score: number | null | undefined;
  reasons?: string[];
  source?: string;
}) {
  const safeLevel: ImportanceLevel = level === 'high' || level === 'low' ? level : 'medium';
  const meta = IMPORTANCE_META[safeLevel];
  const tooltip = [
    ...(reasons ?? []),
    source === 'manual' ? 'Ajustado manualmente' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <span className={`badge ${meta.cls}`} title={tooltip || meta.label}>
      {meta.label}
      {typeof score === 'number' ? ` · ${score}` : ''}
      {source === 'manual' ? ' (manual)' : ''}
    </span>
  );
}

function QuoteBadge({
  status,
  meta,
}: {
  status: QuoteVerificationStatus | null | undefined;
  meta: QuoteVerificationMeta | null | undefined;
}) {
  if (!status || status === 'pending') return null;
  if (status === 'verified') {
    return (
      <span className="badge ok" title={meta?.note ?? 'Cita verificada literalmente en el PDF'}>
        ✓ Cita en PDF
      </span>
    );
  }
  if (status === 'page_mismatch') {
    return (
      <span className="badge warn" title={meta?.note ?? 'Cita literal encontrada en otra página'}>
        Cita en pág. {meta?.matchedPage ?? '?'}
      </span>
    );
  }
  if (status === 'partial') {
    const pct = meta ? `${Math.round(meta.similarity * 100)} %` : '';
    return (
      <span className="badge warn" title={meta?.note ?? 'Coincidencia parcial contra el PDF'}>
        Coincidencia {pct}
      </span>
    );
  }
  return (
    <span className="badge err" title={meta?.note ?? 'Cita no localizada en el PDF'}>
      Cita no verificada
    </span>
  );
}

function BoeQuoteBadge({
  status,
  meta,
}: {
  status: BoeQuoteVerificationStatus | null | undefined;
  meta?: BoeQuoteVerificationMeta | null;
}) {
  if (!status || status === 'pending') return null;
  if (status === 'verified') {
    return (
      <span
        className="badge ok"
        title={meta?.note ?? 'Cita verificada literalmente en el XML oficial del BOE'}
      >
        ✓ Cita en BOE
      </span>
    );
  }
  if (status === 'partial') {
    const pct = meta ? ` (${Math.round(meta.similarity * 100)} %)` : '';
    return (
      <span className="badge warn" title={meta?.note ?? 'Coincidencia parcial en el XML del BOE'}>
        Cita BOE parcial{pct}
      </span>
    );
  }
  if (status === 'not_applicable') {
    return (
      <span
        className="badge muted"
        title={meta?.note ?? 'Análisis determinó que no hay relación sustantiva aplicable'}
      >
        Sin relación BOE
      </span>
    );
  }
  return (
    <span className="badge err" title={meta?.note ?? 'Cita no localizada en el XML del BOE'}>
      Cita BOE no verificada
    </span>
  );
}

interface ReviewCardProps {
  item: ReviewQueueItem;
  busy: boolean;
  isActive: boolean;
  isSelected: boolean;
  editing: boolean;
  onFocus: () => void;
  onToggleSelect: () => void;
  onToggleEdit: () => void;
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
      importanceLevel?: ImportanceLevel;
      relationType?:
        | 'enacts'
        | 'advances'
        | 'partial'
        | 'contradicts'
        | 'related'
        | StatementRelationType;
      title?: string;
      verificationTier?: CaseEventVerificationTier;
    };
  }) => Promise<void>;
}

function ReviewCard({
  item,
  busy,
  isActive,
  isSelected,
  editing,
  onFocus,
  onToggleSelect,
  onToggleEdit,
  onDecision,
}: ReviewCardProps) {
  const cardRef = useRef<HTMLElement | null>(null);
  const payload = item.proposedPayload ?? {};
  const initialPolicyArea = readStringField(payload, 'policyArea') || 'otros';
  const initialActionType = readStringField(payload, 'actionType') || 'other';
  const initialSummary = readStringField(payload, 'summary');
  const initialQuote = readStringField(payload, 'verbatimQuote');
  const initialPage = readNumberField(payload, 'pageNumber');
  const initialImportance: ImportanceLevel =
    item.importanceLevel ??
    ((readStringField(payload, 'importanceLevel') as ImportanceLevel) || 'medium');

  const isMatchTask = item.taskType === 'commitment_match';
  const isNewsTask = item.taskType === 'news_linking';
  const isStatementTask = item.taskType === 'statement_contrast';
  const initialTitle = readStringField(payload, 'title');
  const initialVerificationTier = (readStringField(payload, 'verificationTier') ||
    'press_only') as CaseEventVerificationTier;
  const statementSpeaker = readStringField(payload, 'speaker');
  const statementSpeakerRole = readStringField(payload, 'speakerRole');
  const statementTitle = readStringField(payload, 'statementTitle');
  const statementSummary = readStringField(payload, 'statementSummary');
  const statementTier = (readStringField(payload, 'verificationTier') ||
    'media_report') as StatementVerificationTier;
  const statementQuoteStatus = (readStringField(payload, 'quoteVerificationStatus') ||
    'no_quote') as StatementQuoteStatus;
  const statementUrl = readStringField(payload, 'mediaUrl') || readStringField(payload, 'canonicalUrl');
  const statementCommitmentCode = readStringField(payload, 'commitmentCode');
  const statementCommitmentParty = readStringField(payload, 'commitmentPartyShortName');
  const statementCommitmentSummary = readStringField(payload, 'commitmentSummary');
  const statementCommitmentQuote = readStringField(payload, 'commitmentQuote');
  const statementCommitmentPage = readNumberField(payload, 'commitmentPage');
  const initialStatementRelation = (readStringField(payload, 'relationType') ||
    'contextual') as StatementRelationType;
  const newsCaseTitle = readStringField(payload, 'caseTitle');
  const newsSourceName = readStringField(payload, 'sourceName');
  const newsCanonicalUrl = readStringField(payload, 'canonicalUrl');
  const newsOfficialAnchors = Array.isArray(payload.officialAnchors)
    ? (payload.officialAnchors as OfficialAnchor[])
    : [];
  const initialRelationType = (readStringField(payload, 'relationType') || 'related') as
    | 'enacts'
    | 'advances'
    | 'partial'
    | 'contradicts'
    | 'related';
  const boeId = readStringField(payload, 'boeId');
  const boeTitle = readStringField(payload, 'boeTitle');
  const boeRank = readStringField(payload, 'boeRank');
  const boeSourceUrl = readStringField(payload, 'boeSourceUrl');
  const matchRationale = readStringField(payload, 'rationale');
  const boeArticle = item.boeArticle ?? (readStringField(payload, 'boeArticle') || null);
  const boeQuote = item.boeQuote ?? (readStringField(payload, 'boeQuote') || null);
  const boeQuoteStatus =
    item.boeQuoteStatus ??
    ((readStringField(payload, 'boeQuoteStatus') as BoeQuoteVerificationStatus) || null);
  const boeAnalysisProvider =
    item.analysisProvider ?? (readStringField(payload, 'analysisProvider') || null);
  const boeAnalysisModel =
    item.analysisModel ?? (readStringField(payload, 'analysisModel') || null);

  const [policyArea, setPolicyArea] = useState(initialPolicyArea);
  const [actionType, setActionType] = useState(initialActionType);
  const [summary, setSummary] = useState(initialSummary);
  const [verbatimQuote, setVerbatimQuote] = useState(initialQuote);
  const [pageNumber, setPageNumber] = useState(initialPage);
  const [importanceLevel, setImportanceLevel] = useState<ImportanceLevel>(initialImportance);
  const [relationType, setRelationType] = useState(initialRelationType);
  const [statementRelation, setStatementRelation] =
    useState<StatementRelationType>(initialStatementRelation);
  const [newsTitle, setNewsTitle] = useState(initialTitle);
  const [newsVerificationTier, setNewsVerificationTier] =
    useState<CaseEventVerificationTier>(initialVerificationTier);
  const [reviewerNotes, setReviewerNotes] = useState(item.reviewerNotes ?? '');

  useEffect(() => {
    if (isActive && cardRef.current) {
      cardRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [isActive]);

  const isDirty = isMatchTask
    ? relationType !== initialRelationType
    : isStatementTask
      ? statementRelation !== initialStatementRelation
      : isNewsTask
        ? newsTitle !== initialTitle ||
          summary !== initialSummary ||
          newsVerificationTier !== initialVerificationTier ||
          policyArea !== initialPolicyArea
        : policyArea !== initialPolicyArea ||
          actionType !== initialActionType ||
          summary !== initialSummary ||
          verbatimQuote !== initialQuote ||
          pageNumber !== initialPage ||
          importanceLevel !== initialImportance;

  const statusMeta = REVIEW_STATUS_META[item.status] ?? { label: item.status, tone: 'muted' };
  const partyShortName = item.partyShortName ?? readStringField(payload, 'partyShortName');
  const code = readStringField(payload, 'code');
  const confidencePct = item.confidence ? `${Math.round(Number(item.confidence) * 100)} %` : null;
  const reasons =
    item.relevanceMeta?.reasons ??
    (Array.isArray(payload.relevanceReasons)
      ? (payload.relevanceReasons as string[])
      : []);

  return (
    <article
      ref={cardRef}
      className={isActive ? 'review-card active-focus' : 'review-card'}
      onClick={onFocus}
    >
      <div className="item-meta">
        {item.status === 'pending' && (
          <input
            type="checkbox"
            checked={isSelected}
            aria-label={`Seleccionar propuesta ${code || item.id}`}
            onChange={(e) => {
              e.stopPropagation();
              onToggleSelect();
            }}
            onClick={(e) => e.stopPropagation()}
          />
        )}
        <span className={`badge ${statusMeta.tone}`}>{statusMeta.label}</span>
        {item.partyColor && (
          <span className="swatch" style={{ backgroundColor: item.partyColor, marginRight: 0 }} />
        )}
        {partyShortName && <strong>{partyShortName}</strong>}
        {code && <code>{code}</code>}
        <ImportanceBadge
          level={importanceLevel}
          score={item.relevanceScore}
          reasons={reasons}
          source={item.relevanceMeta?.source}
        />
        <QuoteBadge status={item.quoteVerificationStatus} meta={item.quoteVerificationMeta} />
        <span className="badge muted">{POLICY_AREA_LABELS[policyArea] ?? policyArea}</span>
        <span className="badge muted">{ACTION_TYPE_LABELS[actionType] ?? actionType}</span>
        {pageNumber && <span className="muted">Pág. {pageNumber}</span>}
        <span className="muted">
          {item.provider}/{item.model}
          {confidencePct ? ` · conf. ${confidencePct}` : ''}
        </span>
      </div>

      {isMatchTask && (
        <div className="boe-box">
          <div className="item-meta" style={{ marginBottom: '0.3rem' }}>
            <span className="badge accent" style={{ background: '#143d59', color: '#fff' }}>
              Cruce BOE ↔ Compromiso
            </span>
            {boeId && <code>{boeId}</code>}
            {boeRank && <span className="badge muted">{boeRank}</span>}
            <span className="badge warn">
              {RELATION_TYPE_LABELS[relationType] ?? relationType}
            </span>
            {boeSourceUrl && (
              <a href={boeSourceUrl} target="_blank" rel="noreferrer">
                Ver en BOE oficial ↗
              </a>
            )}
          </div>
          <div>
            <strong>{boeTitle}</strong>
          </div>
          {matchRationale && (
            <div className="muted" style={{ marginTop: '0.25rem', fontSize: '0.82rem' }}>
              {matchRationale}
            </div>
          )}
          {(boeQuote || (boeQuoteStatus && boeQuoteStatus !== 'pending')) && (
            <div className="boe-quote" style={{ marginTop: '0.45rem' }}>
              <div className="boe-quote-meta">
                <BoeQuoteBadge status={boeQuoteStatus} meta={item.boeQuoteMeta} />
                {boeArticle && <strong>{boeArticle}</strong>}
                {boeAnalysisProvider && (
                  <span>
                    {boeAnalysisProvider}
                    {boeAnalysisModel ? `/${boeAnalysisModel}` : ''}
                  </span>
                )}
              </div>
              {boeQuote && <div>«{boeQuote}»</div>}
            </div>
          )}
        </div>
      )}

      {isNewsTask && (
        <div className="boe-box">
          <div className="item-meta" style={{ marginBottom: '0.35rem' }}>
            <span className="badge" style={{ background: '#143d59', color: '#fff' }}>
              Caso / Radar contextual
            </span>
            <span
              className={`badge ${
                VERIFICATION_TIER_META[newsVerificationTier]?.cls ?? 'muted'
              }`}
            >
              {VERIFICATION_TIER_META[newsVerificationTier]?.label ?? newsVerificationTier}
            </span>
            {newsSourceName && <span className="muted">Fuente: {newsSourceName}</span>}
            {newsCanonicalUrl && (
              <a href={newsCanonicalUrl} target="_blank" rel="noreferrer">
                Ver enlace original ↗
              </a>
            )}
          </div>
          {newsCaseTitle && (
            <div className="muted" style={{ fontSize: '0.82rem', marginBottom: '0.25rem' }}>
              Caso: <strong>{newsCaseTitle}</strong>
            </div>
          )}
          <div>
            <strong>{newsTitle}</strong>
          </div>
          {newsOfficialAnchors.length > 0 && (
            <div className="anchor-list" style={{ marginTop: '0.45rem' }}>
              {newsOfficialAnchors.map((a, idx) => (
                <div key={`${a.externalId}-${idx}`} className="anchor-chip">
                  <span
                    className={`badge ${
                      a.verificationStatus === 'verified_aeboe' ? 'ok' : 'muted'
                    }`}
                  >
                    {a.verificationStatus === 'verified_aeboe' ? '✓ XML AEBOE' : a.kind.toUpperCase()}
                  </span>
                  <code>{a.externalId}</code>
                  {a.xmlSha256 && <span className="muted">SHA-256 {a.xmlSha256.slice(0, 10)}…</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {isStatementTask && (
        <div className="boe-box">
          <div className="item-meta" style={{ marginBottom: '0.35rem' }}>
            <span className="badge" style={{ background: '#143d59', color: '#fff' }}>
              Contraste Comparecencia ↔ Programa 29-N
            </span>
            <span className={`badge ${STATEMENT_TIER_META[statementTier]?.cls ?? 'muted'}`}>
              {STATEMENT_TIER_META[statementTier]?.label ?? statementTier}
            </span>
            <span className={`badge ${STATEMENT_QUOTE_META[statementQuoteStatus]?.tone ?? 'muted'}`}>
              {STATEMENT_QUOTE_META[statementQuoteStatus]?.label ?? statementQuoteStatus}
            </span>
            <span
              className={`badge ${STATEMENT_RELATION_META[statementRelation]?.tone ?? 'muted'}`}
            >
              {STATEMENT_RELATION_META[statementRelation]?.label ?? statementRelation}
            </span>
            {statementUrl && (
              <a href={statementUrl} target="_blank" rel="noreferrer">
                Ver fuente / corte ↗
              </a>
            )}
          </div>
          <div>
            <strong>
              {statementSpeaker}
              {statementSpeakerRole ? ` (${statementSpeakerRole})` : ''}:
            </strong>{' '}
            {statementTitle}
          </div>
          {statementSummary && (
            <div className="muted" style={{ marginTop: '0.25rem', fontSize: '0.84rem' }}>
              {statementSummary}
            </div>
          )}
          <div className="boe-quote" style={{ marginTop: '0.45rem' }}>
            <div className="boe-quote-meta">
              <strong>
                Compromiso {statementCommitmentParty} {statementCommitmentCode}
              </strong>
              {statementCommitmentPage && <span>Pág. {statementCommitmentPage}</span>}
              <span className="muted">No altera fulfillment_status</span>
            </div>
            <div>{statementCommitmentSummary}</div>
            {statementCommitmentQuote && (
              <div style={{ marginTop: '0.2rem', fontStyle: 'italic' }}>
                «{statementCommitmentQuote}»
              </div>
            )}
          </div>
          {matchRationale && (
            <div className="muted" style={{ marginTop: '0.35rem', fontSize: '0.82rem' }}>
              {matchRationale}
            </div>
          )}
        </div>
      )}

      {!isMatchTask && !isNewsTask && !isStatementTask && reasons.length > 0 && !editing && (
        <p className="reasons-line">Señales de relevancia: {reasons.join(' · ')}</p>
      )}

      {!editing ? (
        isStatementTask ? (
          verbatimQuote ? (
            <blockquote className="quote">«{verbatimQuote}»</blockquote>
          ) : null
        ) : (
          <>
            <p className="item-summary">{summary || '(Sin resumen)'}</p>
            {verbatimQuote && <blockquote className="quote">«{verbatimQuote}»</blockquote>}
          </>
        )
      ) : isStatementTask ? (
        <div className="review-editor">
          <div className="review-grid">
            <label className="field">
              Relación discursiva con el compromiso (no altera cumplimiento)
              <select
                className="select"
                value={statementRelation}
                onChange={(e) => setStatementRelation(e.target.value as StatementRelationType)}
              >
                {Object.entries(STATEMENT_RELATION_META).map(([k, m]) => (
                  <option key={k} value={k}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      ) : isNewsTask ? (
        <div className="review-editor">
          <div className="review-grid">
            <label className="field">
              Nivel de respaldo oficial
              <select
                className="select"
                value={newsVerificationTier}
                onChange={(e) =>
                  setNewsVerificationTier(e.target.value as CaseEventVerificationTier)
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
          </div>
          <label className="field">
            Titular del hito
            <input
              className="input"
              value={newsTitle}
              onChange={(e) => setNewsTitle(e.target.value)}
            />
          </label>
          <label className="field" style={{ marginTop: '0.5rem' }}>
            Resumen neutro
            <textarea
              className="textarea"
              rows={3}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
            />
          </label>
        </div>
      ) : isMatchTask ? (
        <div className="review-editor">
          <p className="item-summary">{summary}</p>
          <div className="review-grid">
            <label className="field">
              Relación con el compromiso
              <select
                className="select"
                value={relationType}
                onChange={(e) =>
                  setRelationType(
                    e.target.value as 'enacts' | 'advances' | 'partial' | 'contradicts' | 'related',
                  )
                }
              >
                {Object.entries(RELATION_TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      ) : (
        <div className="review-editor">
          <div className="review-grid">
            <label className="field">
              Relevancia
              <select
                className="select"
                value={importanceLevel}
                onChange={(e) => setImportanceLevel(e.target.value as ImportanceLevel)}
              >
                <option value="high">Alta</option>
                <option value="medium">Media</option>
                <option value="low">Baja</option>
              </select>
            </label>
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
                    editedPayload: isMatchTask
                      ? { relationType }
                      : isStatementTask
                        ? { relationType: statementRelation }
                        : isNewsTask
                          ? {
                              title: newsTitle,
                              summary,
                              verificationTier: newsVerificationTier,
                              policyArea,
                            }
                          : {
                              policyArea,
                              actionType,
                              summary,
                              verbatimQuote,
                              pageNumber: pageNumber ? Number(pageNumber) : null,
                              importanceLevel,
                            },
                  })
                }
              >
                Guardar edición y publicar
              </button>
            )}
            <button type="button" className="btn" disabled={busy} onClick={onToggleEdit}>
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

  // Filtros y paginación de Compromisos
  const [commitments, setCommitments] = useState<CommitmentRow[]>([]);
  const [commitmentsTotal, setCommitmentsTotal] = useState(0);
  const [commitmentsOffset, setCommitmentsOffset] = useState(0);
  const [commitmentsLoading, setCommitmentsLoading] = useState(false);
  const [partyFilter, setPartyFilter] = useState('all');
  const [areaFilter, setAreaFilter] = useState('all');
  const [actionFilter, setActionFilter] = useState('all');
  const [importanceFilter, setImportanceFilter] = useState('all');
  const [quoteStatusFilter, setQuoteStatusFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortFilter, setSortFilter] = useState('relevance_desc');
  const [searchQuery, setSearchQuery] = useState('');

  // Filtros y paginación del BOE
  const [boeActs, setBoeActs] = useState<BoeActRow[]>([]);
  const [boeTotal, setBoeTotal] = useState(0);
  const [boeRanks, setBoeRanks] = useState<string[]>([]);
  const [boeOffset, setBoeOffset] = useState(0);
  const [boeLoading, setBoeLoading] = useState(false);
  const [boeSection, setBoeSection] = useState('all');
  const [boeRank, setBoeRank] = useState('all');
  const [boeArea, setBoeArea] = useState('all');
  const [boeTerm, setBoeTerm] = useState('all');
  const [boeFrom, setBoeFrom] = useState('');
  const [boeTo, setBoeTo] = useState('');
  const [boeRelevantOnly, setBoeRelevantOnly] = useState(false);
  const [boeQuery, setBoeQuery] = useState('');

  // Filtros, paginación, lotes y atajos de Curación IA
  const [queueStatus, setQueueStatus] = useState('pending');
  const [queueTaskType, setQueueTaskType] = useState('all');
  const [queueParty, setQueueParty] = useState('all');
  const [queueArea, setQueueArea] = useState('all');
  const [queueAction, setQueueAction] = useState('all');
  const [queueImportance, setQueueImportance] = useState('all');
  const [queueQuoteStatus, setQueueQuoteStatus] = useState('all');
  const [queueConfidence, setQueueConfidence] = useState('all');
  const [queueSort, setQueueSort] = useState('relevance_desc');
  const [queueQuery, setQueueQuery] = useState('');
  const [queuePageSize, setQueuePageSize] = useState(QUEUE_PAGE_SIZE);
  const [queueOffset, setQueueOffset] = useState(0);
  const [queueTotal, setQueueTotal] = useState(0);
  const [queueItems, setQueueItems] = useState<ReviewQueueItem[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);
  const [queueFeedback, setQueueFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(
    null,
  );
  const [busyId, setBusyId] = useState<number | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [activeIndex, setActiveIndex] = useState(0);
  const [editingId, setEditingId] = useState<number | null>(null);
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
      const res = await fetchCommitments({
        party: partyFilter,
        policyArea: areaFilter,
        actionType: actionFilter,
        importance: importanceFilter,
        quoteStatus: quoteStatusFilter,
        reviewStatus: statusFilter,
        q: searchQuery,
        sort: sortFilter,
        limit: COMMITMENTS_PAGE_SIZE,
        offset: commitmentsOffset,
      });
      setCommitments(res.data);
      setCommitmentsTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCommitmentsLoading(false);
    }
  }, [
    partyFilter,
    areaFilter,
    actionFilter,
    importanceFilter,
    quoteStatusFilter,
    statusFilter,
    searchQuery,
    sortFilter,
    commitmentsOffset,
  ]);

  const loadBoe = useCallback(async () => {
    setBoeLoading(true);
    try {
      const res = await fetchBoeActs({
        section: boeSection,
        rank: boeRank,
        policyArea: boeArea,
        term: boeTerm,
        from: boeFrom,
        to: boeTo,
        relevantOnly: boeRelevantOnly,
        q: boeQuery,
        limit: BOE_PAGE_SIZE,
        offset: boeOffset,
      });
      setBoeActs(res.data);
      setBoeTotal(res.total);
      setBoeRanks(res.ranks);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBoeLoading(false);
    }
  }, [boeSection, boeRank, boeArea, boeTerm, boeFrom, boeTo, boeRelevantOnly, boeQuery, boeOffset]);

  const loadQueue = useCallback(async () => {
    setQueueLoading(true);
    try {
      const res = await fetchReviewQueue({
        status: queueStatus,
        taskType: queueTaskType,
        party: queueParty,
        policyArea: queueArea,
        actionType: queueAction,
        importance: queueImportance,
        quoteStatus: queueQuoteStatus,
        confidenceBand: queueConfidence,
        q: queueQuery,
        sort: queueSort,
        limit: queuePageSize,
        offset: queueOffset,
      });
      setQueueItems(res.data);
      setQueueTotal(res.total);
      setSelectedIds(new Set());
      setEditingId(null);
      setActiveIndex((prev) => (res.data.length === 0 ? 0 : Math.min(prev, res.data.length - 1)));
    } catch (err) {
      setQueueFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setQueueLoading(false);
    }
  }, [
    queueStatus,
    queueTaskType,
    queueParty,
    queueArea,
    queueAction,
    queueImportance,
    queueQuoteStatus,
    queueConfidence,
    queueQuery,
    queueSort,
    queuePageSize,
    queueOffset,
  ]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (tab === 'compromisos') {
      void loadCommitments();
    }
  }, [tab, loadCommitments]);

  useEffect(() => {
    if (tab === 'boe') {
      void loadBoe();
    }
  }, [tab, loadBoe]);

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

  const handleDecision = useCallback<ReviewCardProps['onDecision']>(
    async (input) => {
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
    },
    [adminToken, loadOverview, loadQueue],
  );

  const handleBulkDecision = async (action: 'approve' | 'reject') => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkBusy(true);
    setQueueFeedback(null);
    try {
      const res = await submitBulkReviewDecision({ ids, action, adminToken });
      setQueueFeedback({
        tone: 'ok',
        text:
          action === 'approve'
            ? `${res.updatedCount} propuestas aprobadas y publicadas en lote.`
            : `${res.updatedCount} propuestas rechazadas en lote.`,
      });
      await Promise.all([loadOverview(), loadQueue()]);
    } catch (err) {
      setQueueFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleApproveByFilter = async () => {
    if (queueStatus !== 'pending' || queueQuoteStatus !== 'verified' || queueTotal === 0) return;
    const confirmed = window.confirm(
      `¿Aprobar y publicar las ${queueTotal.toLocaleString('es-ES')} propuestas pendientes que cumplen el filtro actual (todas con cita verificada literalmente en el PDF)?`,
    );
    if (!confirmed) return;

    setBulkBusy(true);
    setQueueFeedback(null);
    try {
      const res = await submitApproveByFilter({
        party: queueParty,
        policyArea: queueArea,
        actionType: queueAction,
        importance: queueImportance,
        quoteStatus: 'verified',
        confidenceBand: queueConfidence,
        q: queueQuery,
        adminToken,
      });
      setQueueOffset(0);
      setQueueFeedback({
        tone: 'ok',
        text: `${res.updatedCount.toLocaleString('es-ES')} propuestas aprobadas y publicadas tras verificación literal de cita en PDF.`,
      });
      await Promise.all([loadOverview(), loadQueue()]);
    } catch (err) {
      setQueueFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const toggleSelectId = useCallback((id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const pendingOnPage = queueItems.filter((i) => i.status === 'pending');
  const allPendingSelected =
    pendingOnPage.length > 0 && pendingOnPage.every((i) => selectedIds.has(i.id));

  const toggleSelectAllOnPage = () => {
    if (allPendingSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(pendingOnPage.map((i) => i.id)));
    }
  };

  // Atajos de teclado en la pestaña Curación IA
  useEffect(() => {
    if (tab !== 'cola') return;

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (queueItems.length === 0) return;

      const key = event.key.toLowerCase();
      const activeItem = queueItems[activeIndex];

      if (key === 'j' || key === 'arrowdown') {
        event.preventDefault();
        setActiveIndex((prev) => Math.min(prev + 1, queueItems.length - 1));
      } else if (key === 'k' || key === 'arrowup') {
        event.preventDefault();
        setActiveIndex((prev) => Math.max(prev - 1, 0));
      } else if (key === 'x' && activeItem && activeItem.status === 'pending') {
        event.preventDefault();
        toggleSelectId(activeItem.id);
      } else if (key === 'e' && activeItem) {
        event.preventDefault();
        setEditingId((prev) => (prev === activeItem.id ? null : activeItem.id));
      } else if (
        key === 'a' &&
        activeItem &&
        activeItem.status === 'pending' &&
        busyId === null &&
        !bulkBusy
      ) {
        event.preventDefault();
        void handleDecision({ id: activeItem.id, action: 'approve' });
      } else if (
        key === 'r' &&
        activeItem &&
        activeItem.status === 'pending' &&
        busyId === null &&
        !bulkBusy
      ) {
        event.preventDefault();
        void handleDecision({ id: activeItem.id, action: 'reject' });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tab, queueItems, activeIndex, busyId, bulkBusy, handleDecision, toggleSelectId]);

  const totalSeatsShown =
    data?.parties.reduce((acc, party) => acc + party.seatsCongress29n, 0) ?? 0;
  const isFinalElectionData =
    Boolean(data?.parties.length) &&
    data!.parties.every((party) => party.electionDataStatus === 'definitivo');

  return (
    <div className="shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">Observatorio de datos públicos · España · Legislatura 29-N 2026</p>
          <h1>Rastro Público</h1>
        </div>
        <nav className="tabs" aria-label="Secciones principales" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '0.45rem' }}>
          {(
            [
              {
                group: 'Programa 29-N',
                items: [
                  ['resumen', 'Resumen 29-N'],
                  ['programas', 'Programas'],
                  ['compromisos', 'Compromisos'],
                  ['comparador', 'Comparador'],
                  ['cumplimiento', 'Cumplimiento'],
                ],
              },
              {
                group: 'Instituciones y Dinero Público',
                items: [
                  ['boe', 'BOE'],
                  ['parlamento', 'Parlamento'],
                  ['territorial', 'Estado ↔ CCAA'],
                  ['contratacion', 'Contratos y BDNS'],
                  ['control', 'SEPI y Control'],
                  [
                    'indicadores',
                    data && data.stats.indicatorsCount > 0
                      ? `Indicadores (${data.stats.indicatorsCount})`
                      : 'Indicadores',
                  ],
                ],
              },
              {
                group: 'Radar y Curación',
                items: [
                  [
                    'casos',
                    data && data.stats.casesCount > 0
                      ? `Casos / Radar (${data.stats.casesCount})`
                      : 'Casos / Radar',
                  ],
                  [
                    'comparecencias',
                    data && data.stats.statementsCount > 0
                      ? `Comparecencias (${data.stats.statementsCount})`
                      : 'Comparecencias',
                  ],
                  ['fuentes', 'Fuentes'],
                  [
                    'cola',
                    data && data.stats.pendingReviewsCount > 0
                      ? `Curación IA (${data.stats.pendingReviewsCount})`
                      : 'Curación IA',
                  ],
                ],
              },
            ] as ReadonlyArray<{ group: string; items: ReadonlyArray<readonly [Tab, string]> }>
          ).map((section) => (
            <div
              key={section.group}
              style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.35rem' }}
            >
              <span
                className="muted"
                style={{
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em',
                  minWidth: '125px',
                }}
              >
                {section.group}
              </span>
              {section.items.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={tab === key ? 'tab active' : 'tab'}
                  onClick={() => setTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>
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
                <strong className="kpi-value">{data.stats.partiesCount} partidos</strong>
                <span className="kpi-sub">
                  {totalSeatsShown} / 350 escaños ({isFinalElectionData ? 'con voto CERA' : 'provisional'})
                </span>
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
                  {data.stats.commitmentsQuoteVerifiedCount} citas verificadas
                </span>
              </article>
              <article className="kpi">
                <span className="kpi-label">Normas del BOE</span>
                <strong className="kpi-value">{data.stats.legalActsCount}</strong>
                <span className="kpi-sub">
                  {data.stats.legalActsRelevantCount} sustantivas ·{' '}
                  {data.stats.legalMatchesApprovedCount} cruces aprobados
                  {data.stats.legalMatchesQuoteVerifiedCount > 0
                    ? ` · ${data.stats.legalMatchesQuoteVerifiedCount} citas BOE`
                    : ''}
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
                      {isFinalElectionData ? (
                        <>
                          Escaños consolidados tras el recuento del voto CERA (PSOE +1 en A Coruña,
                          BNG −1; votos totales pendientes solo de proclamación oficial en el BOE).
                          Mayoría absoluta: <strong>176 escaños</strong> (total mostrado:{' '}
                          {totalSeatsShown} de 350).
                        </>
                      ) : (
                        <>
                          Datos provisionales pendientes de escrutinio general y voto CERA. Mayoría
                          absoluta: <strong>176 escaños</strong> (total mostrado: {totalSeatsShown}{' '}
                          de 350).
                        </>
                      )}
                    </p>
                  </div>
                </div>

                <div
                  className="seat-bar"
                  role="img"
                  aria-label={
                    isFinalElectionData
                      ? 'Reparto definitivo de escaños tras voto CERA'
                      : 'Reparto provisional de escaños'
                  }
                >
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
                            <span
                              className={
                                party.electionDataStatus === 'definitivo'
                                  ? 'badge ok'
                                  : 'badge muted'
                              }
                              title={party.electionDataNotes ?? undefined}
                            >
                              {party.electionDataStatus === 'definitivo'
                                ? 'Definitivo (CERA)'
                                : party.electionDataStatus}
                            </span>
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
                      Ordenados por relevancia heurística explicable (pasa el ratón por la insignia
                      para ver las señales). Solo los marcados como <strong>Publicado</strong> han
                      pasado revisión humana.
                    </p>
                  </div>
                </div>

                <div className="filters-bar">
                  <select
                    className="select"
                    aria-label="Filtrar por partido"
                    value={partyFilter}
                    onChange={(e) => {
                      setPartyFilter(e.target.value);
                      setCommitmentsOffset(0);
                    }}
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
                    onChange={(e) => {
                      setAreaFilter(e.target.value);
                      setCommitmentsOffset(0);
                    }}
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
                    aria-label="Filtrar por tipo de acción"
                    value={actionFilter}
                    onChange={(e) => {
                      setActionFilter(e.target.value);
                      setCommitmentsOffset(0);
                    }}
                  >
                    <option value="all">Todas las acciones</option>
                    {Object.entries(ACTION_TYPE_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>

                  <select
                    className="select"
                    aria-label="Filtrar por relevancia"
                    value={importanceFilter}
                    onChange={(e) => {
                      setImportanceFilter(e.target.value);
                      setCommitmentsOffset(0);
                    }}
                  >
                    <option value="all">Toda relevancia</option>
                    <option value="high">Relevancia alta</option>
                    <option value="medium">Relevancia media</option>
                    <option value="low">Relevancia baja</option>
                  </select>

                  <select
                    className="select"
                    aria-label="Filtrar por verificación de cita"
                    value={quoteStatusFilter}
                    onChange={(e) => {
                      setQuoteStatusFilter(e.target.value);
                      setCommitmentsOffset(0);
                    }}
                  >
                    <option value="all">Todas las citas</option>
                    <option value="verified">✓ Cita verificada en PDF</option>
                    <option value="page_mismatch">Página distinta</option>
                    <option value="partial">Coincidencia parcial</option>
                    <option value="unverified">Cita no verificada</option>
                  </select>

                  <select
                    className="select"
                    aria-label="Filtrar por estado"
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(e.target.value);
                      setCommitmentsOffset(0);
                    }}
                  >
                    <option value="all">Todos los estados</option>
                    <option value="published">Solo publicados</option>
                    <option value="draft_ai">Borrador IA</option>
                    <option value="rejected">Rechazados</option>
                  </select>

                  <select
                    className="select"
                    aria-label="Ordenar compromisos"
                    value={sortFilter}
                    onChange={(e) => {
                      setSortFilter(e.target.value);
                      setCommitmentsOffset(0);
                    }}
                  >
                    <option value="relevance_desc">Mayor relevancia primero</option>
                    <option value="relevance_asc">Menor relevancia primero</option>
                    <option value="page_asc">Orden de programa (pág.)</option>
                    <option value="recent">Más recientes</option>
                  </select>

                  <input
                    type="search"
                    className="input grow"
                    placeholder="Buscar por resumen, cita o código..."
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setCommitmentsOffset(0);
                    }}
                  />
                </div>

                {commitmentsLoading ? (
                  <p className="loading">Buscando compromisos...</p>
                ) : commitments.length === 0 ? (
                  <p className="muted">No hay compromisos que coincidan con estos filtros.</p>
                ) : (
                  <>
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
                              <ImportanceBadge
                                level={c.importanceLevel}
                                score={c.relevanceScore}
                                reasons={c.relevanceMeta?.reasons}
                                source={c.relevanceMeta?.source}
                              />
                              <QuoteBadge
                                status={c.quoteVerificationStatus}
                                meta={c.quoteVerificationMeta}
                              />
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

                    <div className="pager">
                      <span className="muted">
                        Mostrando {commitmentsOffset + 1}–
                        {Math.min(commitmentsOffset + commitments.length, commitmentsTotal)} de{' '}
                        {commitmentsTotal.toLocaleString('es-ES')} compromisos
                      </span>
                      <div className="btn-row" style={{ marginTop: 0 }}>
                        <button
                          type="button"
                          className="btn"
                          disabled={commitmentsOffset === 0}
                          onClick={() =>
                            setCommitmentsOffset((prev) => Math.max(0, prev - COMMITMENTS_PAGE_SIZE))
                          }
                        >
                          ← Anterior
                        </button>
                        <button
                          type="button"
                          className="btn"
                          disabled={commitmentsOffset + commitments.length >= commitmentsTotal}
                          onClick={() =>
                            setCommitmentsOffset((prev) => prev + COMMITMENTS_PAGE_SIZE)
                          }
                        >
                          Siguiente →
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </section>
            )}

            {tab === 'boe' && (
              <section className="card">
                <div className="card-head">
                  <div>
                    <h2>Boletín Oficial del Estado (BOE) — Normas y disposiciones</h2>
                    <p className="muted">
                      Ingerido desde la API oficial de Datos Abiertos de AEBOE (<code>ingest-boe</code>)
                      y cruzado contra los compromisos electorales publicados (<code>match-boe</code>).
                    </p>
                  </div>
                </div>

                <div className="filters-bar">
                  {data.governmentTerms.length > 0 && (
                    <select
                      className="select"
                      aria-label="Filtrar por mandato de Gobierno"
                      value={boeTerm}
                      onChange={(e) => {
                        setBoeTerm(e.target.value);
                        setBoeOffset(0);
                      }}
                    >
                      <option value="all">Todos los mandatos</option>
                      {data.governmentTerms.map((t) => (
                        <option key={t.slug} value={t.slug}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  )}

                  <input
                    type="date"
                    className="input"
                    aria-label="Fecha BOE desde"
                    title="Publicado desde"
                    value={boeFrom}
                    onChange={(e) => {
                      setBoeFrom(e.target.value);
                      setBoeOffset(0);
                    }}
                  />

                  <input
                    type="date"
                    className="input"
                    aria-label="Fecha BOE hasta"
                    title="Publicado hasta"
                    value={boeTo}
                    onChange={(e) => {
                      setBoeTo(e.target.value);
                      setBoeOffset(0);
                    }}
                  />

                  <select
                    className="select"
                    aria-label="Filtrar por sección BOE"
                    value={boeSection}
                    onChange={(e) => {
                      setBoeSection(e.target.value);
                      setBoeOffset(0);
                    }}
                  >
                    <option value="all">Todas las secciones</option>
                    <option value="1">Sección I — Disposiciones generales</option>
                    <option value="3">Sección III — Otras disposiciones</option>
                  </select>

                  <select
                    className="select"
                    aria-label="Filtrar por rango normativo"
                    value={boeRank}
                    onChange={(e) => {
                      setBoeRank(e.target.value);
                      setBoeOffset(0);
                    }}
                  >
                    <option value="all">Todos los rangos</option>
                    {boeRanks.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>

                  <select
                    className="select"
                    aria-label="Filtrar por área temática"
                    value={boeArea}
                    onChange={(e) => {
                      setBoeArea(e.target.value);
                      setBoeOffset(0);
                    }}
                  >
                    <option value="all">Todas las áreas</option>
                    {Object.entries(POLICY_AREA_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>

                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={boeRelevantOnly}
                      onChange={(e) => {
                        setBoeRelevantOnly(e.target.checked);
                        setBoeOffset(0);
                      }}
                    />
                    Solo normas sustantivas
                  </label>

                  <input
                    type="search"
                    className="input grow"
                    placeholder="Buscar por BOE-A-..., título o ministerio..."
                    value={boeQuery}
                    onChange={(e) => {
                      setBoeQuery(e.target.value);
                      setBoeOffset(0);
                    }}
                  />
                </div>

                {boeLoading ? (
                  <p className="loading">Cargando normas del BOE...</p>
                ) : boeActs.length === 0 ? (
                  <p className="muted">
                    No hay disposiciones del BOE que coincidan con estos filtros. Ejecuta{' '}
                    <code>npm run worker -- ingest-boe --days=7</code> para ingerir los últimos días.
                  </p>
                ) : (
                  <>
                    <div className="commitment-list">
                      {boeActs.map((act) => (
                        <article key={act.id} className="commitment-card">
                          <div className="item-meta">
                            <code>{act.boeId}</code>
                            <span className="muted">
                              {new Date(act.publishedAt).toLocaleDateString('es-ES')}
                            </span>
                            {act.rank && <span className="badge ok">{act.rank}</span>}
                            {act.sectionCode && (
                              <span className="badge muted">Sec. {act.sectionCode}</span>
                            )}
                            {act.policyArea && (
                              <span className="badge muted">
                                {POLICY_AREA_LABELS[act.policyArea] ?? act.policyArea}
                              </span>
                            )}
                            {act.governmentTerm && (
                              <span className="badge warn" title={act.governmentTerm.name}>
                                {act.governmentTerm.status === 'outgoing'
                                  ? 'Gob. saliente'
                                  : act.governmentTerm.name}
                              </span>
                            )}
                            {!act.isRelevant && <span className="badge muted">Trámite / menor</span>}
                          </div>

                          <p className="item-summary">{act.title}</p>

                          <div className="item-meta" style={{ marginBottom: 0 }}>
                            {act.department && <span className="muted">{act.department}</span>}
                            {act.epigraph && <span className="muted">· {act.epigraph}</span>}
                            <a href={act.sourceUrl} target="_blank" rel="noreferrer">
                              BOE oficial ↗
                            </a>
                            {act.pdfUrl && (
                              <a href={act.pdfUrl} target="_blank" rel="noreferrer">
                                PDF ↗
                              </a>
                            )}
                            {act.xmlUrl && (
                              <a
                                href={act.xmlUrl}
                                target="_blank"
                                rel="noreferrer"
                                title={
                                  act.xmlSha256
                                    ? `XML oficial archivado (SHA-256: ${act.xmlSha256.slice(0, 12)}…)`
                                    : 'XML oficial AEBOE'
                                }
                              >
                                XML ↗
                              </a>
                            )}
                          </div>

                          {act.matches.length > 0 && (
                            <div className="boe-matches">
                              {act.matches.map((m) => (
                                <div key={m.id} className="boe-match-row">
                                  <div className="boe-match-head">
                                    <span
                                      className="swatch"
                                      style={{ backgroundColor: m.partyColor, marginRight: 0 }}
                                    />
                                    <strong>{m.partyShortName}</strong>
                                    <code>{m.code}</code>
                                    <span
                                      className={`badge ${m.reviewStatus === 'approved' ? 'ok' : m.reviewStatus === 'rejected' ? 'err' : 'warn'}`}
                                    >
                                      {RELATION_TYPE_LABELS[m.relationType] ?? m.relationType} (
                                      {m.reviewStatus === 'approved'
                                        ? 'validado'
                                        : m.reviewStatus === 'rejected'
                                          ? 'descartado'
                                          : 'pendiente'}
                                      )
                                    </span>
                                    <BoeQuoteBadge
                                      status={m.boeQuoteStatus}
                                      meta={m.boeQuoteMeta}
                                    />
                                    <span>{m.summary}</span>
                                  </div>
                                  {m.boeQuote && (
                                    <blockquote className="boe-quote">
                                      <div className="boe-quote-meta">
                                        {m.boeArticle && <strong>{m.boeArticle}</strong>}
                                        {m.analysisProvider && (
                                          <span>
                                            {m.analysisProvider}
                                            {m.analysisModel ? `/${m.analysisModel}` : ''}
                                          </span>
                                        )}
                                      </div>
                                      «{m.boeQuote}»
                                    </blockquote>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </article>
                      ))}
                    </div>

                    <div className="pager">
                      <span className="muted">
                        Mostrando {boeOffset + 1}–{Math.min(boeOffset + boeActs.length, boeTotal)} de{' '}
                        {boeTotal.toLocaleString('es-ES')} disposiciones
                      </span>
                      <div className="btn-row" style={{ marginTop: 0 }}>
                        <button
                          type="button"
                          className="btn"
                          disabled={boeOffset === 0}
                          onClick={() => setBoeOffset((prev) => Math.max(0, prev - BOE_PAGE_SIZE))}
                        >
                          ← Anterior
                        </button>
                        <button
                          type="button"
                          className="btn"
                          disabled={boeOffset + boeActs.length >= boeTotal}
                          onClick={() => setBoeOffset((prev) => prev + BOE_PAGE_SIZE)}
                        >
                          Siguiente →
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </section>
            )}

            {tab === 'casos' && (
              <CasesTab
                policyAreaLabels={POLICY_AREA_LABELS}
                fulfillmentLabels={FULFILLMENT_STATUS_LABELS}
                sources={data.sources}
                parties={data.parties}
                adminToken={adminToken}
                onDataChanged={() => {
                  void loadOverview();
                }}
              />
            )}

            {tab === 'comparecencias' && (
              <StatementsTab
                policyAreaLabels={POLICY_AREA_LABELS}
                fulfillmentLabels={FULFILLMENT_STATUS_LABELS}
                sources={data.sources}
                parties={data.parties}
                adminToken={adminToken}
                onDataChanged={() => {
                  void loadOverview();
                }}
              />
            )}

            {tab === 'indicadores' && (
              <IndicatorsTab
                adminToken={adminToken}
                onDataChanged={() => {
                  void loadOverview();
                }}
              />
            )}

            {tab === 'parlamento' && (
              <ParliamentTab
                parties={data.parties}
                policyAreaLabels={POLICY_AREA_LABELS}
              />
            )}

            {tab === 'contratacion' && (
              <ProcurementTab policyAreaLabels={POLICY_AREA_LABELS} />
            )}

            {tab === 'control' && <GovernanceTab />}

            {tab === 'territorial' && (
              <TerritorialTab
                policyAreaLabels={POLICY_AREA_LABELS}
                onOpenIndicators={() => setTab('indicadores')}
              />
            )}

            {tab === 'fuentes' && (
              <section className="card">
                <div className="card-head">
                  <div>
                    <h2>Registro de fuentes oficiales y de contexto</h2>
                    <p className="muted">
                      Separación estricta: toda norma, votación, contrato o cumplimiento se apoya
                      en <strong>fuentes primarias oficiales</strong>. Las agencias y medios solo
                      aportan contexto y seguimiento en la pestaña <strong>Casos / Radar</strong>.
                    </p>
                  </div>
                </div>
                <h3 style={{ marginTop: '0.5rem' }}>Fuentes oficiales primarias y órganos fiscalizadores</h3>
                <div className="source-grid">
                  {data.sources
                    .filter(
                      (src) =>
                        src.sourceType === 'official_primary' ||
                        src.sourceType === 'institutional_audit',
                    )
                    .map((src) => (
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

                {data.sources.some(
                  (src) => src.sourceType === 'press_agency' || src.sourceType === 'media',
                ) && (
                  <>
                    <h3 style={{ marginTop: '1.5rem' }}>
                      Agencias y medios de contexto informativo (solo metadatos y enlace)
                    </h3>
                    <div className="source-grid">
                      {data.sources
                        .filter(
                          (src) => src.sourceType === 'press_agency' || src.sourceType === 'media',
                        )
                        .map((src) => (
                          <article key={src.slug} className="source-item">
                            <div className="source-top">
                              <strong>{src.name}</strong>
                              <span className="badge warn">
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
                  </>
                )}
              </section>
            )}

            {tab === 'cola' && (
              <section className="card">
                <div className="card-head">
                  <div>
                    <h2>Bandeja de curación asistida por IA y ejecuciones</h2>
                    <p className="muted">
                      Filtra por partido, área, relevancia o confianza, aprueba en lote o usa el
                      teclado para revisar rápido.
                    </p>
                  </div>
                </div>

                <div className="filters-bar">
                  <select
                    className="select"
                    aria-label="Filtrar cola por estado"
                    value={queueStatus}
                    onChange={(e) => {
                      setQueueStatus(e.target.value);
                      setQueueOffset(0);
                    }}
                  >
                    <option value="pending">Pendientes</option>
                    <option value="approved">Aprobadas</option>
                    <option value="edited">Editadas</option>
                    <option value="rejected">Rechazadas</option>
                    <option value="all">Todas</option>
                  </select>

                  <select
                    className="select"
                    aria-label="Filtrar cola por tipo de tarea"
                    value={queueTaskType}
                    onChange={(e) => {
                      setQueueTaskType(e.target.value);
                      setQueueOffset(0);
                    }}
                  >
                    <option value="all">Todas las tareas</option>
                    <option value="manifesto_extraction">Extracción de programas</option>
                    <option value="commitment_match">Cruces BOE ↔ Compromisos</option>
                    <option value="news_linking">Casos / Noticias (Fase 1.5)</option>
                    <option value="statement_contrast">Comparecencias ↔ Programas (Fase 1.6)</option>
                    <option value="parliament_match">Parlamento ↔ Programas (Fase 2)</option>
                    <option value="entity_resolution">Resolución de entidades (Fase 3)</option>
                  </select>

                  <select
                    className="select"
                    aria-label="Filtrar cola por partido"
                    value={queueParty}
                    onChange={(e) => {
                      setQueueParty(e.target.value);
                      setQueueOffset(0);
                    }}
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
                    aria-label="Filtrar cola por área"
                    value={queueArea}
                    onChange={(e) => {
                      setQueueArea(e.target.value);
                      setQueueOffset(0);
                    }}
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
                    aria-label="Filtrar cola por acción"
                    value={queueAction}
                    onChange={(e) => {
                      setQueueAction(e.target.value);
                      setQueueOffset(0);
                    }}
                  >
                    <option value="all">Todas las acciones</option>
                    {Object.entries(ACTION_TYPE_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>

                  <select
                    className="select"
                    aria-label="Filtrar cola por relevancia"
                    value={queueImportance}
                    onChange={(e) => {
                      setQueueImportance(e.target.value);
                      setQueueOffset(0);
                    }}
                  >
                    <option value="all">Toda relevancia</option>
                    <option value="high">Relevancia alta</option>
                    <option value="medium">Relevancia media</option>
                    <option value="low">Relevancia baja</option>
                  </select>

                  <select
                    className="select"
                    aria-label="Filtrar cola por verificación de cita"
                    value={queueQuoteStatus}
                    onChange={(e) => {
                      setQueueQuoteStatus(e.target.value);
                      setQueueOffset(0);
                    }}
                  >
                    <option value="all">Todas las citas</option>
                    <option value="verified">✓ Cita verificada en PDF</option>
                    <option value="page_mismatch">Página distinta</option>
                    <option value="partial">Coincidencia parcial</option>
                    <option value="unverified">Cita no verificada</option>
                  </select>

                  <select
                    className="select"
                    aria-label="Filtrar cola por confianza"
                    value={queueConfidence}
                    onChange={(e) => {
                      setQueueConfidence(e.target.value);
                      setQueueOffset(0);
                    }}
                  >
                    <option value="all">Cualquier confianza</option>
                    <option value="low">Confianza &lt; 80 % (revisar)</option>
                    <option value="high85">Confianza ≥ 85 %</option>
                    <option value="high90">Confianza ≥ 90 %</option>
                  </select>

                  <select
                    className="select"
                    aria-label="Ordenar cola"
                    value={queueSort}
                    onChange={(e) => {
                      setQueueSort(e.target.value);
                      setQueueOffset(0);
                    }}
                  >
                    <option value="relevance_desc">Mayor relevancia primero</option>
                    <option value="relevance_asc">Menor relevancia primero</option>
                    <option value="confidence_asc">Menor confianza primero</option>
                    <option value="confidence_desc">Mayor confianza primero</option>
                    <option value="page_asc">Orden de programa (pág.)</option>
                    <option value="recent">Más recientes</option>
                  </select>

                  <select
                    className="select"
                    aria-label="Elementos por página"
                    value={queuePageSize}
                    onChange={(e) => {
                      setQueuePageSize(Number(e.target.value));
                      setQueueOffset(0);
                    }}
                  >
                    <option value={25}>25 / pág.</option>
                    <option value={50}>50 / pág.</option>
                    <option value={100}>100 / pág.</option>
                  </select>

                  <input
                    type="search"
                    className="input grow"
                    placeholder="Buscar en resumen, cita o código..."
                    value={queueQuery}
                    onChange={(e) => {
                      setQueueQuery(e.target.value);
                      setQueueOffset(0);
                    }}
                  />

                  {data.stats.adminAuthRequired && (
                    <input
                      type="password"
                      className="input"
                      placeholder="ADMIN_API_TOKEN..."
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

                {queueItems.length > 0 && (
                  <div className="bulk-bar">
                    <div className="bulk-left">
                      {pendingOnPage.length > 0 && (
                        <>
                          <label className="check-label">
                            <input
                              type="checkbox"
                              checked={allPendingSelected}
                              onChange={toggleSelectAllOnPage}
                            />
                            Seleccionar página ({pendingOnPage.length})
                          </label>
                          {selectedIds.size > 0 && (
                            <>
                              <button
                                type="button"
                                className="btn primary"
                                disabled={bulkBusy}
                                onClick={() => void handleBulkDecision('approve')}
                              >
                                Aprobar seleccionados ({selectedIds.size})
                              </button>
                              <button
                                type="button"
                                className="btn danger"
                                disabled={bulkBusy}
                                onClick={() => void handleBulkDecision('reject')}
                              >
                                Rechazar seleccionados ({selectedIds.size})
                              </button>
                            </>
                          )}
                          {queueStatus === 'pending' &&
                            queueQuoteStatus === 'verified' &&
                            queueTotal > 0 && (
                              <button
                                type="button"
                                className="btn accent"
                                disabled={bulkBusy}
                                onClick={() => void handleApproveByFilter()}
                              >
                                Aprobar todo el filtro ({queueTotal.toLocaleString('es-ES')})
                              </button>
                            )}
                        </>
                      )}
                    </div>
                    <div className="bulk-right">
                      <span className="kbd-hint">
                        Atajos: <kbd>J</kbd>/<kbd>K</kbd> mover · <kbd>A</kbd> aprobar ·{' '}
                        <kbd>E</kbd> editar · <kbd>R</kbd> rechazar · <kbd>X</kbd> seleccionar
                      </span>
                    </div>
                  </div>
                )}

                {queueLoading ? (
                  <p className="loading">Cargando cola de revisión...</p>
                ) : queueItems.length === 0 ? (
                  <p className="muted">
                    No hay propuestas en estado «{queueStatus}» con estos filtros.
                  </p>
                ) : (
                  <>
                    <div className="review-list">
                      {queueItems.map((item, idx) => (
                        <ReviewCard
                          key={item.id}
                          item={item}
                          busy={busyId === item.id || bulkBusy}
                          isActive={idx === activeIndex}
                          isSelected={selectedIds.has(item.id)}
                          editing={editingId === item.id}
                          onFocus={() => setActiveIndex(idx)}
                          onToggleSelect={() => toggleSelectId(item.id)}
                          onToggleEdit={() =>
                            setEditingId((prev) => (prev === item.id ? null : item.id))
                          }
                          onDecision={handleDecision}
                        />
                      ))}
                    </div>

                    <div className="pager">
                      <span className="muted">
                        Mostrando {queueOffset + 1}–
                        {Math.min(queueOffset + queueItems.length, queueTotal)} de{' '}
                        {queueTotal.toLocaleString('es-ES')} propuestas
                      </span>
                      <div className="btn-row" style={{ marginTop: 0 }}>
                        <button
                          type="button"
                          className="btn"
                          disabled={queueOffset === 0}
                          onClick={() =>
                            setQueueOffset((prev) => Math.max(0, prev - queuePageSize))
                          }
                        >
                          ← Anterior
                        </button>
                        <button
                          type="button"
                          className="btn"
                          disabled={queueOffset + queueItems.length >= queueTotal}
                          onClick={() => setQueueOffset((prev) => prev + queuePageSize)}
                        >
                          Siguiente →
                        </button>
                      </div>
                    </div>
                  </>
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

            {tab === 'comparador' && (
              <CompareTab
                policyAreaLabels={POLICY_AREA_LABELS}
                actionTypeLabels={ACTION_TYPE_LABELS}
                fulfillmentLabels={FULFILLMENT_STATUS_LABELS}
              />
            )}

            {tab === 'cumplimiento' && (
              <FulfillmentTab
                policyAreaLabels={POLICY_AREA_LABELS}
                relationTypeLabels={RELATION_TYPE_LABELS}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
