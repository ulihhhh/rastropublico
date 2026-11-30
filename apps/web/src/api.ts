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

export interface OverviewResponse {
  stats: {
    partiesCount: number;
    manifestosTotal: number;
    manifestosArchived: number;
    commitmentsCount: number;
    sourcesCount: number;
    pendingReviewsCount: number;
  };
  parties: PartyRow[];
  manifestos: ManifestoRow[];
  sources: SourceRow[];
  recentRuns: IngestionRunRow[];
  pendingReviews: Array<{
    id: number;
    taskType: string;
    targetTable: string;
    provider: string;
    model: string;
    status: string;
    createdAt: string;
  }>;
}

export async function fetchOverview(): Promise<OverviewResponse> {
  const res = await fetch('/api/overview');
  if (!res.ok) {
    throw new Error(`Error al cargar datos (${res.status})`);
  }
  return (await res.json()) as OverviewResponse;
}
