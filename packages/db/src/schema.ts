import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  vector,
} from 'drizzle-orm/pg-core';

// 1. Fuentes verificadas (trazabilidad obligatoria en toda la base)
export const sources = pgTable(
  'sources',
  {
    id: serial('id').primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    sourceType: text('source_type').notNull(), // official_primary | institutional_audit | party_official | press_agency | media
    baseUrl: text('base_url').notNull(),
    description: text('description'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('sources_slug_idx').on(t.slug)],
);

// 2. Partidos y coaliciones (línea base electoral 29-N 2026)
export const parties = pgTable(
  'parties',
  {
    id: serial('id').primaryKey(),
    slug: text('slug').notNull(),
    shortName: text('short_name').notNull(),
    fullName: text('full_name').notNull(),
    colorHex: text('color_hex').notNull(),
    scope: text('scope').notNull(), // statewide | regional
    territory: text('territory').notNull().default('España'),
    seatsCongress29n: integer('seats_congress_29n').notNull().default(0),
    votes29n: integer('votes_29n'),
    voteSharePct29n: numeric('vote_share_pct_29n', { precision: 5, scale: 2 }),
    roleStatus: text('role_status').notNull().default('pending_investiture'), // pending_investiture | government | opposition | extraparliamentary
    websiteUrl: text('website_url'),
    electionDataStatus: text('election_data_status').notNull().default('provisional'),
    electionDataNotes: text('election_data_notes'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('parties_slug_idx').on(t.slug)],
);

// 2b. Mandatos y ventanas temporales de Gobierno (control de autoría BOE ↔ Programas)
export const governmentTerms = pgTable(
  'government_terms',
  {
    id: serial('id').primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    legislature: text('legislature').notNull(), // XV | XVI ...
    status: text('status').notNull().default('active'), // outgoing | active | historical | pending_investiture
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    governingPartySlugs: jsonb('governing_party_slugs').$type<string[]>().notNull(),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('government_terms_slug_idx').on(t.slug),
    index('government_terms_dates_idx').on(t.startsAt, t.endsAt),
  ],
);

// 3. Documentos programáticos archivados (PDFs originales + pactos)
export const manifestoDocuments = pgTable(
  'manifesto_documents',
  {
    id: serial('id').primaryKey(),
    partyId: integer('party_id')
      .notNull()
      .references(() => parties.id, { onDelete: 'cascade' }),
    electionSlug: text('election_slug').notNull().default('2026-11-29-generales'),
    documentKind: text('document_kind').notNull().default('electoral_manifesto'), // electoral_manifesto | investiture_agreement | coalition_agreement
    title: text('title').notNull(),
    officialUrl: text('official_url'),
    fallbackPageUrl: text('fallback_page_url'),
    localRelPath: text('local_rel_path'),
    sha256: text('sha256'),
    fileSizeBytes: integer('file_size_bytes'),
    pageCount: integer('page_count'),
    status: text('status').notNull().default('pending_download'), // pending_download | archived | extracted | needs_manual_pdf
    downloadedAt: timestamp('downloaded_at', { withTimezone: true }),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('manifesto_party_election_kind_idx').on(
      t.partyId,
      t.electionSlug,
      t.documentKind,
    ),
  ],
);

// 4. Compromisos atómicos extraídos de programas (con embedding pgvector)
export const manifestoCommitments = pgTable(
  'manifesto_commitments',
  {
    id: serial('id').primaryKey(),
    manifestoId: integer('manifesto_id')
      .notNull()
      .references(() => manifestoDocuments.id, { onDelete: 'cascade' }),
    partyId: integer('party_id')
      .notNull()
      .references(() => parties.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    policyArea: text('policy_area').notNull(),
    actionType: text('action_type').notNull().default('other'), // new_law | reform | repeal | tax_change | budget | institutional | territorial | other
    summary: text('summary').notNull(),
    verbatimQuote: text('verbatim_quote').notNull(),
    pageNumber: integer('page_number'),
    fulfillmentStatus: text('fulfillment_status').notNull().default('pending'), // pending | in_progress | enacted | partial | contradicted | abandoned
    reviewStatus: text('review_status').notNull().default('draft_ai'), // draft_ai | approved | published | rejected
    relevanceScore: integer('relevance_score').notNull().default(50),
    importanceLevel: text('importance_level').notNull().default('medium'), // high | medium | low
    relevanceMeta: jsonb('relevance_meta')
      .$type<{ reasons: string[]; source: 'heuristic' | 'ai' | 'manual' }>()
      .default({ reasons: [], source: 'heuristic' })
      .notNull(),
    quoteVerificationStatus: text('quote_verification_status').notNull().default('pending'), // pending | verified | page_mismatch | partial | unverified
    quoteVerificationMeta: jsonb('quote_verification_meta')
      .$type<{ matchedPage: number | null; similarity: number; checkedAt: string; note?: string } | null>()
      .default(null),
    embedding: vector('embedding', { dimensions: 768 }),
    embeddingModel: text('embedding_model'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('commitments_party_idx').on(t.partyId),
    index('commitments_area_idx').on(t.policyArea),
    index('commitments_review_idx').on(t.reviewStatus),
    index('commitments_relevance_idx').on(t.relevanceScore, t.importanceLevel),
    index('commitments_quote_verify_idx').on(t.quoteVerificationStatus),
  ],
);

// 5. Entidades unificadas (empresas, organismos públicos, partidos, fundaciones, UTEs)
export const organizations = pgTable(
  'organizations',
  {
    id: serial('id').primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    taxId: text('tax_id'), // NIF / CIF
    lei: text('lei'),
    dir3Code: text('dir3_code'),
    bmeTicker: text('bme_ticker'),
    orgType: text('org_type').notNull(), // company | public_body | public_company | party | foundation | union | employer_org | ngo | ute
    countryCode: text('country_code').notNull().default('ES'),
    isIbex35: boolean('is_ibex35').notNull().default(false),
    isStateOwned: boolean('is_state_owned').notNull().default(false),
    parentOrgId: integer('parent_org_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('organizations_slug_idx').on(t.slug),
    index('organizations_tax_id_idx').on(t.taxId),
    index('organizations_bme_ticker_idx').on(t.bmeTicker),
  ],
);

// 6. Normas y disposiciones del BOE (Fase 1)
export const legalActs = pgTable(
  'legal_acts',
  {
    id: serial('id').primaryKey(),
    boeId: text('boe_id').notNull(),
    title: text('title').notNull(),
    department: text('department'),
    rank: text('rank'),
    sectionCode: text('section_code'),
    sectionName: text('section_name'),
    epigraph: text('epigraph'),
    policyArea: text('policy_area'),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
    sourceUrl: text('source_url').notNull(),
    pdfUrl: text('pdf_url'),
    xmlUrl: text('xml_url'),
    xmlSha256: text('xml_sha256'),
    xmlFetchedAt: timestamp('xml_fetched_at', { withTimezone: true }),
    isRelevant: boolean('is_relevant').notNull().default(true),
    summary: text('summary'),
    embedding: vector('embedding', { dimensions: 768 }),
    embeddingModel: text('embedding_model'),
    reviewStatus: text('review_status').notNull().default('raw'), // raw | draft_ai | published
    rawMetadata: jsonb('raw_metadata').$type<Record<string, unknown>>().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('legal_acts_boe_id_idx').on(t.boeId),
    index('legal_acts_published_idx').on(t.publishedAt),
    index('legal_acts_section_idx').on(t.sectionCode),
    index('legal_acts_area_idx').on(t.policyArea),
  ],
);

// 6b. Cruces entre normas del BOE y compromisos electorales (Fase 1, human-in-the-loop)
export const commitmentLegalMatches = pgTable(
  'commitment_legal_matches',
  {
    id: serial('id').primaryKey(),
    commitmentId: integer('commitment_id')
      .notNull()
      .references(() => manifestoCommitments.id, { onDelete: 'cascade' }),
    legalActId: integer('legal_act_id')
      .notNull()
      .references(() => legalActs.id, { onDelete: 'cascade' }),
    relationType: text('relation_type').notNull().default('related'), // enacts | advances | partial | contradicts | related
    score: numeric('score', { precision: 4, scale: 3 }).notNull(),
    rationale: text('rationale').notNull(),
    boeArticle: text('boe_article'),
    boeQuote: text('boe_quote'),
    boeQuoteStatus: text('boe_quote_status').notNull().default('pending'), // pending | verified | partial | unverified
    boeQuoteMeta: jsonb('boe_quote_meta')
      .$type<{
        matchedSection: string | null;
        similarity: number;
        checkedAt: string;
        xmlSha256: string | null;
        note?: string;
      } | null>()
      .default(null),
    analysisProvider: text('analysis_provider'),
    analysisModel: text('analysis_model'),
    matchSource: text('match_source').notNull().default('lexical'), // lexical | pgvector | ai | manual
    reviewStatus: text('review_status').notNull().default('pending'), // pending | approved | rejected
    reviewerNotes: text('reviewer_notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('commitment_legal_match_unique_idx').on(t.commitmentId, t.legalActId),
    index('commitment_legal_match_commitment_idx').on(t.commitmentId),
    index('commitment_legal_match_act_idx').on(t.legalActId),
    index('commitment_legal_match_status_idx').on(t.reviewStatus),
  ],
);

// 7. Cola de curación asistida por IA (Human-in-the-loop)
export const aiReviewQueue = pgTable(
  'ai_review_queue',
  {
    id: serial('id').primaryKey(),
    taskType: text('task_type').notNull(), // manifesto_extraction | commitment_match | boe_classification | entity_resolution | news_linking | statement_contrast
    targetTable: text('target_table').notNull(),
    targetId: integer('target_id'),
    proposedPayload: jsonb('proposed_payload').$type<Record<string, unknown>>().notNull(),
    evidenceCitations: jsonb('evidence_citations').$type<Array<Record<string, unknown>>>().default([]),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    confidence: numeric('confidence', { precision: 4, scale: 3 }),
    status: text('status').notNull().default('pending'), // pending | approved | rejected | edited
    reviewerNotes: text('reviewer_notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  },
  (t) => [
    index('ai_review_status_idx').on(t.status),
    index('ai_review_task_idx').on(t.taskType),
  ],
);

// 8. Registro de ejecuciones de extractores (auditoría de pipelines)
export const ingestionRuns = pgTable(
  'ingestion_runs',
  {
    id: serial('id').primaryKey(),
    jobName: text('job_name').notNull(),
    sourceSlug: text('source_slug'),
    status: text('status').notNull().default('running'), // running | succeeded | partial | failed
    itemsProcessed: integer('items_processed').notNull().default(0),
    itemsCreated: integer('items_created').notNull().default(0),
    itemsUpdated: integer('items_updated').notNull().default(0),
    errorMessage: text('error_message'),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('ingestion_runs_job_idx').on(t.jobName, t.startedAt)],
);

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

// 9. Casos / Dossiers en seguimiento (Fase 1.5 — cronología mixta oficial + prensa)
export const trackedCases = pgTable(
  'tracked_cases',
  {
    id: serial('id').primaryKey(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    policyArea: text('policy_area').notNull().default('otros'),
    status: text('status').notNull().default('monitoring'), // monitoring | active | resolved | archived
    reviewStatus: text('review_status').notNull().default('draft_ai'), // draft_ai | published | rejected
    nextMilestoneAt: timestamp('next_milestone_at', { withTimezone: true }),
    nextMilestoneLabel: text('next_milestone_label'),
    embedding: vector('embedding', { dimensions: 768 }),
    embeddingModel: text('embedding_model'),
    metadata: jsonb('metadata')
      .$type<{ tags?: string[]; notes?: string }>()
      .default({})
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('tracked_cases_slug_idx').on(t.slug),
    index('tracked_cases_area_idx').on(t.policyArea),
    index('tracked_cases_status_idx').on(t.status, t.reviewStatus),
  ],
);

// 10. Hitos y noticias vinculados a casos (separación estricta primario vs prensa)
export const caseEvents = pgTable(
  'case_events',
  {
    id: serial('id').primaryKey(),
    caseId: integer('case_id').references(() => trackedCases.id, { onDelete: 'cascade' }),
    entryKind: text('entry_kind').notNull(), // official_record | press_report
    verificationTier: text('verification_tier').notNull(), // primary_official | corroborated_official | press_only | classified_no_public_record
    eventDate: timestamp('event_date', { withTimezone: true }).notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    sourceId: integer('source_id').references(() => sources.id, { onDelete: 'set null' }),
    sourceName: text('source_name'),
    canonicalUrl: text('canonical_url').notNull(),
    author: text('author'),
    additionalSources: jsonb('additional_sources')
      .$type<CaseEventAdditionalSource[]>()
      .default([])
      .notNull(),
    officialAnchors: jsonb('official_anchors').$type<OfficialAnchor[]>().default([]).notNull(),
    legalActId: integer('legal_act_id').references(() => legalActs.id, { onDelete: 'set null' }),
    reviewStatus: text('review_status').notNull().default('draft_ai'), // draft_ai | published | rejected
    intakeOrigin: text('intake_origin').notNull().default('manual'), // manual | cli | rss_radar
    embedding: vector('embedding', { dimensions: 768 }),
    embeddingModel: text('embedding_model'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('case_events_case_date_idx').on(t.caseId, t.eventDate),
    index('case_events_kind_tier_idx').on(t.entryKind, t.verificationTier),
    index('case_events_review_idx').on(t.reviewStatus),
    index('case_events_url_idx').on(t.canonicalUrl),
  ],
);

// 11. Vínculos relacionales de casos/hitos con entidades, partidos, compromisos y normas BOE
export const caseLinks = pgTable(
  'case_links',
  {
    id: serial('id').primaryKey(),
    caseId: integer('case_id')
      .notNull()
      .references(() => trackedCases.id, { onDelete: 'cascade' }),
    eventId: integer('event_id').references(() => caseEvents.id, { onDelete: 'set null' }),
    targetType: text('target_type').notNull(), // organization | party | commitment | legal_act
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    partyId: integer('party_id').references(() => parties.id, { onDelete: 'cascade' }),
    commitmentId: integer('commitment_id').references(() => manifestoCommitments.id, {
      onDelete: 'cascade',
    }),
    legalActId: integer('legal_act_id').references(() => legalActs.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('related'),
    rationale: text('rationale'),
    score: numeric('score', { precision: 4, scale: 3 }),
    reviewStatus: text('review_status').notNull().default('published'), // draft_ai | published | rejected
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('case_links_case_idx').on(t.caseId),
    index('case_links_target_idx').on(t.targetType, t.reviewStatus),
    index('case_links_org_idx').on(t.organizationId),
    index('case_links_commitment_idx').on(t.commitmentId),
  ],
);

// --- Fase 1.6: Comparecencias, declaraciones públicas y radar de prensa ---

export type StatementKind =
  | 'press_conference'
  | 'interview'
  | 'official_note'
  | 'parliamentary_press'
  | 'speech';

export type StatementVerificationTier =
  | 'institutional_transcript' // transcripción/acta oficial de una institución (La Moncloa, Congreso...)
  | 'party_primary_record' // vídeo o nota en el canal/sala de prensa oficial del propio partido
  | 'press_agency_quote' // corte atribuido por una agencia (EFE, Europa Press, Servimedia)
  | 'media_report'; // relato de un medio; sin fuente primaria aún localizada

export type StatementQuoteStatus = 'pending' | 'verified' | 'partial' | 'unverified' | 'no_quote';
export type StatementUrlStatus = 'verified' | 'redirect' | 'pending_url';
export type StatementRelationType =
  | 'reaffirms'
  | 'softens'
  | 'contradicts_rhetoric'
  | 'clarifies'
  | 'contextual';

export interface StatementQuoteVerificationMeta {
  similarity: number;
  checkedAt: string;
  transcriptSha256?: string | null;
  note?: string;
}

// 12. Declaraciones públicas (ruedas de prensa, entrevistas, notas oficiales)
// Nunca modifican manifesto_commitments.fulfillment_status: solo aportan contraste discursivo.
export const publicStatements = pgTable(
  'public_statements',
  {
    id: serial('id').primaryKey(),
    speaker: text('speaker').notNull(),
    speakerRole: text('speaker_role'),
    partyId: integer('party_id').references(() => parties.id, { onDelete: 'set null' }),
    statementKind: text('statement_kind').notNull().default('press_conference'),
    verificationTier: text('verification_tier').notNull().default('media_report'),
    eventDate: timestamp('event_date', { withTimezone: true }).notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    verbatimQuote: text('verbatim_quote'),
    quoteVerificationStatus: text('quote_verification_status').notNull().default('pending'),
    quoteVerificationMeta: jsonb('quote_verification_meta')
      .$type<StatementQuoteVerificationMeta | null>()
      .default(null),
    policyArea: text('policy_area').notNull().default('otros'),
    canonicalUrl: text('canonical_url'),
    urlStatus: text('url_status').notNull().default('verified'),
    mediaUrl: text('media_url'),
    mediaTimestampSec: integer('media_timestamp_sec'),
    transcriptSha256: text('transcript_sha256'),
    sourceId: integer('source_id').references(() => sources.id, { onDelete: 'set null' }),
    sourceName: text('source_name'),
    additionalSources: jsonb('additional_sources')
      .$type<CaseEventAdditionalSource[]>()
      .default([])
      .notNull(),
    reviewStatus: text('review_status').notNull().default('draft_ai'), // draft_ai | published | rejected
    intakeOrigin: text('intake_origin').notNull().default('manual'), // manual | cli | rss_radar | search_sweep
    embedding: vector('embedding', { dimensions: 768 }),
    embeddingModel: text('embedding_model'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('public_statements_date_idx').on(t.eventDate),
    index('public_statements_party_idx').on(t.partyId),
    index('public_statements_tier_idx').on(t.verificationTier),
    index('public_statements_review_idx').on(t.reviewStatus),
    index('public_statements_url_idx').on(t.canonicalUrl),
  ],
);

// 13. Contraste discursivo declaración ↔ compromiso del 29-N (human-in-the-loop)
export const statementCommitmentLinks = pgTable(
  'statement_commitment_links',
  {
    id: serial('id').primaryKey(),
    statementId: integer('statement_id')
      .notNull()
      .references(() => publicStatements.id, { onDelete: 'cascade' }),
    commitmentId: integer('commitment_id')
      .notNull()
      .references(() => manifestoCommitments.id, { onDelete: 'cascade' }),
    relationType: text('relation_type').notNull().default('contextual'),
    score: numeric('score', { precision: 4, scale: 3 }).notNull(),
    rationale: text('rationale').notNull(),
    analysisProvider: text('analysis_provider'),
    analysisModel: text('analysis_model'),
    reviewStatus: text('review_status').notNull().default('draft_ai'), // draft_ai | approved | rejected
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('statement_commitment_unique_idx').on(t.statementId, t.commitmentId),
    index('statement_commitment_statement_idx').on(t.statementId),
    index('statement_commitment_commitment_idx').on(t.commitmentId),
    index('statement_commitment_review_idx').on(t.reviewStatus),
  ],
);

// --- Fase 1.7: Indicadores técnicos y evolución del país (línea base 29-N) ---

export type IndicatorCategory =
  | 'empleo'
  | 'macro'
  | 'fiscal'
  | 'precios_vivienda'
  | 'medios_publicos'
  | 'opinion_cis';

export type IndicatorFrequency = 'daily' | 'monthly' | 'quarterly' | 'annual';
export type IndicatorPolarity = 'higher_better' | 'lower_better' | 'neutral';

// 14. Definiciones de indicadores oficiales / técnicos del país (reutilizable en Fases 4 y 5)
export const indicatorDefinitions = pgTable(
  'indicator_definitions',
  {
    id: serial('id').primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    shortName: text('short_name').notNull(),
    category: text('category').notNull(), // empleo | macro | fiscal | precios_vivienda | medios_publicos
    unit: text('unit').notNull(),
    frequency: text('frequency').notNull(), // daily | monthly | quarterly | annual
    polarity: text('polarity').notNull().default('neutral'), // higher_better | lower_better | neutral
    sourceId: integer('source_id').references(() => sources.id, { onDelete: 'set null' }),
    sourceSeriesCode: text('source_series_code'),
    methodologyNote: text('methodology_note'),
    isIndustryMetric: boolean('is_industry_metric').notNull().default(false),
    displayOrder: integer('display_order').notNull().default(100),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('indicator_definitions_slug_idx').on(t.slug),
    index('indicator_definitions_category_idx').on(t.category),
  ],
);

// 15. Observaciones de series temporales de indicadores
export const indicatorObservations = pgTable(
  'indicator_observations',
  {
    id: serial('id').primaryKey(),
    indicatorId: integer('indicator_id')
      .notNull()
      .references(() => indicatorDefinitions.id, { onDelete: 'cascade' }),
    periodKey: text('period_key').notNull(), // Ej. 2026-11, 2026-Q3, 2025
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
    value: numeric('value', { precision: 14, scale: 4 }).notNull(),
    yoyChange: numeric('yoy_change', { precision: 14, scale: 4 }),
    isProvisional: boolean('is_provisional').notNull().default(false),
    sourceUrl: text('source_url'),
    notes: text('notes'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('indicator_observations_unique_idx').on(t.indicatorId, t.periodKey),
    index('indicator_observations_period_idx').on(t.indicatorId, t.periodStart),
  ],
);

// --- Fase 2: Actividad parlamentaria (Congreso de los Diputados y Senado) ---

export type ParliamentChamber = 'congreso' | 'senado';

export type InitiativeType =
  | 'proyecto_ley'
  | 'proposicion_ley'
  | 'real_decreto_ley'
  | 'proposicion_no_de_ley'
  | 'mocion'
  | 'reforma_estatuto'
  | 'reforma_constitucional'
  | 'other';

export type InitiativeStatus =
  | 'en_tramitacion'
  | 'aprobada'
  | 'rechazada'
  | 'vetada_senado'
  | 'retirada'
  | 'caducada'
  | 'otra';

export type SenateOutcome = 'none' | 'approved_without_amendments' | 'amended' | 'vetoed';

export type ParliamentVoteKind =
  | 'final_passage'
  | 'convalidacion_rdl'
  | 'toma_en_consideracion'
  | 'enmienda_totalidad'
  | 'enmienda_parcial'
  | 'veto_senado'
  | 'pnl_mocion'
  | 'investidura'
  | 'other';

export type VoteCastValue = 'yes' | 'no' | 'abstain' | 'no_vote';

export type ParliamentLinkRelationType =
  | 'proposes'
  | 'votes_in_favor'
  | 'votes_against'
  | 'abstains'
  | 'amends'
  | 'vetoes'
  | 'related';

export interface InitiativeAmendmentMeta {
  number?: string;
  author?: string;
  groupCode?: string;
  summary?: string;
  status?: string;
}

export interface InitiativeTramitacionStep {
  date?: string;
  phase?: string;
  description: string;
}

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

// 16. Grupos parlamentarios (Congreso y Senado, por legislatura)
export const parliamentaryGroups = pgTable(
  'parliamentary_groups',
  {
    id: serial('id').primaryKey(),
    chamber: text('chamber').notNull(), // congreso | senado
    legislature: text('legislature').notNull(), // XV | XVI
    code: text('code').notNull(), // GP, GS, GVOX, GR, GSUMAR, GMx, GPP, GPS...
    name: text('name').notNull(),
    shortName: text('short_name').notNull(),
    partyId: integer('party_id').references(() => parties.id, { onDelete: 'set null' }),
    memberPartySlugs: jsonb('member_party_slugs').$type<string[]>().default([]).notNull(),
    seatCount: integer('seat_count'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('parliamentary_groups_unique_idx').on(t.chamber, t.legislature, t.code),
    index('parliamentary_groups_party_idx').on(t.partyId),
  ],
);

// 17. Iniciativas parlamentarias (Congreso y Senado: leyes, PNL, mociones, tramitación y enmiendas)
export const parliamentaryInitiatives = pgTable(
  'parliamentary_initiatives',
  {
    id: serial('id').primaryKey(),
    chamber: text('chamber').notNull(), // congreso | senado
    legislature: text('legislature').notNull(), // XV | XVI
    expediente: text('expediente').notNull(), // Ej. 121/000001 o 621/000001
    initiativeType: text('initiative_type').notNull().default('other'),
    rawType: text('raw_type'),
    title: text('title').notNull(),
    summary: text('summary'),
    policyArea: text('policy_area').notNull().default('otros'),
    authorRaw: text('author_raw'),
    authorGroupId: integer('author_group_id').references(() => parliamentaryGroups.id, {
      onDelete: 'set null',
    }),
    authorPartyId: integer('author_party_id').references(() => parties.id, {
      onDelete: 'set null',
    }),
    status: text('status').notNull().default('en_tramitacion'),
    rawStatus: text('raw_status'),
    presentedAt: timestamp('presented_at', { withTimezone: true }),
    qualifiedAt: timestamp('qualified_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    senateOutcome: text('senate_outcome'), // none | approved_without_amendments | amended | vetoed
    amendmentsCount: integer('amendments_count').notNull().default(0),
    amendmentsMeta: jsonb('amendments_meta')
      .$type<InitiativeAmendmentMeta[]>()
      .default([])
      .notNull(),
    tramitacionSteps: jsonb('tramitacion_steps')
      .$type<InitiativeTramitacionStep[]>()
      .default([])
      .notNull(),
    legalActId: integer('legal_act_id').references(() => legalActs.id, { onDelete: 'set null' }),
    relatedCongresoExpediente: text('related_congreso_expediente'),
    sourceId: integer('source_id').references(() => sources.id, { onDelete: 'set null' }),
    sourceUrl: text('source_url').notNull(),
    rawUrl: text('raw_url'),
    rawSha256: text('raw_sha256'),
    embedding: vector('embedding', { dimensions: 768 }),
    embeddingModel: text('embedding_model'),
    rawMetadata: jsonb('raw_metadata').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('parliamentary_initiatives_unique_idx').on(
      t.chamber,
      t.legislature,
      t.expediente,
    ),
    index('parliamentary_initiatives_chamber_leg_idx').on(t.chamber, t.legislature),
    index('parliamentary_initiatives_area_idx').on(t.policyArea),
    index('parliamentary_initiatives_status_idx').on(t.status),
    index('parliamentary_initiatives_presented_idx').on(t.presentedAt),
    index('parliamentary_initiatives_author_party_idx').on(t.authorPartyId),
    index('parliamentary_initiatives_legal_act_idx').on(t.legalActId),
  ],
);

// 18. Votaciones del Pleno (Congreso y Senado)
export const parliamentaryVotes = pgTable(
  'parliamentary_votes',
  {
    id: serial('id').primaryKey(),
    chamber: text('chamber').notNull(), // congreso | senado
    legislature: text('legislature').notNull(), // XV | XVI
    voteExternalId: text('vote_external_id').notNull(),
    sessionNumber: integer('session_number'),
    voteNumber: integer('vote_number'),
    voteDate: timestamp('vote_date', { withTimezone: true }).notNull(),
    title: text('title').notNull(),
    subject: text('subject'),
    voteKind: text('vote_kind').notNull().default('other'),
    initiativeId: integer('initiative_id').references(() => parliamentaryInitiatives.id, {
      onDelete: 'set null',
    }),
    expedienteRef: text('expediente_ref'),
    policyArea: text('policy_area').notNull().default('otros'),
    presentCount: integer('present_count').notNull().default(0),
    yesCount: integer('yes_count').notNull().default(0),
    noCount: integer('no_count').notNull().default(0),
    abstainCount: integer('abstain_count').notNull().default(0),
    noVoteCount: integer('no_vote_count').notNull().default(0),
    passed: boolean('passed').notNull().default(false),
    groupSummary: jsonb('group_summary').$type<VoteGroupSummaryEntry[]>().default([]).notNull(),
    sourceId: integer('source_id').references(() => sources.id, { onDelete: 'set null' }),
    sourceUrl: text('source_url').notNull(),
    rawSha256: text('raw_sha256'),
    embedding: vector('embedding', { dimensions: 768 }),
    embeddingModel: text('embedding_model'),
    rawMetadata: jsonb('raw_metadata').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('parliamentary_votes_unique_idx').on(
      t.chamber,
      t.legislature,
      t.voteExternalId,
    ),
    index('parliamentary_votes_date_idx').on(t.voteDate),
    index('parliamentary_votes_initiative_idx').on(t.initiativeId),
    index('parliamentary_votes_area_idx').on(t.policyArea),
    index('parliamentary_votes_chamber_leg_idx').on(t.chamber, t.legislature),
  ],
);

// 19. Votos nominales individuales por parlamentario (trazabilidad completa por escaño, grupo y partido)
export const parliamentaryVoteRecords = pgTable(
  'parliamentary_vote_records',
  {
    id: serial('id').primaryKey(),
    voteId: integer('vote_id')
      .notNull()
      .references(() => parliamentaryVotes.id, { onDelete: 'cascade' }),
    legislatorName: text('legislator_name').notNull(),
    seat: text('seat'),
    groupCode: text('group_code').notNull(),
    groupId: integer('group_id').references(() => parliamentaryGroups.id, {
      onDelete: 'set null',
    }),
    partyId: integer('party_id').references(() => parties.id, { onDelete: 'set null' }),
    voteCast: text('vote_cast').notNull(), // yes | no | abstain | no_vote
    rawVote: text('raw_vote').notNull(),
  },
  (t) => [
    uniqueIndex('parliamentary_vote_records_unique_idx').on(t.voteId, t.legislatorName),
    index('parliamentary_vote_records_vote_idx').on(t.voteId),
    index('parliamentary_vote_records_party_idx').on(t.partyId),
    index('parliamentary_vote_records_group_idx').on(t.groupCode),
  ],
);

// 20. Cruces entre compromisos del 29-N y actividad parlamentaria (human-in-the-loop)
export const commitmentParliamentLinks = pgTable(
  'commitment_parliament_links',
  {
    id: serial('id').primaryKey(),
    commitmentId: integer('commitment_id')
      .notNull()
      .references(() => manifestoCommitments.id, { onDelete: 'cascade' }),
    initiativeId: integer('initiative_id').references(() => parliamentaryInitiatives.id, {
      onDelete: 'cascade',
    }),
    voteId: integer('vote_id').references(() => parliamentaryVotes.id, {
      onDelete: 'cascade',
    }),
    partyId: integer('party_id')
      .notNull()
      .references(() => parties.id, { onDelete: 'cascade' }),
    relationType: text('relation_type').notNull().default('related'),
    partyPosition: text('party_position'), // yes | no | abstain | split | author | unknown
    score: numeric('score', { precision: 4, scale: 3 }).notNull(),
    rationale: text('rationale').notNull(),
    matchSource: text('match_source').notNull().default('hybrid'), // lexical | pgvector | hybrid | manual
    reviewStatus: text('review_status').notNull().default('pending'), // pending | approved | rejected
    reviewerNotes: text('reviewer_notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  },
  (t) => [
    index('commitment_parliament_commitment_idx').on(t.commitmentId),
    index('commitment_parliament_initiative_idx').on(t.initiativeId),
    index('commitment_parliament_vote_idx').on(t.voteId),
    index('commitment_parliament_party_idx').on(t.partyId),
    index('commitment_parliament_status_idx').on(t.reviewStatus),
  ],
);

// --- Fase 3: Contratación pública (PLACSP) y Subvenciones (BDNS / SNPSAP) ---

export type ContractFeedKind = 'licitacion' | 'contrato_menor';
export type ContractStatusCode = 'PRE' | 'PUB' | 'EV' | 'ADJ' | 'RES' | 'ANUL' | 'OTHER';
export type ContractType = 'obras' | 'servicios' | 'suministros' | 'concesion' | 'privado' | 'other';
export type ContractProcedureType =
  | 'abierto'
  | 'restringido'
  | 'negociado_con_publicidad'
  | 'negociado_sin_publicidad'
  | 'contrato_menor'
  | 'acuerdo_marco'
  | 'emergencia'
  | 'other';

export interface ContractModificationMeta {
  date?: string;
  amountDeltaEur?: number | null;
  reason?: string;
}

// 21. Contratos públicos (PLACSP — feeds ATOM/CODICE: licitaciones, adjudicaciones, modificados y menores)
export const publicContracts = pgTable(
  'public_contracts',
  {
    id: serial('id').primaryKey(),
    externalId: text('external_id').notNull(),
    expediente: text('expediente').notNull(),
    feedKind: text('feed_kind').notNull().default('licitacion'), // licitacion | contrato_menor
    statusCode: text('status_code').notNull().default('PUB'), // PRE | PUB | EV | ADJ | RES | ANUL | OTHER
    title: text('title').notNull(),
    contractType: text('contract_type').notNull().default('other'),
    procedureType: text('procedure_type').notNull().default('other'),
    cpvCode: text('cpv_code'),
    policyArea: text('policy_area').notNull().default('otros'),
    contractingBodyName: text('contracting_body_name').notNull(),
    contractingBodyTaxId: text('contracting_body_tax_id'),
    contractingBodyDir3: text('contracting_body_dir3'),
    contractingOrgId: integer('contracting_org_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    awardeeName: text('awardee_name'),
    awardeeTaxId: text('awardee_tax_id'),
    awardeeOrgId: integer('awardee_org_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    isUte: boolean('is_ute').notNull().default(false),
    budgetAmountEur: numeric('budget_amount_eur', { precision: 16, scale: 2 }),
    awardAmountEur: numeric('award_amount_eur', { precision: 16, scale: 2 }),
    finalAmountEur: numeric('final_amount_eur', { precision: 16, scale: 2 }),
    overrunPct: numeric('overrun_pct', { precision: 7, scale: 2 }),
    offersReceived: integer('offers_received'),
    modificationsCount: integer('modifications_count').notNull().default(0),
    extensionsCount: integer('extensions_count').notNull().default(0),
    modificationsMeta: jsonb('modifications_meta')
      .$type<ContractModificationMeta[]>()
      .default([])
      .notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    awardedAt: timestamp('awarded_at', { withTimezone: true }),
    updatedAtSource: timestamp('updated_at_source', { withTimezone: true }),
    sourceId: integer('source_id').references(() => sources.id, { onDelete: 'set null' }),
    sourceUrl: text('source_url').notNull(),
    rawSha256: text('raw_sha256'),
    rawMetadata: jsonb('raw_metadata').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('public_contracts_external_id_idx').on(t.externalId),
    index('public_contracts_expediente_idx').on(t.expediente),
    index('public_contracts_kind_status_idx').on(t.feedKind, t.statusCode),
    index('public_contracts_awardee_org_idx').on(t.awardeeOrgId),
    index('public_contracts_contracting_org_idx').on(t.contractingOrgId),
    index('public_contracts_awardee_tax_idx').on(t.awardeeTaxId),
    index('public_contracts_awarded_at_idx').on(t.awardedAt),
    index('public_contracts_area_idx').on(t.policyArea),
  ],
);

// 22. Convocatorias de subvenciones (BDNS / SNPSAP)
export const subsidyCalls = pgTable(
  'subsidy_calls',
  {
    id: serial('id').primaryKey(),
    bdnsCode: text('bdns_code').notNull(),
    title: text('title').notNull(),
    grantingBodyName: text('granting_body_name').notNull(),
    grantingLevel: text('granting_level').default('otra'), // estatal | autonomica | local | otra
    grantingOrgId: integer('granting_org_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    policyArea: text('policy_area').notNull().default('otros'),
    purpose: text('purpose'),
    beneficiaryType: text('beneficiary_type'),
    region: text('region'),
    isMrr: boolean('is_mrr').notNull().default(false),
    budgetAmountEur: numeric('budget_amount_eur', { precision: 16, scale: 2 }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    sourceId: integer('source_id').references(() => sources.id, { onDelete: 'set null' }),
    sourceUrl: text('source_url').notNull(),
    rawSha256: text('raw_sha256'),
    rawMetadata: jsonb('raw_metadata').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('subsidy_calls_bdns_code_idx').on(t.bdnsCode),
    index('subsidy_calls_published_idx').on(t.publishedAt),
    index('subsidy_calls_granting_org_idx').on(t.grantingOrgId),
    index('subsidy_calls_area_idx').on(t.policyArea),
  ],
);

// 23. Concesiones de subvenciones a beneficiarios (BDNS / SNPSAP)
export const subsidyGrants = pgTable(
  'subsidy_grants',
  {
    id: serial('id').primaryKey(),
    externalId: text('external_id').notNull(),
    bdnsCode: text('bdns_code').notNull(),
    callId: integer('call_id').references(() => subsidyCalls.id, { onDelete: 'set null' }),
    callTitle: text('call_title'),
    grantingBodyName: text('granting_body_name'),
    grantingOrgId: integer('granting_org_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    beneficiaryName: text('beneficiary_name').notNull(),
    beneficiaryTaxId: text('beneficiary_tax_id'),
    beneficiaryOrgId: integer('beneficiary_org_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    instrument: text('instrument'),
    amountEur: numeric('amount_eur', { precision: 16, scale: 2 }).notNull(),
    equivalentAidEur: numeric('equivalent_aid_eur', { precision: 16, scale: 2 }),
    grantedAt: timestamp('granted_at', { withTimezone: true }),
    policyArea: text('policy_area').notNull().default('otros'),
    sourceId: integer('source_id').references(() => sources.id, { onDelete: 'set null' }),
    sourceUrl: text('source_url').notNull(),
    rawSha256: text('raw_sha256'),
    rawMetadata: jsonb('raw_metadata').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('subsidy_grants_external_id_idx').on(t.externalId),
    index('subsidy_grants_bdns_code_idx').on(t.bdnsCode),
    index('subsidy_grants_call_idx').on(t.callId),
    index('subsidy_grants_beneficiary_org_idx').on(t.beneficiaryOrgId),
    index('subsidy_grants_beneficiary_tax_idx').on(t.beneficiaryTaxId),
    index('subsidy_grants_granted_at_idx').on(t.grantedAt),
  ],
);

// 24. Alias y resolución de entidades sobre organizations (NIF/CIF, DIR3, LEI, UTEs — human-in-the-loop)
export const organizationAliases = pgTable(
  'organization_aliases',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    aliasName: text('alias_name').notNull(),
    normalizedName: text('normalized_name').notNull(),
    taxId: text('tax_id'),
    dir3Code: text('dir3_code'),
    sourceSystem: text('source_system').notNull().default('placsp'), // placsp | bdns | boe | manual
    confidence: numeric('confidence', { precision: 4, scale: 3 }).notNull().default('1.000'),
    reviewStatus: text('review_status').notNull().default('approved'), // pending | approved | rejected
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('organization_aliases_norm_source_idx').on(t.normalizedName, t.sourceSystem),
    index('organization_aliases_org_idx').on(t.organizationId),
    index('organization_aliases_tax_idx').on(t.taxId),
    index('organization_aliases_review_idx').on(t.reviewStatus),
  ],
);

// --- Fase 4: Cuentas públicas, empresas estratégicas (SEPI/IBEX/CNMV), TCU y OCI ---

export type AuditOrganism = 'tribunal_cuentas' | 'airef' | 'igae' | 'other';
export type AuditScope = 'partidos' | 'fundaciones' | 'sector_publico' | 'contratacion' | 'sostenibilidad_fiscal' | 'other';
export type ConflictDecisionType = 'authorized' | 'authorized_with_conditions' | 'denied' | 'compatible' | 'incompatible' | 'other';

// 25. Participaciones estatales en empresas estratégicas (SEPI, FROB, ENAIRE, Patrimonio del Estado)
export const stateShareholdings = pgTable(
  'state_shareholdings',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    holderName: text('holder_name').notNull(), // SEPI | FROB | ENAIRE | Patrimonio del Estado | Ministerio de Hacienda
    holderSlug: text('holder_slug').notNull(),
    ownershipPct: numeric('ownership_pct', { precision: 6, scale: 3 }).notNull(),
    sector: text('sector').notNull(),
    isMajorityControl: boolean('is_majority_control').notNull().default(false),
    isStrategic: boolean('is_strategic').notNull().default(true),
    asOfDate: timestamp('as_of_date', { withTimezone: true }).notNull(),
    sourceId: integer('source_id').references(() => sources.id, { onDelete: 'set null' }),
    sourceUrl: text('source_url').notNull(),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('state_shareholdings_org_holder_idx').on(t.organizationId, t.holderSlug),
    index('state_shareholdings_holder_idx').on(t.holderSlug),
  ],
);

// 26. Hechos relevantes, información privilegiada y participaciones significativas (CNMV)
export const cnmvFilings = pgTable(
  'cnmv_filings',
  {
    id: serial('id').primaryKey(),
    externalId: text('external_id').notNull(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    issuerName: text('issuer_name').notNull(),
    bmeTicker: text('bme_ticker'),
    filingKind: text('filing_kind').notNull().default('other_relevant_info'), // inside_info | other_relevant_info | significant_holding | corporate_governance
    title: text('title').notNull(),
    summary: text('summary'),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
    sourceId: integer('source_id').references(() => sources.id, { onDelete: 'set null' }),
    sourceUrl: text('source_url').notNull(),
    rawSha256: text('raw_sha256'),
    rawMetadata: jsonb('raw_metadata').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('cnmv_filings_external_id_idx').on(t.externalId),
    index('cnmv_filings_org_idx').on(t.organizationId),
    index('cnmv_filings_published_idx').on(t.publishedAt),
    index('cnmv_filings_ticker_idx').on(t.bmeTicker),
  ],
);

// 27. Informes de fiscalización del Tribunal de Cuentas y evaluaciones de la AIReF
export const auditReports = pgTable(
  'audit_reports',
  {
    id: serial('id').primaryKey(),
    externalId: text('external_id').notNull(),
    organism: text('organism').notNull().default('tribunal_cuentas'), // tribunal_cuentas | airef | igae | other
    reportNumber: text('report_number'),
    scope: text('scope').notNull().default('sector_publico'), // partidos | fundaciones | sector_publico | contratacion | sostenibilidad_fiscal | other
    title: text('title').notNull(),
    auditedEntityName: text('audited_entity_name'),
    auditedOrgId: integer('audited_org_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    auditedPartyId: integer('audited_party_id').references(() => parties.id, {
      onDelete: 'set null',
    }),
    fiscalYear: integer('fiscal_year'),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
    summary: text('summary'),
    keyFindings: jsonb('key_findings').$type<string[]>().default([]).notNull(),
    irregularitiesFlagged: boolean('irregularities_flagged').notNull().default(false),
    sourceId: integer('source_id').references(() => sources.id, { onDelete: 'set null' }),
    sourceUrl: text('source_url').notNull(),
    rawSha256: text('raw_sha256'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('audit_reports_external_id_idx').on(t.externalId),
    index('audit_reports_organism_scope_idx').on(t.organism, t.scope),
    index('audit_reports_published_idx').on(t.publishedAt),
    index('audit_reports_party_idx').on(t.auditedPartyId),
  ],
);

// 28. Resoluciones de la Oficina de Conflictos de Intereses (OCI — compatibilidades y puertas giratorias)
export const conflictResolutions = pgTable(
  'conflict_resolutions',
  {
    id: serial('id').primaryKey(),
    externalId: text('external_id').notNull(),
    officialName: text('official_name').notNull(),
    previousRole: text('previous_role').notNull(),
    previousDepartment: text('previous_department'),
    targetEntityName: text('target_entity_name').notNull(),
    targetOrgId: integer('target_org_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    targetActivity: text('target_activity'),
    decisionType: text('decision_type').notNull().default('authorized'), // authorized | authorized_with_conditions | denied | compatible | incompatible | other
    resolutionDate: timestamp('resolution_date', { withTimezone: true }).notNull(),
    coolingOffDays: integer('cooling_off_days'),
    isRevolvingDoor: boolean('is_revolving_door').notNull().default(false),
    conditionsNote: text('conditions_note'),
    sourceId: integer('source_id').references(() => sources.id, { onDelete: 'set null' }),
    sourceUrl: text('source_url').notNull(),
    rawSha256: text('raw_sha256'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('conflict_resolutions_external_id_idx').on(t.externalId),
    index('conflict_resolutions_date_idx').on(t.resolutionDate),
    index('conflict_resolutions_decision_idx').on(t.decisionType),
    index('conflict_resolutions_target_org_idx').on(t.targetOrgId),
  ],
);

// --- Fase 5: Eje Estado ↔ CCAA (Tribunal Constitucional) y coyuntura CIS ---

export type ConstitutionalCaseKind =
  | 'recurso_inconstitucionalidad'
  | 'conflicto_competencias'
  | 'cuestion_inconstitucionalidad'
  | 'impugnacion_art_161_2'
  | 'other';

export type ConstitutionalCaseStatus =
  | 'admitido'
  | 'suspendido'
  | 'resuelto_estimado'
  | 'resuelto_parcial'
  | 'resuelto_desestimado'
  | 'extinguido'
  | 'other';

// 29. Recursos y conflictos Estado ↔ CCAA ante el Tribunal Constitucional
export const constitutionalCases = pgTable(
  'constitutional_cases',
  {
    id: serial('id').primaryKey(),
    externalId: text('external_id').notNull(),
    caseNumber: text('case_number'), // Ej. 4521-2026
    caseKind: text('case_kind').notNull().default('recurso_inconstitucionalidad'),
    title: text('title').notNull(),
    appellant: text('appellant').notNull(), // Gobierno de España | Generalitat | 50 diputados...
    respondent: text('respondent'),
    autonomousCommunity: text('autonomous_community'), // Cataluña, Andalucía, Madrid, País Vasco...
    challengedNorm: text('challenged_norm'),
    legalActId: integer('legal_act_id').references(() => legalActs.id, { onDelete: 'set null' }),
    policyArea: text('policy_area').notNull().default('territorio_ccaa'),
    status: text('status').notNull().default('admitido'),
    suspensionApplied: boolean('suspension_applied').notNull().default(false), // Art. 161.2 CE
    filedAt: timestamp('filed_at', { withTimezone: true }).notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    decisionSummary: text('decision_summary'),
    sourceId: integer('source_id').references(() => sources.id, { onDelete: 'set null' }),
    sourceUrl: text('source_url').notNull(),
    rawSha256: text('raw_sha256'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('constitutional_cases_external_id_idx').on(t.externalId),
    index('constitutional_cases_ccaa_idx').on(t.autonomousCommunity),
    index('constitutional_cases_kind_status_idx').on(t.caseKind, t.status),
    index('constitutional_cases_filed_idx').on(t.filedAt),
  ],
);
