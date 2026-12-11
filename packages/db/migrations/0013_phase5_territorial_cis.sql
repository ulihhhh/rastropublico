-- Fase 5: Eje Estado ↔ CCAA (recursos y conflictos ante el Tribunal Constitucional).

CREATE TABLE IF NOT EXISTS constitutional_cases (
  id serial PRIMARY KEY,
  external_id text NOT NULL,
  case_number text,
  case_kind text NOT NULL DEFAULT 'recurso_inconstitucionalidad',
  title text NOT NULL,
  appellant text NOT NULL,
  respondent text,
  autonomous_community text,
  challenged_norm text,
  legal_act_id integer REFERENCES legal_acts(id) ON DELETE SET NULL,
  policy_area text NOT NULL DEFAULT 'territorio_ccaa',
  status text NOT NULL DEFAULT 'admitido',
  suspension_applied boolean NOT NULL DEFAULT false,
  filed_at timestamptz NOT NULL,
  resolved_at timestamptz,
  decision_summary text,
  source_id integer REFERENCES sources(id) ON DELETE SET NULL,
  source_url text NOT NULL,
  raw_sha256 text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS constitutional_cases_external_id_idx
  ON constitutional_cases (external_id);
CREATE INDEX IF NOT EXISTS constitutional_cases_ccaa_idx
  ON constitutional_cases (autonomous_community);
CREATE INDEX IF NOT EXISTS constitutional_cases_kind_status_idx
  ON constitutional_cases (case_kind, status);
CREATE INDEX IF NOT EXISTS constitutional_cases_filed_idx
  ON constitutional_cases (filed_at);
