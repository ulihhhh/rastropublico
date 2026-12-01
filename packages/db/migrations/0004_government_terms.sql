CREATE TABLE IF NOT EXISTS government_terms (
  id serial PRIMARY KEY,
  slug text NOT NULL,
  name text NOT NULL,
  legislature text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  governing_party_slugs jsonb NOT NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS government_terms_slug_idx ON government_terms (slug);
CREATE INDEX IF NOT EXISTS government_terms_dates_idx ON government_terms (starts_at, ends_at);
