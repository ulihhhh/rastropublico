ALTER TABLE legal_acts
  ADD COLUMN IF NOT EXISTS xml_sha256 text,
  ADD COLUMN IF NOT EXISTS xml_fetched_at timestamptz;

ALTER TABLE commitment_legal_matches
  ADD COLUMN IF NOT EXISTS boe_article text,
  ADD COLUMN IF NOT EXISTS boe_quote text,
  ADD COLUMN IF NOT EXISTS boe_quote_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS boe_quote_meta jsonb DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS analysis_provider text,
  ADD COLUMN IF NOT EXISTS analysis_model text;

CREATE INDEX IF NOT EXISTS commitment_legal_match_quote_status_idx
  ON commitment_legal_matches (boe_quote_status);
