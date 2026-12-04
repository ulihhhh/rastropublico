-- Fase 1.7: Motor de series temporales e indicadores técnicos del país (línea base 29-N).
-- Reutilizable en Fase 4 (ejecución presupuestaria IGAE/AEAT/AIReF) y Fase 5 (CIS).

CREATE TABLE IF NOT EXISTS indicator_definitions (
  id serial PRIMARY KEY,
  slug text NOT NULL,
  name text NOT NULL,
  short_name text NOT NULL,
  category text NOT NULL,
  unit text NOT NULL,
  frequency text NOT NULL,
  polarity text NOT NULL DEFAULT 'neutral',
  source_id integer REFERENCES sources(id) ON DELETE SET NULL,
  source_series_code text,
  methodology_note text,
  is_industry_metric boolean NOT NULL DEFAULT false,
  display_order integer NOT NULL DEFAULT 100,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS indicator_definitions_slug_idx ON indicator_definitions (slug);
CREATE INDEX IF NOT EXISTS indicator_definitions_category_idx ON indicator_definitions (category);

CREATE TABLE IF NOT EXISTS indicator_observations (
  id serial PRIMARY KEY,
  indicator_id integer NOT NULL REFERENCES indicator_definitions(id) ON DELETE CASCADE,
  period_key text NOT NULL,
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  value numeric(14,4) NOT NULL,
  yoy_change numeric(14,4),
  is_provisional boolean NOT NULL DEFAULT false,
  source_url text,
  notes text,
  fetched_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS indicator_observations_unique_idx
  ON indicator_observations (indicator_id, period_key);
CREATE INDEX IF NOT EXISTS indicator_observations_period_idx
  ON indicator_observations (indicator_id, period_start);
