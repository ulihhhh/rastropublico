ALTER TABLE legal_acts
  ADD COLUMN IF NOT EXISTS section_code text,
  ADD COLUMN IF NOT EXISTS section_name text,
  ADD COLUMN IF NOT EXISTS epigraph text,
  ADD COLUMN IF NOT EXISTS policy_area text,
  ADD COLUMN IF NOT EXISTS pdf_url text,
  ADD COLUMN IF NOT EXISTS xml_url text,
  ADD COLUMN IF NOT EXISTS is_relevant boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS legal_acts_section_idx ON legal_acts (section_code);
CREATE INDEX IF NOT EXISTS legal_acts_area_idx ON legal_acts (policy_area);

CREATE TABLE IF NOT EXISTS commitment_legal_matches (
  id serial PRIMARY KEY,
  commitment_id integer NOT NULL REFERENCES manifesto_commitments(id) ON DELETE CASCADE,
  legal_act_id integer NOT NULL REFERENCES legal_acts(id) ON DELETE CASCADE,
  relation_type text NOT NULL DEFAULT 'related',
  score numeric(4, 3) NOT NULL,
  rationale text NOT NULL,
  match_source text NOT NULL DEFAULT 'lexical',
  review_status text NOT NULL DEFAULT 'pending',
  reviewer_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS commitment_legal_match_unique_idx
  ON commitment_legal_matches (commitment_id, legal_act_id);
CREATE INDEX IF NOT EXISTS commitment_legal_match_commitment_idx
  ON commitment_legal_matches (commitment_id);
CREATE INDEX IF NOT EXISTS commitment_legal_match_act_idx
  ON commitment_legal_matches (legal_act_id);
CREATE INDEX IF NOT EXISTS commitment_legal_match_status_idx
  ON commitment_legal_matches (review_status);
