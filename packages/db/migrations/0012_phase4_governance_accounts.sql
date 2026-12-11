-- Fase 4: Cuentas públicas, empresas estratégicas (SEPI / IBEX 35 / CNMV),
-- informes de fiscalización (Tribunal de Cuentas / AIReF) y Oficina de Conflictos de Intereses (OCI).

CREATE TABLE IF NOT EXISTS state_shareholdings (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  holder_name text NOT NULL,
  holder_slug text NOT NULL,
  ownership_pct numeric(6,3) NOT NULL,
  sector text NOT NULL,
  is_majority_control boolean NOT NULL DEFAULT false,
  is_strategic boolean NOT NULL DEFAULT true,
  as_of_date timestamptz NOT NULL,
  source_id integer REFERENCES sources(id) ON DELETE SET NULL,
  source_url text NOT NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS state_shareholdings_org_holder_idx
  ON state_shareholdings (organization_id, holder_slug);
CREATE INDEX IF NOT EXISTS state_shareholdings_holder_idx
  ON state_shareholdings (holder_slug);

CREATE TABLE IF NOT EXISTS cnmv_filings (
  id serial PRIMARY KEY,
  external_id text NOT NULL,
  organization_id integer REFERENCES organizations(id) ON DELETE SET NULL,
  issuer_name text NOT NULL,
  bme_ticker text,
  filing_kind text NOT NULL DEFAULT 'other_relevant_info',
  title text NOT NULL,
  summary text,
  published_at timestamptz NOT NULL,
  source_id integer REFERENCES sources(id) ON DELETE SET NULL,
  source_url text NOT NULL,
  raw_sha256 text,
  raw_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS cnmv_filings_external_id_idx
  ON cnmv_filings (external_id);
CREATE INDEX IF NOT EXISTS cnmv_filings_org_idx
  ON cnmv_filings (organization_id);
CREATE INDEX IF NOT EXISTS cnmv_filings_published_idx
  ON cnmv_filings (published_at);
CREATE INDEX IF NOT EXISTS cnmv_filings_ticker_idx
  ON cnmv_filings (bme_ticker);

CREATE TABLE IF NOT EXISTS audit_reports (
  id serial PRIMARY KEY,
  external_id text NOT NULL,
  organism text NOT NULL DEFAULT 'tribunal_cuentas',
  report_number text,
  scope text NOT NULL DEFAULT 'sector_publico',
  title text NOT NULL,
  audited_entity_name text,
  audited_org_id integer REFERENCES organizations(id) ON DELETE SET NULL,
  audited_party_id integer REFERENCES parties(id) ON DELETE SET NULL,
  fiscal_year integer,
  published_at timestamptz NOT NULL,
  summary text,
  key_findings jsonb NOT NULL DEFAULT '[]'::jsonb,
  irregularities_flagged boolean NOT NULL DEFAULT false,
  source_id integer REFERENCES sources(id) ON DELETE SET NULL,
  source_url text NOT NULL,
  raw_sha256 text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS audit_reports_external_id_idx
  ON audit_reports (external_id);
CREATE INDEX IF NOT EXISTS audit_reports_organism_scope_idx
  ON audit_reports (organism, scope);
CREATE INDEX IF NOT EXISTS audit_reports_published_idx
  ON audit_reports (published_at);
CREATE INDEX IF NOT EXISTS audit_reports_party_idx
  ON audit_reports (audited_party_id);

CREATE TABLE IF NOT EXISTS conflict_resolutions (
  id serial PRIMARY KEY,
  external_id text NOT NULL,
  official_name text NOT NULL,
  previous_role text NOT NULL,
  previous_department text,
  target_entity_name text NOT NULL,
  target_org_id integer REFERENCES organizations(id) ON DELETE SET NULL,
  target_activity text,
  decision_type text NOT NULL DEFAULT 'authorized',
  resolution_date timestamptz NOT NULL,
  cooling_off_days integer,
  is_revolving_door boolean NOT NULL DEFAULT false,
  conditions_note text,
  source_id integer REFERENCES sources(id) ON DELETE SET NULL,
  source_url text NOT NULL,
  raw_sha256 text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS conflict_resolutions_external_id_idx
  ON conflict_resolutions (external_id);
CREATE INDEX IF NOT EXISTS conflict_resolutions_date_idx
  ON conflict_resolutions (resolution_date);
CREATE INDEX IF NOT EXISTS conflict_resolutions_decision_idx
  ON conflict_resolutions (decision_type);
CREATE INDEX IF NOT EXISTS conflict_resolutions_target_org_idx
  ON conflict_resolutions (target_org_id);
