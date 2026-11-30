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
  createdAt: string;
  updatedAt: string;
}

export interface OverviewResponse {
  stats: {
    partiesCount: number;
    manifestosTotal: number;
    manifestosArchived: number;
    commitmentsCount: number;
    commitmentsPublishedCount: number;
    sourcesCount: number;
    pendingReviewsCount: number;
    adminAuthRequired: boolean;
  };
  parties: PartyRow[];
  manifestos: ManifestoRow[];
  sources: SourceRow[];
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
  reviewStatus?: string;
  q?: string;
}): Promise<CommitmentRow[]> {
  const params = new URLSearchParams();
  if (filters.party && filters.party !== 'all') params.set('party', filters.party);
  if (filters.policyArea && filters.policyArea !== 'all') {
    params.set('policyArea', filters.policyArea);
  }
  if (filters.reviewStatus && filters.reviewStatus !== 'all') {
    params.set('reviewStatus', filters.reviewStatus);
  }
  if (filters.q?.trim()) params.set('q', filters.q.trim());

  const qs = params.toString();
  const res = await fetch(`/api/commitments${qs ? `?${qs}` : ''}`);
  if (!res.ok) {
    throw new Error(`Error al cargar compromisos (${res.status})`);
  }
  const json = (await res.json()) as { data: CommitmentRow[] };
  return json.data;
}

export async function fetchReviewQueue(status: string): Promise<ReviewQueueItem[]> {
  const params = new URLSearchParams({ status, limit: '100' });
  const res = await fetch(`/api/admin/review-queue?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Error al cargar cola de curación (${res.status})`);
  }
  const json = (await res.json()) as { data: ReviewQueueItem[] };
  return json.data;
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
