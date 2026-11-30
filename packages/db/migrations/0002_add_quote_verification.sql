ALTER TABLE manifesto_commitments
  ADD COLUMN IF NOT EXISTS quote_verification_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS quote_verification_meta jsonb DEFAULT NULL;

CREATE INDEX IF NOT EXISTS commitments_quote_verify_idx
  ON manifesto_commitments (quote_verification_status);
