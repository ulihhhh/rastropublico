-- Fase 1.6: comparecencias, declaraciones públicas y contraste discursivo con compromisos del 29-N.
-- Las declaraciones NUNCA modifican manifesto_commitments.fulfillment_status.

CREATE TABLE IF NOT EXISTS public_statements (
  id serial PRIMARY KEY,
  speaker text NOT NULL,
  speaker_role text,
  party_id integer REFERENCES parties(id) ON DELETE SET NULL,
  statement_kind text NOT NULL DEFAULT 'press_conference',
  verification_tier text NOT NULL DEFAULT 'media_report',
  event_date timestamptz NOT NULL,
  title text NOT NULL,
  summary text NOT NULL,
  verbatim_quote text,
  quote_verification_status text NOT NULL DEFAULT 'pending',
  quote_verification_meta jsonb,
  policy_area text NOT NULL DEFAULT 'otros',
  canonical_url text,
  url_status text NOT NULL DEFAULT 'verified',
  media_url text,
  media_timestamp_sec integer,
  transcript_sha256 text,
  source_id integer REFERENCES sources(id) ON DELETE SET NULL,
  source_name text,
  additional_sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  review_status text NOT NULL DEFAULT 'draft_ai',
  intake_origin text NOT NULL DEFAULT 'manual',
  embedding vector(768),
  embedding_model text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS public_statements_date_idx ON public_statements (event_date);
CREATE INDEX IF NOT EXISTS public_statements_party_idx ON public_statements (party_id);
CREATE INDEX IF NOT EXISTS public_statements_tier_idx ON public_statements (verification_tier);
CREATE INDEX IF NOT EXISTS public_statements_review_idx ON public_statements (review_status);
CREATE INDEX IF NOT EXISTS public_statements_url_idx ON public_statements (canonical_url);
CREATE INDEX IF NOT EXISTS public_statements_embedding_hnsw_idx
  ON public_statements USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS statement_commitment_links (
  id serial PRIMARY KEY,
  statement_id integer NOT NULL REFERENCES public_statements(id) ON DELETE CASCADE,
  commitment_id integer NOT NULL REFERENCES manifesto_commitments(id) ON DELETE CASCADE,
  relation_type text NOT NULL DEFAULT 'contextual',
  score numeric(4,3) NOT NULL,
  rationale text NOT NULL,
  analysis_provider text,
  analysis_model text,
  review_status text NOT NULL DEFAULT 'draft_ai',
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS statement_commitment_unique_idx
  ON statement_commitment_links (statement_id, commitment_id);
CREATE INDEX IF NOT EXISTS statement_commitment_statement_idx ON statement_commitment_links (statement_id);
CREATE INDEX IF NOT EXISTS statement_commitment_commitment_idx ON statement_commitment_links (commitment_id);
CREATE INDEX IF NOT EXISTS statement_commitment_review_idx ON statement_commitment_links (review_status);
