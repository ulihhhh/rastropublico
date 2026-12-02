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
    relationType?: 'enacts' | 'advances' | 'partial' | 'contradicts' | 'related';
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
