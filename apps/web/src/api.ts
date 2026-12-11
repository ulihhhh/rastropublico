export type ImportanceLevel = 'high' | 'medium' | 'low';
export type QuoteVerificationStatus =
  | 'pending'
  | 'verified'
  | 'page_mismatch'
  | 'partial'
  | 'unverified';

export interface RelevanceMeta {
  reasons: string[];
  source: 'heuristic' | 'ai' | 'manual';
}

export type BoeQuoteVerificationStatus =
  | 'pending'
  | 'verified'
  | 'partial'
  | 'unverified'
  | 'not_applicable';

export interface BoeQuoteVerificationMeta {
  matchedSection: string | null;
  similarity: number;
  checkedAt: string;
  xmlSha256: string | null;
  note?: string;
}

export interface QuoteVerificationMeta {
  matchedPage: number | null;
  similarity: number;
  checkedAt: string;
  note?: string;
}

export interface PartyRow {
  id: number;
  slug: string;
  shortName: string;
  fullName: string;
  colorHex: string;
  scope: string;
  territory: string;
  seatsCongress29n: number;
  votes29n: number | null;
  voteSharePct29n: string | null;
  roleStatus: string;
  websiteUrl: string | null;
  electionDataStatus: string;
  electionDataNotes: string | null;
}

export interface ManifestoRow {
  id: number;
  partyId: number;
  partySlug: string;
  partyShortName: string;
  partyColor: string;
  electionSlug: string;
  documentKind: string;
  title: string;
  officialUrl: string | null;
  fallbackPageUrl: string | null;
  localRelPath: string | null;
  sha256: string | null;
  fileSizeBytes: number | null;
  pageCount: number | null;
  status: string;
  downloadedAt: string | null;
  notes: string | null;
}

export interface SourceRow {
  id: number;
  slug: string;
  name: string;
  sourceType: string;
  baseUrl: string;
  description: string | null;
}

export interface IngestionRunRow {
  id: number;
  jobName: string;
  sourceSlug: string | null;
  status: string;
  itemsProcessed: number;
  itemsCreated: number;
  itemsUpdated: number;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface ReviewQueueItem {
  id: number;
  taskType: string;
  targetTable: string;
  targetId: number | null;
  proposedPayload: Record<string, unknown>;
  evidenceCitations: Array<Record<string, unknown>>;
  provider: string;
  model: string;
  confidence: string | null;
  status: string;
  reviewerNotes: string | null;
  createdAt: string;
  reviewedAt: string | null;
  partySlug: string | null;
  partyShortName: string | null;
  partyColor: string | null;
  relevanceScore: number | null;
  importanceLevel: ImportanceLevel | null;
  relevanceMeta: RelevanceMeta | null;
  quoteVerificationStatus: QuoteVerificationStatus | null;
  quoteVerificationMeta: QuoteVerificationMeta | null;
  boeArticle: string | null;
  boeQuote: string | null;
  boeQuoteStatus: BoeQuoteVerificationStatus | null;
  boeQuoteMeta: BoeQuoteVerificationMeta | null;
  analysisProvider: string | null;
  analysisModel: string | null;
}

export interface CommitmentRow {
  id: number;
  manifestoId: number;
  partyId: number;
  partySlug: string;
  partyShortName: string;
  partyColor: string;
  manifestoTitle: string;
  localRelPath: string | null;
  code: string;
  policyArea: string;
  actionType: string;
  summary: string;
  verbatimQuote: string;
  pageNumber: number | null;
  fulfillmentStatus: string;
  reviewStatus: string;
  relevanceScore: number;
  importanceLevel: ImportanceLevel;
  relevanceMeta: RelevanceMeta;
  quoteVerificationStatus: QuoteVerificationStatus;
  quoteVerificationMeta: QuoteVerificationMeta | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedResponse<T> {
  data: T[];
  count: number;
  total: number;
  limit: number;
  offset: number;
}

export interface GovernmentTermRow {
  id: number;
  slug: string;
  name: string;
  legislature: string;
  status: string;
  startsAt: string;
  endsAt: string | null;
  governingPartySlugs: string[];
  notes: string | null;
}

export interface BoeActMatchRow {
  id: number;
  legalActId: number;
  commitmentId: number;
  relationType: string;
  score: string;
  rationale: string;
  boeArticle: string | null;
  boeQuote: string | null;
  boeQuoteStatus: BoeQuoteVerificationStatus;
  boeQuoteMeta: BoeQuoteVerificationMeta | null;
  analysisProvider: string | null;
  analysisModel: string | null;
  reviewStatus: string;
  code: string;
  summary: string;
  partySlug: string;
  partyShortName: string;
  partyColor: string;
}

export interface BoeActRow {
  id: number;
  boeId: string;
  title: string;
  department: string | null;
  rank: string | null;
  sectionCode: string | null;
  sectionName: string | null;
  epigraph: string | null;
  policyArea: string | null;
  publishedAt: string;
  sourceUrl: string;
  pdfUrl: string | null;
  xmlUrl: string | null;
  xmlSha256: string | null;
  xmlFetchedAt: string | null;
  isRelevant: boolean;
  summary: string | null;
  reviewStatus: string;
  governmentTerm: {
    slug: string;
    name: string;
    status: string;
    governingPartySlugs: string[];
  } | null;
  matches: BoeActMatchRow[];
}

export interface BoeResponse extends PaginatedResponse<BoeActRow> {
  ranks: string[];
}

export interface OverviewResponse {
  stats: {
    partiesCount: number;
    manifestosTotal: number;
    manifestosArchived: number;
    commitmentsCount: number;
    commitmentsPublishedCount: number;
    commitmentsHighCount: number;
    commitmentsQuoteVerifiedCount: number;
    legalActsCount: number;
    legalActsRelevantCount: number;
    legalMatchesTotalCount: number;
    legalMatchesApprovedCount: number;
    legalMatchesQuoteVerifiedCount: number;
    casesCount: number;
    casesPublishedCount: number;
    caseEventsCount: number;
    organizationsCount: number;
    statementsCount: number;
    statementsPublishedCount: number;
    indicatorsCount: number;
    indicatorObservationsCount: number;
    sourcesCount: number;
    pendingReviewsCount: number;
    adminAuthRequired: boolean;
  };
  parties: PartyRow[];
  manifestos: ManifestoRow[];
  sources: SourceRow[];
  governmentTerms: GovernmentTermRow[];
  recentRuns: IngestionRunRow[];
  pendingReviews: ReviewQueueItem[];
}

export async function fetchOverview(): Promise<OverviewResponse> {
  const res = await fetch('/api/overview');
  if (!res.ok) {
    throw new Error(`Error al cargar datos (${res.status})`);
  }
  return (await res.json()) as OverviewResponse;
}

export async function fetchCommitments(filters: {
  party?: string;
  policyArea?: string;
  actionType?: string;
  importance?: string;
  quoteStatus?: string;
  reviewStatus?: string;
  q?: string;
  sort?: string;
  limit?: number;
  offset?: number;
}): Promise<PaginatedResponse<CommitmentRow>> {
  const params = new URLSearchParams();
  if (filters.party && filters.party !== 'all') params.set('party', filters.party);
  if (filters.policyArea && filters.policyArea !== 'all') {
    params.set('policyArea', filters.policyArea);
  }
  if (filters.actionType && filters.actionType !== 'all') {
    params.set('actionType', filters.actionType);
  }
  if (filters.importance && filters.importance !== 'all') {
    params.set('importance', filters.importance);
  }
  if (filters.quoteStatus && filters.quoteStatus !== 'all') {
    params.set('quoteStatus', filters.quoteStatus);
  }
  if (filters.reviewStatus && filters.reviewStatus !== 'all') {
    params.set('reviewStatus', filters.reviewStatus);
  }
  if (filters.q?.trim()) params.set('q', filters.q.trim());
  if (filters.sort) params.set('sort', filters.sort);
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.offset) params.set('offset', String(filters.offset));

