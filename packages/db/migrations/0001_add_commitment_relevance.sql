ALTER TABLE manifesto_commitments
  ADD COLUMN IF NOT EXISTS relevance_score integer NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS importance_level text NOT NULL DEFAULT 'medium',
  ADD COLUMN IF NOT EXISTS relevance_meta jsonb NOT NULL DEFAULT '{"reasons":[],"source":"heuristic"}'::jsonb;

CREATE INDEX IF NOT EXISTS commitments_relevance_idx
  ON manifesto_commitments (relevance_score, importance_level);
