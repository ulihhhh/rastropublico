-- Fase 3: Contratación pública (PLACSP ATOM/CODICE), Subvenciones (BDNS / SNPSAP)
-- y resolución/normalización de entidades sobre organizations (NIF/CIF, DIR3, UTEs).

CREATE TABLE IF NOT EXISTS public_contracts (
  id serial PRIMARY KEY,
  external_id text NOT NULL,
  expediente text NOT NULL,
  feed_kind text NOT NULL DEFAULT 'licitacion',
  status_code text NOT NULL DEFAULT 'PUB',
  title text NOT NULL,
  contract_type text NOT NULL DEFAULT 'other',
  procedure_type text NOT NULL DEFAULT 'other',
  cpv_code text,
  policy_area text NOT NULL DEFAULT 'otros',
  contracting_body_name text NOT NULL,
  contracting_body_tax_id text,
  contracting_body_dir3 text,
  contracting_org_id integer REFERENCES organizations(id) ON DELETE SET NULL,
  awardee_name text,
  awardee_tax_id text,
  awardee_org_id integer REFERENCES organizations(id) ON DELETE SET NULL,
  is_ute boolean NOT NULL DEFAULT false,
  budget_amount_eur numeric(16,2),
  award_amount_eur numeric(16,2),
  final_amount_eur numeric(16,2),
  overrun_pct numeric(7,2),
  offers_received integer,
  modifications_count integer NOT NULL DEFAULT 0,
  extensions_count integer NOT NULL DEFAULT 0,
  modifications_meta jsonb NOT NULL DEFAULT '[]'::jsonb,
  published_at timestamptz,
  awarded_at timestamptz,
  updated_at_source timestamptz,
  source_id integer REFERENCES sources(id) ON DELETE SET NULL,
  source_url text NOT NULL,
  raw_sha256 text,
  raw_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS public_contracts_external_id_idx
  ON public_contracts (external_id);
CREATE INDEX IF NOT EXISTS public_contracts_expediente_idx
  ON public_contracts (expediente);
CREATE INDEX IF NOT EXISTS public_contracts_kind_status_idx
  ON public_contracts (feed_kind, status_code);
CREATE INDEX IF NOT EXISTS public_contracts_awardee_org_idx
  ON public_contracts (awardee_org_id);
CREATE INDEX IF NOT EXISTS public_contracts_contracting_org_idx
  ON public_contracts (contracting_org_id);
CREATE INDEX IF NOT EXISTS public_contracts_awardee_tax_idx
  ON public_contracts (awardee_tax_id);
CREATE INDEX IF NOT EXISTS public_contracts_awarded_at_idx
  ON public_contracts (awarded_at);
CREATE INDEX IF NOT EXISTS public_contracts_area_idx
  ON public_contracts (policy_area);

CREATE TABLE IF NOT EXISTS subsidy_calls (
  id serial PRIMARY KEY,
  bdns_code text NOT NULL,
  title text NOT NULL,
  granting_body_name text NOT NULL,
  granting_level text DEFAULT 'otra',
  granting_org_id integer REFERENCES organizations(id) ON DELETE SET NULL,
  policy_area text NOT NULL DEFAULT 'otros',
  purpose text,
  beneficiary_type text,
  region text,
  is_mrr boolean NOT NULL DEFAULT false,
  budget_amount_eur numeric(16,2),
  published_at timestamptz,
  source_id integer REFERENCES sources(id) ON DELETE SET NULL,
  source_url text NOT NULL,
  raw_sha256 text,
  raw_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS subsidy_calls_bdns_code_idx
  ON subsidy_calls (bdns_code);
CREATE INDEX IF NOT EXISTS subsidy_calls_published_idx
  ON subsidy_calls (published_at);
CREATE INDEX IF NOT EXISTS subsidy_calls_granting_org_idx
  ON subsidy_calls (granting_org_id);
CREATE INDEX IF NOT EXISTS subsidy_calls_area_idx
  ON subsidy_calls (policy_area);

CREATE TABLE IF NOT EXISTS subsidy_grants (
  id serial PRIMARY KEY,
  external_id text NOT NULL,
  bdns_code text NOT NULL,
  call_id integer REFERENCES subsidy_calls(id) ON DELETE SET NULL,
  call_title text,
  granting_body_name text,
  granting_org_id integer REFERENCES organizations(id) ON DELETE SET NULL,
  beneficiary_name text NOT NULL,
  beneficiary_tax_id text,
  beneficiary_org_id integer REFERENCES organizations(id) ON DELETE SET NULL,
  instrument text,
  amount_eur numeric(16,2) NOT NULL,
  equivalent_aid_eur numeric(16,2),
  granted_at timestamptz,
  policy_area text NOT NULL DEFAULT 'otros',
  source_id integer REFERENCES sources(id) ON DELETE SET NULL,
  source_url text NOT NULL,
  raw_sha256 text,
  raw_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS subsidy_grants_external_id_idx
  ON subsidy_grants (external_id);
CREATE INDEX IF NOT EXISTS subsidy_grants_bdns_code_idx
  ON subsidy_grants (bdns_code);
CREATE INDEX IF NOT EXISTS subsidy_grants_call_idx
  ON subsidy_grants (call_id);
CREATE INDEX IF NOT EXISTS subsidy_grants_beneficiary_org_idx
  ON subsidy_grants (beneficiary_org_id);
CREATE INDEX IF NOT EXISTS subsidy_grants_beneficiary_tax_idx
  ON subsidy_grants (beneficiary_tax_id);
CREATE INDEX IF NOT EXISTS subsidy_grants_granted_at_idx
  ON subsidy_grants (granted_at);

CREATE TABLE IF NOT EXISTS organization_aliases (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  alias_name text NOT NULL,
  normalized_name text NOT NULL,
  tax_id text,
  dir3_code text,
  source_system text NOT NULL DEFAULT 'placsp',
  confidence numeric(4,3) NOT NULL DEFAULT 1.000,
  review_status text NOT NULL DEFAULT 'approved',
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS organization_aliases_norm_source_idx
  ON organization_aliases (normalized_name, source_system);
CREATE INDEX IF NOT EXISTS organization_aliases_org_idx
  ON organization_aliases (organization_id);
CREATE INDEX IF NOT EXISTS organization_aliases_tax_idx
  ON organization_aliases (tax_id);
CREATE INDEX IF NOT EXISTS organization_aliases_review_idx
  ON organization_aliases (review_status);