  const qs = params.toString();
  const res = await fetch(`/api/commitments${qs ? `?${qs}` : ''}`);
  if (!res.ok) {
    throw new Error(`Error al cargar compromisos (${res.status})`);
  }
  return (await res.json()) as PaginatedResponse<CommitmentRow>;
}

export async function fetchBoeActs(filters: {
  section?: string;
  rank?: string;
  policyArea?: string;
  term?: string;
  from?: string;
  to?: string;
  relevantOnly?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}): Promise<BoeResponse> {
  const params = new URLSearchParams();
  if (filters.section && filters.section !== 'all') params.set('section', filters.section);
  if (filters.rank && filters.rank !== 'all') params.set('rank', filters.rank);
  if (filters.policyArea && filters.policyArea !== 'all') {
    params.set('policyArea', filters.policyArea);
  }
  if (filters.term && filters.term !== 'all') params.set('term', filters.term);
  if (filters.from?.trim()) params.set('from', filters.from.trim());
  if (filters.to?.trim()) params.set('to', filters.to.trim());
  if (filters.relevantOnly) params.set('relevantOnly', 'true');
  if (filters.q?.trim()) params.set('q', filters.q.trim());
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.offset) params.set('offset', String(filters.offset));

  const qs = params.toString();
  const res = await fetch(`/api/boe${qs ? `?${qs}` : ''}`);
  if (!res.ok) {
    throw new Error(`Error al cargar normas del BOE (${res.status})`);
  }
  return (await res.json()) as BoeResponse;
}

export async function fetchReviewQueue(filters: {
  status: string;
  taskType?: string;
  party?: string;
  policyArea?: string;
  actionType?: string;
  importance?: string;
  quoteStatus?: string;
  confidenceBand?: string;
  q?: string;
  sort?: string;
  limit?: number;
  offset?: number;
}): Promise<PaginatedResponse<ReviewQueueItem>> {
  const params = new URLSearchParams({
    status: filters.status,
    limit: String(filters.limit ?? 25),
    offset: String(filters.offset ?? 0),
  });
  if (filters.taskType && filters.taskType !== 'all') params.set('taskType', filters.taskType);
  if (filters.party && filters.party !== 'all') params.set('party', filters.party);
  if (filters.policyArea && filters.policyArea !== 'all') {
    params.set('policyArea', filters.policyArea);
  }
  if (filters.actionType && filters.actionType !== 'all') {
    params.set('actionType', filters.actionType);
  }
  if (filters.importance && filters.importance !== 'all') {
    params.set('importance', filters.importance);
  }
  if (filters.quoteStatus && filters.quoteStatus !== 'all') {
    params.set('quoteStatus', filters.quoteStatus);
  }
  if (filters.confidenceBand === 'low') {
    params.set('maxConfidence', '0.80');
  } else if (filters.confidenceBand === 'high85') {
    params.set('minConfidence', '0.85');
  } else if (filters.confidenceBand === 'high90') {
    params.set('minConfidence', '0.90');
  }
  if (filters.q?.trim()) params.set('q', filters.q.trim());
  if (filters.sort) params.set('sort', filters.sort);

  const res = await fetch(`/api/admin/review-queue?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Error al cargar cola de curación (${res.status})`);
  }
  return (await res.json()) as PaginatedResponse<ReviewQueueItem>;
}

export async function submitReviewDecision(input: {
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
  adminToken?: string;
}): Promise<void> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (input.adminToken?.trim()) {
    headers.Authorization = `Bearer ${input.adminToken.trim()}`;
  }
  const res = await fetch(`/api/admin/review-queue/${input.id}/decision`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: input.action,
      reviewerNotes: input.reviewerNotes,
      editedPayload: input.editedPayload,
    }),
  });
  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error ?? `Error al registrar decisión (${res.status})`);
  }
}

export async function submitBulkReviewDecision(input: {
  ids: number[];
  action: 'approve' | 'reject';
  reviewerNotes?: string;
  adminToken?: string;
}): Promise<{ updatedCount: number }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (input.adminToken?.trim()) {
    headers.Authorization = `Bearer ${input.adminToken.trim()}`;
  }
  const res = await fetch('/api/admin/review-queue/bulk-decision', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      ids: input.ids,
      action: input.action,
      reviewerNotes: input.reviewerNotes,
    }),
  });
  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error ?? `Error al aplicar decisión en lote (${res.status})`);
  }
  return (await res.json()) as { updatedCount: number };
}

export async function submitApproveByFilter(input: {
  party?: string;
  policyArea?: string;
  actionType?: string;
  importance?: string;
  quoteStatus: 'verified';
  confidenceBand?: string;
  q?: string;
  reviewerNotes?: string;
  adminToken?: string;
}): Promise<{ updatedCount: number }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (input.adminToken?.trim()) {
    headers.Authorization = `Bearer ${input.adminToken.trim()}`;
  }
  const body: Record<string, unknown> = {
    quoteStatus: input.quoteStatus,
    party: input.party,
    policyArea: input.policyArea,
    actionType: input.actionType,
    importance: input.importance,
    q: input.q,
    reviewerNotes: input.reviewerNotes,
  };
  if (input.confidenceBand === 'low') body.maxConfidence = 0.8;
  else if (input.confidenceBand === 'high85') body.minConfidence = 0.85;
  else if (input.confidenceBand === 'high90') body.minConfidence = 0.9;

  const res = await fetch('/api/admin/review-queue/approve-by-filter', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error ?? `Error al aprobar por filtro (${res.status})`);
  }
  return (await res.json()) as { updatedCount: number };
}

export interface ComparePartySummary {
  id: number;
  slug: string;
  shortName: string;
  fullName: string;
  colorHex: string;
  seatsCongress29n: number;
  publishedCount: number;
  highCount?: number;
}

export interface CompareCommitmentItem {
  id: number;
  code: string;
  policyArea: string;
  actionType: string;
  summary: string;
  verbatimQuote: string;
  pageNumber: number | null;
  fulfillmentStatus: string;
  relevanceScore: number;
  importanceLevel: ImportanceLevel;
  quoteVerificationStatus: QuoteVerificationStatus;
  hasEmbedding: boolean;
  approvedMatchesCount: number;
}

export interface CompareColumn {
  party: ComparePartySummary;
  totalMatching: number;
  highCount: number;
  commitments: CompareCommitmentItem[];
}

export interface CompareResponse {
  availableParties: ComparePartySummary[];
  selectedParties: string[];
  areaBreakdown: Array<{
    policyArea: string;
    total: number;
    countsByParty: Record<string, number>;
  }>;
  columns: CompareColumn[];
}

export interface SimilarCommitmentRow {
  id: number;
  code: string;
  partySlug: string;
  partyShortName: string;
  partyColor: string;
  policyArea: string;
  actionType: string;
  summary: string;
  verbatimQuote: string;
  pageNumber: number | null;
  fulfillmentStatus: string;
  importanceLevel: ImportanceLevel;
  relevanceScore: number;
  quoteVerificationStatus: QuoteVerificationStatus;
  similarity: number;
}

