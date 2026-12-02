ALTER TABLE manifesto_commitments
  ADD COLUMN IF NOT EXISTS embedding_model text;

ALTER TABLE legal_acts
  ADD COLUMN IF NOT EXISTS embedding vector(768),
  ADD COLUMN IF NOT EXISTS embedding_model text;

CREATE INDEX IF NOT EXISTS commitments_embedding_hnsw_idx
  ON manifesto_commitments USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS legal_acts_embedding_hnsw_idx
  ON legal_acts USING hnsw (embedding vector_cosine_ops);
