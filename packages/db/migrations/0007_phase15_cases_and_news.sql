CREATE TABLE IF NOT EXISTS tracked_cases (
  id serial PRIMARY KEY,
  slug text NOT NULL,
  title text NOT NULL,
  summary text NOT NULL,
  policy_area text NOT NULL DEFAULT 'otros',
  status text NOT NULL DEFAULT 'monitoring',
  review_status text NOT NULL DEFAULT 'draft_ai',
  next_milestone_at timestamptz,
  next_milestone_label text,
  embedding vector(768),
  embedding_model text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS tracked_cases_slug_idx ON tracked_cases (slug);
CREATE INDEX IF NOT EXISTS tracked_cases_area_idx ON tracked_cases (policy_area);
CREATE INDEX IF NOT EXISTS tracked_cases_status_idx ON tracked_cases (status, review_status);
CREATE INDEX IF NOT EXISTS tracked_cases_embedding_hnsw_idx
  ON tracked_cases USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS case_events (
  id serial PRIMARY KEY,
  case_id integer REFERENCES tracked_cases(id) ON DELETE CASCADE,
  entry_kind text NOT NULL,
  verification_tier text NOT NULL,
  event_date timestamptz NOT NULL,
  title text NOT NULL,
  summary text NOT NULL,
  source_id integer REFERENCES sources(id) ON DELETE SET NULL,
  source_name text,
  canonical_url text NOT NULL,
  author text,
  additional_sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  official_anchors jsonb NOT NULL DEFAULT '[]'::jsonb,
  legal_act_id integer REFERENCES legal_acts(id) ON DELETE SET NULL,
  review_status text NOT NULL DEFAULT 'draft_ai',
  intake_origin text NOT NULL DEFAULT 'manual',
  embedding vector(768),
  embedding_model text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS case_events_case_date_idx ON case_events (case_id, event_date);
CREATE INDEX IF NOT EXISTS case_events_kind_tier_idx ON case_events (entry_kind, verification_tier);
CREATE INDEX IF NOT EXISTS case_events_review_idx ON case_events (review_status);
CREATE INDEX IF NOT EXISTS case_events_url_idx ON case_events (canonical_url);
CREATE INDEX IF NOT EXISTS case_events_embedding_hnsw_idx
  ON case_events USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS case_links (
  id serial PRIMARY KEY,
  case_id integer NOT NULL REFERENCES tracked_cases(id) ON DELETE CASCADE,
  event_id integer REFERENCES case_events(id) ON DELETE SET NULL,
  target_type text NOT NULL,
  organization_id integer REFERENCES organizations(id) ON DELETE CASCADE,
  party_id integer REFERENCES parties(id) ON DELETE CASCADE,
  commitment_id integer REFERENCES manifesto_commitments(id) ON DELETE CASCADE,
  legal_act_id integer REFERENCES legal_acts(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'related',
  rationale text,
  score numeric(4, 3),
  review_status text NOT NULL DEFAULT 'published',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS case_links_case_idx ON case_links (case_id);
CREATE INDEX IF NOT EXISTS case_links_target_idx ON case_links (target_type, review_status);
CREATE INDEX IF NOT EXISTS case_links_org_idx ON case_links (organization_id);
CREATE INDEX IF NOT EXISTS case_links_commitment_idx ON case_links (commitment_id);