export interface SimilarCommitmentsResponse {
  source: {
    id: number;
    code: string;
    partySlug: string;
    partyShortName: string;
    partyColor?: string;
    policyArea: string;
    summary: string;
  };
  embeddingModel: string | null;
  data: SimilarCommitmentRow[];
}

export interface FulfillmentStatusCounts {
  enacted: number;
  in_progress: number;
  partial: number;
  pending: number;
  contradicted: number;
  abandoned: number;
}

export interface FulfillmentPartyRow {
  party: {
    id: number;
    slug: string;
    shortName: string;
    fullName: string;
    colorHex: string;
    seatsCongress29n: number;
    roleStatus: string;
  };
  isGoverningInTerm: boolean;
  totalCommitments: number;
  highImportanceCount: number;
  quoteVerifiedCount: number;
  statusCounts: FulfillmentStatusCounts;
  activeCount: number;
  progressRatePct: number;
  approvedBoeMatches: number;
  verifiedBoeQuotes: number;
  byArea: Array<{
    policyArea: string;
    total: number;
    activeCount: number;
    approvedMatches: number;
  }>;
}

export interface FulfillmentMatchEvidence {
  id: number;
  relationType: string;
  score: string;
  rationale: string;
  boeArticle: string | null;
  boeQuote: string | null;
  boeQuoteStatus: BoeQuoteVerificationStatus;
  analysisProvider: string | null;
  analysisModel: string | null;
  commitmentId: number;
  commitmentCode: string;
  commitmentSummary: string;
  commitmentPolicyArea: string;
  commitmentFulfillmentStatus: string;
  partySlug: string;
  partyShortName: string;
  partyColor: string;
  boeId: string;
  boeTitle: string;
  boeRank: string | null;
  boePublishedAt: string;
  boeSourceUrl: string;
  boeXmlUrl: string | null;
}

export interface FulfillmentResponse {
  terms: GovernmentTermRow[];
  selectedTerm: GovernmentTermRow | null;
  totals: {
    commitmentsPublished: number;
    activeCount: number;
    progressRatePct: number;
    statusCounts: FulfillmentStatusCounts;
    approvedBoeMatches: number;
    verifiedBoeQuotes: number;
    boeActsCount: number;
    boeRelevantCount: number;
  };
  byParty: FulfillmentPartyRow[];
  recentApprovedMatches: FulfillmentMatchEvidence[];
}

export async function fetchCompare(filters: {
  parties?: string[];
  policyArea?: string;
  actionType?: string;
  importance?: string;
  q?: string;
  limitPerParty?: number;
}): Promise<CompareResponse> {
  const params = new URLSearchParams();
  if (filters.parties && filters.parties.length > 0) {
    params.set('parties', filters.parties.join(','));
  }
  if (filters.policyArea && filters.policyArea !== 'all') {
    params.set('policyArea', filters.policyArea);
  }
  if (filters.actionType && filters.actionType !== 'all') {
    params.set('actionType', filters.actionType);
  }
  if (filters.importance && filters.importance !== 'all') {
    params.set('importance', filters.importance);
  }
  if (filters.q?.trim()) params.set('q', filters.q.trim());
  if (filters.limitPerParty) params.set('limitPerParty', String(filters.limitPerParty));

  const qs = params.toString();
  const res = await fetch(`/api/compare${qs ? `?${qs}` : ''}`);
  if (!res.ok) {
    throw new Error(`Error al cargar comparador (${res.status})`);
  }
  return (await res.json()) as CompareResponse;
}

export async function fetchSimilarCommitments(
  id: number,
  options: { limit?: number; minSimilarity?: number } = {},
): Promise<SimilarCommitmentsResponse> {
  const params = new URLSearchParams();
  if (options.limit) params.set('limit', String(options.limit));
  if (options.minSimilarity !== undefined) params.set('minSimilarity', String(options.minSimilarity));
  const qs = params.toString();
  const res = await fetch(`/api/commitments/${id}/similar${qs ? `?${qs}` : ''}`);
  if (!res.ok) {
    throw new Error(`Error al buscar propuestas afines (${res.status})`);
  }
  return (await res.json()) as SimilarCommitmentsResponse;
}

export async function fetchFulfillment(term?: string): Promise<FulfillmentResponse> {
  const params = new URLSearchParams();
  if (term && term !== 'all') params.set('term', term);
  const qs = params.toString();
  const res = await fetch(`/api/fulfillment${qs ? `?${qs}` : ''}`);
  if (!res.ok) {
    throw new Error(`Error al cargar panel de cumplimiento (${res.status})`);
  }
  return (await res.json()) as FulfillmentResponse;
}

// --- Fase 1.5: Casos en seguimiento, noticias y organizaciones ---

export type CaseStatus = 'monitoring' | 'active' | 'resolved' | 'archived';
export type CaseEventEntryKind = 'official_record' | 'press_report';
export type CaseEventVerificationTier =
  | 'primary_official'
  | 'corroborated_official'
  | 'press_only'
  | 'classified_no_public_record';

export interface CaseEventAdditionalSource {
  name: string;
  sourceSlug?: string | null;
  url: string;
  publishedAt?: string | null;
  angle?: string | null;
}

export interface OfficialAnchor {
  kind: 'boe_a' | 'boe_b' | 'placsp' | 'congreso' | 'senado' | 'bdns' | 'other_official';
  externalId: string;
  url?: string | null;
  title?: string | null;
  publishedAt?: string | null;
  department?: string | null;
  amountEur?: number | null;
  procedure?: string | null;
  contractorName?: string | null;
  contractorTaxId?: string | null;
  xmlSha256?: string | null;
  verifiedAt?: string | null;
  verificationStatus: 'verified_aeboe' | 'linked_external' | 'unverified';
  note?: string | null;
}

export interface CaseOrgPreview {
  id: number;
  name: string;
  taxId: string | null;
  orgType: string;
  isStateOwned: boolean;
  isIbex35: boolean;
  bmeTicker: string | null;
  role: string;
}

export interface CaseSummaryRow {
  id: number;
  slug: string;
  title: string;
  summary: string;
  policyArea: string;
  status: CaseStatus;
  reviewStatus: string;
  nextMilestoneAt: string | null;
  nextMilestoneLabel: string | null;
  metadata: { tags?: string[]; notes?: string };
  createdAt: string;
  updatedAt: string;
  eventsCount: number;
  officialEventsCount: number;
  pressEventsCount: number;
  classifiedEventsCount: number;
  latestEventAt: string | null;
  organizations: CaseOrgPreview[];
  commitmentsCount: number;
}

export interface CaseEventRow {
  id: number;
  caseId: number | null;
  entryKind: CaseEventEntryKind;
  verificationTier: CaseEventVerificationTier;
  eventDate: string;
  title: string;
  summary: string;
  sourceId: number | null;
  sourceName: string | null;
  canonicalUrl: string;
  author: string | null;
  additionalSources: CaseEventAdditionalSource[];
  officialAnchors: OfficialAnchor[];
  legalActId: number | null;
  reviewStatus: string;
  intakeOrigin: string;
  createdAt: string;
}

export interface CaseDetailResponse {
  case: {
    id: number;
    slug: string;
    title: string;
    summary: string;
    policyArea: string;
    status: CaseStatus;
    reviewStatus: string;
    nextMilestoneAt: string | null;
    nextMilestoneLabel: string | null;
    metadata: { tags?: string[]; notes?: string };
    createdAt: string;
    updatedAt: string;
  };
  events: CaseEventRow[];
  organizations: Array<
    CaseOrgPreview & {
      linkId: number;
      slug: string;
      countryCode: string;
      rationale: string | null;
      reviewStatus: string;
    }
  >;
  parties: Array<{
    linkId: number;
    role: string;
    rationale: string | null;
    id: number;
    slug: string;
    shortName: string;
    fullName: string;
    colorHex: string;
  }>;
  commitments: Array<{
    linkId: number;
    role: string;
    rationale: string | null;
    score: string | null;
    reviewStatus: string;
    commitmentId: number;
    code: string;
    policyArea: string;
    summary: string;
    fulfillmentStatus: string;
    partySlug: string;
    partyShortName: string;
    partyColor: string;
  }>;
}

export interface CaseIntakePayload {
  caseSlug?: string;
  caseTitle?: string;
  caseSummary?: string;
  policyArea?: string;
  caseStatus?: CaseStatus;
  nextMilestoneAt?: string | null;
  nextMilestoneLabel?: string | null;
  entryKind: CaseEventEntryKind;
  verificationTier: CaseEventVerificationTier;
  eventDate: string;
  title: string;
  summary: string;
  canonicalUrl: string;
  sourceSlug?: string;
  sourceName?: string;
  author?: string | null;
  additionalSources?: CaseEventAdditionalSource[];
  boeIds?: string[];
  expedientes?: string[];
  organizations?: Array<{
    name: string;
    taxId?: string | null;
    orgType?: string;
    role?: string;
    isStateOwned?: boolean;
    isIbex35?: boolean;
    bmeTicker?: string | null;
  }>;
  partySlugs?: string[];
  autoPublish?: boolean;
}

export async function fetchCases(filters: {
  status?: string;
  policyArea?: string;
  reviewStatus?: string;
  q?: string;
} = {}): Promise<PaginatedResponse<CaseSummaryRow>> {
  const params = new URLSearchParams();
  if (filters.status && filters.status !== 'all') params.set('status', filters.status);
  if (filters.policyArea && filters.policyArea !== 'all') {
    params.set('policyArea', filters.policyArea);
  }
  if (filters.reviewStatus && filters.reviewStatus !== 'all') {
    params.set('reviewStatus', filters.reviewStatus);
  }
  if (filters.q?.trim()) params.set('q', filters.q.trim());
  const qs = params.toString();
  const res = await fetch(`/api/cases${qs ? `?${qs}` : ''}`);
  if (!res.ok) {
    throw new Error(`Error al cargar casos en seguimiento (${res.status})`);
  }
  return (await res.json()) as PaginatedResponse<CaseSummaryRow>;
}

export async function fetchCaseDetail(slug: string): Promise<CaseDetailResponse> {
  const res = await fetch(`/api/cases/${encodeURIComponent(slug)}`);
  if (!res.ok) {
    throw new Error(`Error al cargar detalle del caso (${res.status})`);
  }
  return (await res.json()) as CaseDetailResponse;
}

export async function verifyBoeAnchor(
  boeId: string,
  adminToken?: string,
): Promise<{ ok: boolean; anchor: OfficialAnchor }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (adminToken?.trim()) headers['x-admin-token'] = adminToken.trim();
  const res = await fetch('/api/admin/cases/verify-boe', {
    method: 'POST',
    headers,
    body: JSON.stringify({ boeId }),
  });
  const payload = (await res.json()) as { ok?: boolean; anchor?: OfficialAnchor; error?: string };
  if (!res.ok || !payload.anchor) {
    throw new Error(payload.error ?? `Error al verificar ${boeId} (${res.status})`);
  }
  return { ok: true, anchor: payload.anchor };
}

export async function submitCaseIntake(
  body: CaseIntakePayload,
  adminToken?: string,
): Promise<{
  ok: boolean;
  case: { id: number; slug: string; title: string };
  event: { id: number; title: string };
  queueId: number | null;
  verifiedAnchorsCount: number;
}> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (adminToken?.trim()) headers['x-admin-token'] = adminToken.trim();
  const res = await fetch('/api/admin/cases/intake', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const payload = (await res.json()) as {
    ok?: boolean;
    error?: string;
    case?: { id: number; slug: string; title: string };
    event?: { id: number; title: string };
    queueId?: number | null;
    verifiedAnchorsCount?: number;
  };
  if (!res.ok || !payload.ok || !payload.case || !payload.event) {
    throw new Error(payload.error ?? `Error al registrar entrada (${res.status})`);
  }
  return {
    ok: true,
    case: payload.case,
    event: payload.event,
    queueId: payload.queueId ?? null,
    verifiedAnchorsCount: payload.verifiedAnchorsCount ?? 0,
  };
}

// --- Fase 1.6: Comparecencias y declaraciones públicas ---

export type StatementKind =
  | 'press_conference'
  | 'interview'
  | 'official_note'
  | 'parliamentary_press'
  | 'speech';

export type StatementVerificationTier =
  | 'institutional_transcript'
  | 'party_primary_record'
  | 'press_agency_quote'
  | 'media_report';

export type StatementQuoteStatus = 'pending' | 'verified' | 'partial' | 'unverified' | 'no_quote';
export type StatementUrlStatus = 'verified' | 'redirect' | 'pending_url';
export type StatementRelationType =
  | 'reaffirms'
  | 'softens'
  | 'contradicts_rhetoric'
  | 'clarifies'
  | 'contextual';

export interface StatementSummaryRow {
  id: number;
  speaker: string;
  speakerRole: string | null;
  partySlug: string | null;
  partyShortName: string | null;
  partyColor: string | null;
  statementKind: StatementKind;
  verificationTier: StatementVerificationTier;
  eventDate: string;
  title: string;
  summary: string;
  verbatimQuote: string | null;
  quoteVerificationStatus: StatementQuoteStatus;
  policyArea: string;
  canonicalUrl: string | null;
  urlStatus: StatementUrlStatus;
  mediaUrl: string | null;
  mediaTimestampSec: number | null;
  transcriptSha256: string | null;
  sourceName: string | null;
  additionalSources: CaseEventAdditionalSource[];
  reviewStatus: string;
  intakeOrigin: string;
  contrastLinksCount: number;
  contrastLinksApprovedCount: number;
}

export interface StatementsListResponse extends PaginatedResponse<StatementSummaryRow> {
  facets: {
    byParty: Array<{ slug: string; shortName: string; colorHex: string; count: number }>;
    byTier: Array<{ tier: string; count: number }>;
  };
}

export interface StatementContrastLinkRow {
  id: number;
  relationType: StatementRelationType;
  score: string;
  rationale: string;
  reviewStatus: string;
  analysisProvider: string | null;
  analysisModel: string | null;
  commitmentId: number;
  commitmentCode: string;
  commitmentSummary: string;
  commitmentQuote: string;
  commitmentPage: number | null;
  commitmentPolicyArea: string;
  fulfillmentStatus: string;
  commitmentPartySlug: string;
  commitmentPartyShortName: string;
  commitmentPartyColor: string;
}

export interface StatementDetailResponse {
  statement: StatementSummaryRow & {
    quoteVerificationMeta: {
      similarity: number;
      checkedAt: string;
      transcriptSha256?: string | null;
      note?: string;
    } | null;
  };
  links: StatementContrastLinkRow[];
}

export interface StatementIntakePayload {
  speaker: string;
  speakerRole?: string;
  partySlug?: string;
  statementKind: StatementKind;
  eventDate: string;
  title: string;
  summary: string;
  verbatimQuote?: string;
  policyArea: string;
  canonicalUrl?: string;
  mediaUrl?: string;
  mediaTimestampSec?: number;
  sourceSlug?: string;
  autoPublish?: boolean;
}

export async function fetchStatements(
  filters: {
    party?: string;
    tier?: string;
    kind?: string;
    policyArea?: string;
    quoteStatus?: string;
    reviewStatus?: string;
    from?: string;
    to?: string;
    q?: string;
    limit?: number;
    offset?: number;
  } = {},
): Promise<StatementsListResponse> {
  const params = new URLSearchParams();
  if (filters.party && filters.party !== 'all') params.set('party', filters.party);
  if (filters.tier && filters.tier !== 'all') params.set('tier', filters.tier);
  if (filters.kind && filters.kind !== 'all') params.set('kind', filters.kind);
  if (filters.policyArea && filters.policyArea !== 'all') params.set('policyArea', filters.policyArea);
  if (filters.quoteStatus && filters.quoteStatus !== 'all') {
    params.set('quoteStatus', filters.quoteStatus);
  }
  if (filters.reviewStatus && filters.reviewStatus !== 'all') {
    params.set('reviewStatus', filters.reviewStatus);
  }
  if (filters.from?.trim()) params.set('from', filters.from.trim());
  if (filters.to?.trim()) params.set('to', filters.to.trim());
  if (filters.q?.trim()) params.set('q', filters.q.trim());
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.offset) params.set('offset', String(filters.offset));
  const qs = params.toString();
  const res = await fetch(`/api/statements${qs ? `?${qs}` : ''}`);
  if (!res.ok) {
    throw new Error(`Error al cargar comparecencias (${res.status})`);
  }
  return (await res.json()) as StatementsListResponse;
}

export async function fetchStatementDetail(id: number): Promise<StatementDetailResponse> {
  const res = await fetch(`/api/statements/${id}`);
  if (!res.ok) {
    throw new Error(`Error al cargar detalle de declaración (${res.status})`);
  }
  return (await res.json()) as StatementDetailResponse;
}

export async function submitStatementIntake(
  body: StatementIntakePayload,
  adminToken?: string,
): Promise<{ ok: boolean; statement: StatementSummaryRow; nextStep: string }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (adminToken?.trim()) headers['x-admin-token'] = adminToken.trim();
  const res = await fetch('/api/admin/statements/intake', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const payload = (await res.json()) as {
    ok?: boolean;
    error?: string;
    statement?: StatementSummaryRow;
    nextStep?: string;
  };
  if (!res.ok || !payload.ok || !payload.statement) {
    throw new Error(payload.error ?? `Error al registrar declaración (${res.status})`);
  }
  return {
    ok: true,
    statement: payload.statement,
    nextStep: payload.nextStep ?? '',
  };
}

export async function submitStatementDecision(
  id: number,
  body: {
    action: 'approve' | 'reject';
    quoteVerificationStatus?: 'verified' | 'partial' | 'unverified';
    canonicalUrl?: string;
    mediaUrl?: string;
  },
  adminToken?: string,
): Promise<{ ok: boolean; statement: StatementSummaryRow }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (adminToken?.trim()) headers['x-admin-token'] = adminToken.trim();
  const res = await fetch(`/api/admin/statements/${id}/decision`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const payload = (await res.json()) as {
    ok?: boolean;
    error?: string;
    statement?: StatementSummaryRow;
  };
  if (!res.ok || !payload.ok || !payload.statement) {
    throw new Error(payload.error ?? `Error al actualizar declaración (${res.status})`);
  }
  return { ok: true, statement: payload.statement };
}

// --- Fase 1.7: Indicadores técnicos y evolución del país ---

export type IndicatorCategory =
  | 'empleo'
  | 'macro'
  | 'fiscal'
  | 'precios_vivienda'
  | 'medios_publicos'
  | 'opinion_cis';

export type IndicatorFrequency = 'daily' | 'monthly' | 'quarterly' | 'annual';
export type IndicatorPolarity = 'higher_better' | 'lower_better' | 'neutral';

export interface IndicatorObservationPoint {
  id?: number;
  periodKey: string;
  periodStart: string;
  periodEnd: string;
  value: number;
  yoyChange: number | null;
  isProvisional: boolean;
  sourceUrl: string | null;
  notes: string | null;
  fetchedAt?: string;
}

export interface IndicatorSummaryRow {
  id: number;
  slug: string;
  name: string;
  shortName: string;
  category: IndicatorCategory;
  unit: string;
  frequency: IndicatorFrequency;
  polarity: IndicatorPolarity;
  sourceSeriesCode: string | null;
  methodologyNote: string | null;
  isIndustryMetric: boolean;
  displayOrder: number;
  sourceSlug: string | null;
  sourceName: string | null;
  sourceType: string | null;
  sourceBaseUrl: string | null;
  observationsCount: number;
  latest: IndicatorObservationPoint | null;
  previous: { periodKey: string; value: number } | null;
  baseline29n: { periodKey: string; value: number } | null;
  deltaFromBaseline: number | null;
  sparkline: Array<{ periodKey: string; periodStart: string; value: number }>;
}

export interface IndicatorsListResponse {
  data: IndicatorSummaryRow[];
  governmentTerms: GovernmentTermRow[];
}

export interface IndicatorSeriesResponse {
  indicator: Omit<
    IndicatorSummaryRow,
    'observationsCount' | 'latest' | 'previous' | 'baseline29n' | 'deltaFromBaseline' | 'sparkline'
  >;
  baseline29n: { periodKey: string; value: number } | null;
  deltaFromBaseline: number | null;
  observations: IndicatorObservationPoint[];
  governmentTerms: GovernmentTermRow[];
}

export async function fetchIndicators(category?: string): Promise<IndicatorsListResponse> {
  const qs = category && category !== 'all' ? `?category=${encodeURIComponent(category)}` : '';
  const res = await fetch(`/api/indicators${qs}`);
  if (!res.ok) {
    throw new Error(`Error al cargar indicadores (${res.status})`);
  }
  return (await res.json()) as IndicatorsListResponse;
}

export async function fetchIndicatorSeries(slug: string): Promise<IndicatorSeriesResponse> {
  const res = await fetch(`/api/indicators/${encodeURIComponent(slug)}/series`);
  if (!res.ok) {
    throw new Error(`Error al cargar serie de ${slug} (${res.status})`);
  }
  return (await res.json()) as IndicatorSeriesResponse;
}

export async function upsertIndicatorObservation(
  slug: string,
  body: {
    periodKey: string;
    value: number;
    isProvisional?: boolean;
    sourceUrl?: string;
    notes?: string;
  },
  adminToken?: string,
): Promise<{ ok: boolean }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (adminToken?.trim()) headers['x-admin-token'] = adminToken.trim();
  const res = await fetch(`/api/admin/indicators/${encodeURIComponent(slug)}/observations`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const payload = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !payload.ok) {
    throw new Error(payload.error ?? `Error al guardar observación (${res.status})`);
  }
  return { ok: true };
}

// --- Fase 2: Actividad parlamentaria (Congreso y Senado) ---

export type ParliamentChamber = 'congreso' | 'senado';

export interface VoteGroupSummaryEntry {
  groupCode: string;
  groupName?: string | null;
  partySlug?: string | null;
  yes: number;
  no: number;
  abstain: number;
  noVote: number;
  majorityVote: 'yes' | 'no' | 'abstain' | 'split' | 'absent';
}

export interface ParliamentOverviewResponse {
  totals: {
    initiatives: number;
    congresoInitiatives: number;
    senadoInitiatives: number;
    votes: number;
    passedVotes: number;
    nominalRecords: number;
    approvedLinks: number;
    pendingLinks: number;
  };
  initiativesByStatus: Array<{ chamber: string; status: string; count: number }>;
  groups: Array<{
    id: number;
    chamber: string;
    legislature: string;
    code: string;
    name: string;
    shortName: string;
    seatCount: number | null;
    memberPartySlugs: string[];
    partySlug: string | null;
    partyShortName: string | null;
    partyColorHex: string | null;
  }>;
  partyVoteStats: Array<{
    partySlug: string;
    votesParticipated: number;
    votedYes: number;
    votedNo: number;
    abstained: number;
    splitVotes: number;
    cohesionPct: number;
  }>;
}

export interface ParliamentInitiativeRow {
  id: number;
  chamber: ParliamentChamber;
  legislature: string;
  expediente: string;
  initiativeType: string;
  rawType: string | null;
  title: string;
  summary: string | null;
  policyArea: string;
  authorRaw: string | null;
  status: string;
  rawStatus: string | null;
  presentedAt: string | null;
  senateOutcome: string | null;
  amendmentsCount: number;
  relatedCongresoExpediente: string | null;
  sourceUrl: string;
  authorPartySlug: string | null;
  authorPartyShortName: string | null;
  authorPartyColorHex: string | null;
  boeId: string | null;
  boeTitle: string | null;
}

export interface ParliamentInitiativeDetailResponse {
  initiative: ParliamentInitiativeRow & {
    qualifiedAt: string | null;
    closedAt: string | null;
    amendmentsMeta: Array<{
      number?: string;
      author?: string;
      groupCode?: string;
      summary?: string;
      status?: string;
    }>;
    tramitacionSteps: Array<{ date?: string; phase?: string; description: string }>;
    rawUrl: string | null;
    rawSha256: string | null;
    boeSourceUrl: string | null;
  };
  votes: Array<{
    id: number;
    chamber: ParliamentChamber;
    voteExternalId: string;
    voteDate: string;
    title: string;
    voteKind: string;
    yesCount: number;
    noCount: number;
    abstainCount: number;
    passed: boolean;
    groupSummary: VoteGroupSummaryEntry[];
    sourceUrl: string;
  }>;
  commitmentLinks: Array<{
    id: number;
    relationType: string;
    partyPosition: string | null;
    score: string;
    rationale: string;
    reviewStatus: string;
    commitmentId: number;
    commitmentCode: string;
    commitmentSummary: string;
    partySlug: string;
    partyShortName: string;
    partyColorHex: string;
  }>;
}

export interface ParliamentVoteRow {
  id: number;
  chamber: ParliamentChamber;
  legislature: string;
  voteExternalId: string;
  sessionNumber: number | null;
  voteNumber: number | null;
  voteDate: string;
  title: string;
  subject: string | null;
  voteKind: string;
  initiativeId: number | null;
  expedienteRef: string | null;
  policyArea: string;
  presentCount: number;
  yesCount: number;
  noCount: number;
  abstainCount: number;
  noVoteCount: number;
  passed: boolean;
  groupSummary: VoteGroupSummaryEntry[];
  sourceUrl: string;
}

export interface ParliamentVoteDetailResponse {
  vote: ParliamentVoteRow & { rawSha256: string | null };
  records: Array<{
    id: number;
    legislatorName: string;
    seat: string | null;
    groupCode: string;
    voteCast: 'yes' | 'no' | 'abstain' | 'no_vote';
    rawVote: string;
    partySlug: string | null;
    partyShortName: string | null;
    partyColorHex: string | null;
  }>;
  commitmentLinks: Array<{
    id: number;
    relationType: string;
    partyPosition: string | null;
    score: string;
    rationale: string;
    reviewStatus: string;
    commitmentId: number;
    commitmentCode: string;
    commitmentSummary: string;
    partySlug: string;
    partyShortName: string;
    partyColorHex: string;
  }>;
}

export interface ParliamentTraceabilityRow {
  id: number;
  relationType: string;
  partyPosition: string | null;
  score: string;
  rationale: string;
  matchSource: string;
  reviewStatus: string;
  createdAt: string;
  commitmentId: number;
  commitmentCode: string;
  commitmentArea: string;
  commitmentSummary: string;
  partySlug: string;
  partyShortName: string;
  partyColorHex: string;
  initiativeId: number | null;
  initiativeChamber: string | null;
  initiativeExpediente: string | null;
  initiativeTitle: string | null;
  initiativeStatus: string | null;
  initiativeSourceUrl: string | null;
  voteId: number | null;
  voteChamber: string | null;
  voteDate: string | null;
  voteTitle: string | null;
  votePassed: boolean | null;
  voteSourceUrl: string | null;
}

export async function fetchParliamentOverview(params?: {
  chamber?: string;
  legislature?: string;
}): Promise<ParliamentOverviewResponse> {
  const qs = new URLSearchParams();
  if (params?.chamber && params.chamber !== 'all') qs.set('chamber', params.chamber);
  if (params?.legislature && params.legislature !== 'all') qs.set('legislature', params.legislature);
  const res = await fetch(`/api/parliament/overview${qs.toString() ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error(`Error al cargar resumen parlamentario (${res.status})`);
  return (await res.json()) as ParliamentOverviewResponse;
}

export async function fetchParliamentInitiatives(filters: {
  chamber?: string;
  legislature?: string;
  status?: string;
  type?: string;
  policyArea?: string;
  party?: string;
  q?: string;
  limit?: number;
} = {}): Promise<{ data: ParliamentInitiativeRow[]; pagination: { total: number; limit: number; offset: number } }> {
  const qs = new URLSearchParams();
  if (filters.chamber && filters.chamber !== 'all') qs.set('chamber', filters.chamber);
  if (filters.legislature && filters.legislature !== 'all') qs.set('legislature', filters.legislature);
  if (filters.status && filters.status !== 'all') qs.set('status', filters.status);
  if (filters.type && filters.type !== 'all') qs.set('type', filters.type);
  if (filters.policyArea && filters.policyArea !== 'all') qs.set('policyArea', filters.policyArea);
  if (filters.party && filters.party !== 'all') qs.set('party', filters.party);
  if (filters.q?.trim()) qs.set('q', filters.q.trim());
  if (filters.limit) qs.set('limit', String(filters.limit));
  const res = await fetch(`/api/parliament/initiatives${qs.toString() ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error(`Error al cargar iniciativas (${res.status})`);
  return (await res.json()) as {
    data: ParliamentInitiativeRow[];
    pagination: { total: number; limit: number; offset: number };
  };
}

export async function fetchParliamentInitiativeDetail(
  id: number,
): Promise<ParliamentInitiativeDetailResponse> {
  const res = await fetch(`/api/parliament/initiatives/${id}`);
  if (!res.ok) throw new Error(`Error al cargar iniciativa #${id} (${res.status})`);
  return (await res.json()) as ParliamentInitiativeDetailResponse;
}

export async function fetchParliamentVotes(filters: {
  chamber?: string;
  legislature?: string;
  voteKind?: string;
  policyArea?: string;
  q?: string;
  limit?: number;
} = {}): Promise<{ data: ParliamentVoteRow[]; pagination: { total: number; limit: number; offset: number } }> {
  const qs = new URLSearchParams();
  if (filters.chamber && filters.chamber !== 'all') qs.set('chamber', filters.chamber);
  if (filters.legislature && filters.legislature !== 'all') qs.set('legislature', filters.legislature);
  if (filters.voteKind && filters.voteKind !== 'all') qs.set('voteKind', filters.voteKind);
  if (filters.policyArea && filters.policyArea !== 'all') qs.set('policyArea', filters.policyArea);
  if (filters.q?.trim()) qs.set('q', filters.q.trim());
  if (filters.limit) qs.set('limit', String(filters.limit));
  const res = await fetch(`/api/parliament/votes${qs.toString() ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error(`Error al cargar votaciones (${res.status})`);
  return (await res.json()) as {
    data: ParliamentVoteRow[];
    pagination: { total: number; limit: number; offset: number };
  };
}

export async function fetchParliamentVoteDetail(
  id: number,
  group?: string,
): Promise<ParliamentVoteDetailResponse> {
  const qs = group && group !== 'all' ? `?group=${encodeURIComponent(group)}` : '';
  const res = await fetch(`/api/parliament/votes/${id}${qs}`);
  if (!res.ok) throw new Error(`Error al cargar votación #${id} (${res.status})`);
  return (await res.json()) as ParliamentVoteDetailResponse;
}

export async function fetchParliamentTraceability(params?: {
  party?: string;
  includePending?: boolean;
}): Promise<{ data: ParliamentTraceabilityRow[] }> {
  const qs = new URLSearchParams();
  if (params?.party && params.party !== 'all') qs.set('party', params.party);
  if (params?.includePending) qs.set('includePending', 'true');
  const res = await fetch(`/api/parliament/traceability${qs.toString() ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error(`Error al cargar trazabilidad parlamentaria (${res.status})`);
  return (await res.json()) as { data: ParliamentTraceabilityRow[] };
}

// --- Fase 3: Contratación pública (PLACSP) y Subvenciones (BDNS) ---

export interface ProcurementOverviewResponse {
  totals: {
    contracts: number;
    minorContracts: number;
    totalAwardedEur: number;
    subsidyCalls: number;
    mrrCalls: number;
    totalCallsBudgetEur: number;
    subsidyGrants: number;
    totalGrantedEur: number;
    organizations: number;
    approvedAliases: number;
    pendingAliases: number;
  };
  indicators: {
    totalContracts: number;
    totalAwardedEur: number;
    hhiConcentration: number;
    topAwardees: Array<{
      key: string;
      awardeeName: string;
      awardeeTaxId: string | null;
      contractsCount: number;
      totalAmountEur: number;
      sharePct: number;
    }>;
    modifiedContractsCount: number;
    modifiedContractsPct: number;
    avgOverrunPct: number | null;
    singleBidderCount: number;
    singleBidderPct: number | null;
    minorRecurrenceFlags: Array<{
      contractingBodyName: string;
      awardeeName: string;
      awardeeTaxId: string | null;
      minorContractsCount: number;
      totalMinorAmountEur: number;
    }>;
  };
}

export interface PublicContractRow {
  id: number;
  expediente: string;
  feedKind: 'licitacion' | 'contrato_menor';
  statusCode: string;
  title: string;
  contractType: string;
  procedureType: string;
  cpvCode: string | null;
  policyArea: string;
  contractingBodyName: string;
  contractingBodyDir3: string | null;
  awardeeName: string | null;
  awardeeTaxId: string | null;
  isUte: boolean;
  budgetAmountEur: number | null;
  awardAmountEur: number | null;
  finalAmountEur: number | null;
  overrunPct: number | null;
  offersReceived: number | null;
  modificationsCount: number;
  extensionsCount: number;
  publishedAt: string | null;
  awardedAt: string | null;
  sourceUrl: string;
}

export interface SubsidyCallRow {
  id: number;
  bdnsCode: string;
  title: string;
  grantingBodyName: string;
  grantingLevel: string | null;
  policyArea: string;
  purpose: string | null;
  region: string | null;
  isMrr: boolean;
  budgetAmountEur: number | null;
  publishedAt: string | null;
  sourceUrl: string;
}

export interface SubsidyGrantRow {
  id: number;
  bdnsCode: string;
  callTitle: string | null;
  grantingBodyName: string | null;
  beneficiaryName: string;
  beneficiaryTaxId: string | null;
  instrument: string | null;
  amountEur: number;
  equivalentAidEur: number | null;
  grantedAt: string | null;
  policyArea: string;
  sourceUrl: string;
}

export interface ProcurementEntityRow {
  id: number;
  slug: string;
  name: string;
  taxId: string | null;
  dir3Code: string | null;
  bmeTicker: string | null;
  orgType: string;
  isIbex35: boolean;
  isStateOwned: boolean;
  contractsWonCount: number;
  contractsWonEur: number;
  grantsCount: number;
  grantsEur: number;
}

export async function fetchProcurementOverview(): Promise<ProcurementOverviewResponse> {
  const res = await fetch('/api/procurement/overview');
  if (!res.ok) throw new Error(`Error al cargar resumen de contratación (${res.status})`);
  return (await res.json()) as ProcurementOverviewResponse;
}

export async function fetchProcurementContracts(filters: {
  feedKind?: string;
  contractType?: string;
  onlyModified?: boolean;
  onlySingleBidder?: boolean;
  isUte?: boolean;
  q?: string;
  limit?: number;
} = {}): Promise<{ data: PublicContractRow[]; pagination: { total: number } }> {
  const qs = new URLSearchParams();
  if (filters.feedKind && filters.feedKind !== 'all') qs.set('feedKind', filters.feedKind);
  if (filters.contractType && filters.contractType !== 'all') qs.set('contractType', filters.contractType);
  if (filters.onlyModified) qs.set('onlyModified', 'true');
  if (filters.onlySingleBidder) qs.set('onlySingleBidder', 'true');
  if (filters.isUte) qs.set('isUte', 'true');
  if (filters.q?.trim()) qs.set('q', filters.q.trim());
  if (filters.limit) qs.set('limit', String(filters.limit));
  const res = await fetch(`/api/procurement/contracts${qs.toString() ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error(`Error al cargar contratos PLACSP (${res.status})`);
  return (await res.json()) as { data: PublicContractRow[]; pagination: { total: number } };
}

export async function fetchSubsidyCalls(filters: {
  grantingLevel?: string;
  isMrr?: boolean;
  q?: string;
  limit?: number;
} = {}): Promise<{ data: SubsidyCallRow[]; pagination: { total: number } }> {
  const qs = new URLSearchParams();
  if (filters.grantingLevel && filters.grantingLevel !== 'all') {
    qs.set('grantingLevel', filters.grantingLevel);
  }
  if (filters.isMrr) qs.set('isMrr', 'true');
  if (filters.q?.trim()) qs.set('q', filters.q.trim());
  if (filters.limit) qs.set('limit', String(filters.limit));
  const res = await fetch(`/api/procurement/subsidies/calls${qs.toString() ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error(`Error al cargar convocatorias BDNS (${res.status})`);
  return (await res.json()) as { data: SubsidyCallRow[]; pagination: { total: number } };
}

export async function fetchSubsidyGrants(filters: {
  q?: string;
  limit?: number;
} = {}): Promise<{ data: SubsidyGrantRow[]; pagination: { total: number } }> {
  const qs = new URLSearchParams();
  if (filters.q?.trim()) qs.set('q', filters.q.trim());
  if (filters.limit) qs.set('limit', String(filters.limit));
  const res = await fetch(`/api/procurement/subsidies/grants${qs.toString() ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error(`Error al cargar concesiones BDNS (${res.status})`);
  return (await res.json()) as { data: SubsidyGrantRow[]; pagination: { total: number } };
}

export async function fetchProcurementEntities(q?: string): Promise<{ data: ProcurementEntityRow[] }> {
  const qs = q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
  const res = await fetch(`/api/procurement/entities${qs}`);
  if (!res.ok) throw new Error(`Error al cargar entidades (${res.status})`);
  return (await res.json()) as { data: ProcurementEntityRow[] };
}

// --- Fase 4: Cuentas públicas, empresas estratégicas (SEPI/IBEX/CNMV), TCU/AIReF y OCI ---

export interface GovernanceOverviewResponse {
  totals: {
    shareholdings: number;
    ibexWithStateCount: number;
    majorityControlCount: number;
    cnmvFilings: number;
    auditReports: number;
    irregularityAudits: number;
    conflictResolutions: number;
    revolvingDoorCount: number;
  };
  byHolder: Array<{
    holderSlug: string;
    holderName: string;
    companiesCount: number;
    majorityCount: number;
    ibexCount: number;
    avgOwnershipPct: number;
  }>;
}

export interface StateShareholdingRow {
  id: number;
  holderName: string;
  holderSlug: string;
  ownershipPct: number;
  sector: string;
  isMajorityControl: boolean;
  isStrategic: boolean;
  asOfDate: string;
  sourceUrl: string;
  notes: string | null;
  orgId: number;
  orgName: string;
  taxId: string | null;
  bmeTicker: string | null;
  isIbex35: boolean;
  isStateOwned: boolean;
}

export interface AuditReportRow {
  id: number;
  organism: string;
  reportNumber: string | null;
  scope: string;
  title: string;
  auditedEntityName: string | null;
  fiscalYear: number | null;
  publishedAt: string;
  summary: string | null;
  keyFindings: string[];
  irregularitiesFlagged: boolean;
  sourceUrl: string;
}

export interface ConflictResolutionRow {
  id: number;
  officialName: string;
  previousRole: string;
  previousDepartment: string | null;
  targetEntityName: string;
  targetActivity: string | null;
  decisionType: string;
  resolutionDate: string;
  coolingOffDays: number | null;
  isRevolvingDoor: boolean;
  conditionsNote: string | null;
  sourceUrl: string;
}

export interface CnmvFilingRow {
  id: number;
  issuerName: string;
  bmeTicker: string | null;
  filingKind: string;
  title: string;
  summary: string | null;
  publishedAt: string;
  sourceUrl: string;
}

export async function fetchGovernanceOverview(): Promise<GovernanceOverviewResponse> {
  const res = await fetch('/api/governance/overview');
  if (!res.ok) throw new Error(`Error al cargar resumen de control y empresas (${res.status})`);
  return (await res.json()) as GovernanceOverviewResponse;
}

export async function fetchStateShareholdings(params?: {
  holder?: string;
  onlyIbex?: boolean;
  q?: string;
}): Promise<{ data: StateShareholdingRow[] }> {
  const qs = new URLSearchParams();
  if (params?.holder && params.holder !== 'all') qs.set('holder', params.holder);
  if (params?.onlyIbex) qs.set('onlyIbex', 'true');
  if (params?.q?.trim()) qs.set('q', params.q.trim());
  const res = await fetch(`/api/governance/shareholdings${qs.toString() ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error(`Error al cargar participaciones estatales (${res.status})`);
  return (await res.json()) as { data: StateShareholdingRow[] };
}

export async function fetchAuditReports(params?: {
  organism?: string;
  scope?: string;
  onlyIrregularities?: boolean;
  q?: string;
}): Promise<{ data: AuditReportRow[] }> {
  const qs = new URLSearchParams();
  if (params?.organism && params.organism !== 'all') qs.set('organism', params.organism);
  if (params?.scope && params.scope !== 'all') qs.set('scope', params.scope);
  if (params?.onlyIrregularities) qs.set('onlyIrregularities', 'true');
  if (params?.q?.trim()) qs.set('q', params.q.trim());
  const res = await fetch(`/api/governance/audits${qs.toString() ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error(`Error al cargar informes de fiscalización (${res.status})`);
  return (await res.json()) as { data: AuditReportRow[] };
}

export async function fetchConflictResolutions(params?: {
  onlyRevolvingDoor?: boolean;
  q?: string;
}): Promise<{ data: ConflictResolutionRow[] }> {
  const qs = new URLSearchParams();
  if (params?.onlyRevolvingDoor) qs.set('onlyRevolvingDoor', 'true');
  if (params?.q?.trim()) qs.set('q', params.q.trim());
  const res = await fetch(`/api/governance/conflicts${qs.toString() ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error(`Error al cargar resoluciones OCI (${res.status})`);
  return (await res.json()) as { data: ConflictResolutionRow[] };
}

export async function fetchCnmvFilings(params?: {
  q?: string;
}): Promise<{ data: CnmvFilingRow[] }> {
  const qs = new URLSearchParams();
  if (params?.q?.trim()) qs.set('q', params.q.trim());
  const res = await fetch(`/api/governance/cnmv${qs.toString() ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error(`Error al cargar hechos relevantes CNMV (${res.status})`);
  return (await res.json()) as { data: CnmvFilingRow[] };
}

// --- Fase 5: Eje Estado ↔ CCAA (Tribunal Constitucional) y barómetros CIS ---

export interface TerritorialOverviewResponse {
  totals: {
    cases: number;
    suspendedCases: number;
    ccaaCount: number;
    cisIndicators: number;
  };
  byCcaa: Array<{
    ccaa: string;
    total: number;
    suspended: number;
    recursos: number;
    conflictos: number;
  }>;
  cisIndicators: Array<{
    id: number;
    slug: string;
    name: string;
    shortName: string;
    unit: string;
    frequency: string;
    methodologyNote: string | null;
  }>;
}

export interface ConstitutionalCaseRow {
  id: number;
  caseNumber: string | null;
  caseKind: string;
  title: string;
  appellant: string;
  respondent: string | null;
  autonomousCommunity: string | null;
  challengedNorm: string | null;
  policyArea: string;
  status: string;
  suspensionApplied: boolean;
  filedAt: string;
  resolvedAt: string | null;
  decisionSummary: string | null;
  sourceUrl: string;
}

export async function fetchTerritorialOverview(): Promise<TerritorialOverviewResponse> {
  const res = await fetch('/api/territorial/overview');
  if (!res.ok) throw new Error(`Error al cargar resumen territorial (${res.status})`);
  return (await res.json()) as TerritorialOverviewResponse;
}

export async function fetchConstitutionalCases(params?: {
  ccaa?: string;
  caseKind?: string;
  onlySuspended?: boolean;
  q?: string;
}): Promise<{ data: ConstitutionalCaseRow[] }> {
  const qs = new URLSearchParams();
  if (params?.ccaa && params.ccaa !== 'all') qs.set('ccaa', params.ccaa);
  if (params?.caseKind && params.caseKind !== 'all') qs.set('caseKind', params.caseKind);
  if (params?.onlySuspended) qs.set('onlySuspended', 'true');
  if (params?.q?.trim()) qs.set('q', params.q.trim());
  const res = await fetch(`/api/territorial/cases${qs.toString() ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error(`Error al cargar recursos del TC (${res.status})`);
  return (await res.json()) as { data: ConstitutionalCaseRow[] };
}
