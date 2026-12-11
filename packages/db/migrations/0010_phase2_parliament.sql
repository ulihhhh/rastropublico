-- Fase 2: Actividad parlamentaria (Congreso de los Diputados y Senado).
-- Grupos parlamentarios, iniciativas (con enmiendas y tramitación), votaciones nominales
-- y cruces verificados con compromisos electorales del 29-N (human-in-the-loop).

CREATE TABLE IF NOT EXISTS parliamentary_groups (
  id serial PRIMARY KEY,
  chamber text NOT NULL,
  legislature text NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  short_name text NOT NULL,
  party_id integer REFERENCES parties(id) ON DELETE SET NULL,
  member_party_slugs jsonb NOT NULL DEFAULT '[]'::jsonb,
  seat_count integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS parliamentary_groups_unique_idx
  ON parliamentary_groups (chamber, legislature, code);
CREATE INDEX IF NOT EXISTS parliamentary_groups_party_idx
  ON parliamentary_groups (party_id);

CREATE TABLE IF NOT EXISTS parliamentary_initiatives (
  id serial PRIMARY KEY,
  chamber text NOT NULL,
  legislature text NOT NULL,
  expediente text NOT NULL,
  initiative_type text NOT NULL DEFAULT 'other',
  raw_type text,
  title text NOT NULL,
  summary text,
  policy_area text NOT NULL DEFAULT 'otros',
  author_raw text,
  author_group_id integer REFERENCES parliamentary_groups(id) ON DELETE SET NULL,
  author_party_id integer REFERENCES parties(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'en_tramitacion',
  raw_status text,
  presented_at timestamptz,
  qualified_at timestamptz,
  closed_at timestamptz,
  senate_outcome text,
  amendments_count integer NOT NULL DEFAULT 0,
  amendments_meta jsonb NOT NULL DEFAULT '[]'::jsonb,
  tramitacion_steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  legal_act_id integer REFERENCES legal_acts(id) ON DELETE SET NULL,
  related_congreso_expediente text,
  source_id integer REFERENCES sources(id) ON DELETE SET NULL,
  source_url text NOT NULL,
  raw_url text,
  raw_sha256 text,
  embedding vector(768),
  embedding_model text,
  raw_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS parliamentary_initiatives_unique_idx
  ON parliamentary_initiatives (chamber, legislature, expediente);
CREATE INDEX IF NOT EXISTS parliamentary_initiatives_chamber_leg_idx
  ON parliamentary_initiatives (chamber, legislature);
CREATE INDEX IF NOT EXISTS parliamentary_initiatives_area_idx
  ON parliamentary_initiatives (policy_area);
CREATE INDEX IF NOT EXISTS parliamentary_initiatives_status_idx
  ON parliamentary_initiatives (status);
CREATE INDEX IF NOT EXISTS parliamentary_initiatives_presented_idx
  ON parliamentary_initiatives (presented_at);
CREATE INDEX IF NOT EXISTS parliamentary_initiatives_author_party_idx
  ON parliamentary_initiatives (author_party_id);
CREATE INDEX IF NOT EXISTS parliamentary_initiatives_legal_act_idx
  ON parliamentary_initiatives (legal_act_id);
CREATE INDEX IF NOT EXISTS parliamentary_initiatives_embedding_hnsw_idx
  ON parliamentary_initiatives USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS parliamentary_votes (
  id serial PRIMARY KEY,
  chamber text NOT NULL,
  legislature text NOT NULL,
  vote_external_id text NOT NULL,
  session_number integer,
  vote_number integer,
  vote_date timestamptz NOT NULL,
  title text NOT NULL,
  subject text,
  vote_kind text NOT NULL DEFAULT 'other',
  initiative_id integer REFERENCES parliamentary_initiatives(id) ON DELETE SET NULL,
  expediente_ref text,
  policy_area text NOT NULL DEFAULT 'otros',
  present_count integer NOT NULL DEFAULT 0,
  yes_count integer NOT NULL DEFAULT 0,
  no_count integer NOT NULL DEFAULT 0,
  abstain_count integer NOT NULL DEFAULT 0,
  no_vote_count integer NOT NULL DEFAULT 0,
  passed boolean NOT NULL DEFAULT false,
  group_summary jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_id integer REFERENCES sources(id) ON DELETE SET NULL,
  source_url text NOT NULL,
  raw_sha256 text,
  embedding vector(768),
  embedding_model text,
  raw_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS parliamentary_votes_unique_idx
  ON parliamentary_votes (chamber, legislature, vote_external_id);
CREATE INDEX IF NOT EXISTS parliamentary_votes_date_idx
  ON parliamentary_votes (vote_date);
CREATE INDEX IF NOT EXISTS parliamentary_votes_initiative_idx
  ON parliamentary_votes (initiative_id);
CREATE INDEX IF NOT EXISTS parliamentary_votes_area_idx
  ON parliamentary_votes (policy_area);
CREATE INDEX IF NOT EXISTS parliamentary_votes_chamber_leg_idx
  ON parliamentary_votes (chamber, legislature);
CREATE INDEX IF NOT EXISTS parliamentary_votes_embedding_hnsw_idx
  ON parliamentary_votes USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS parliamentary_vote_records (
  id serial PRIMARY KEY,
  vote_id integer NOT NULL REFERENCES parliamentary_votes(id) ON DELETE CASCADE,
  legislator_name text NOT NULL,
  seat text,
  group_code text NOT NULL,
  group_id integer REFERENCES parliamentary_groups(id) ON DELETE SET NULL,
  party_id integer REFERENCES parties(id) ON DELETE SET NULL,
  vote_cast text NOT NULL,
  raw_vote text NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS parliamentary_vote_records_unique_idx
  ON parliamentary_vote_records (vote_id, legislator_name);
CREATE INDEX IF NOT EXISTS parliamentary_vote_records_vote_idx
  ON parliamentary_vote_records (vote_id);
CREATE INDEX IF NOT EXISTS parliamentary_vote_records_party_idx
  ON parliamentary_vote_records (party_id);
CREATE INDEX IF NOT EXISTS parliamentary_vote_records_group_idx
  ON parliamentary_vote_records (group_code);

CREATE TABLE IF NOT EXISTS commitment_parliament_links (
  id serial PRIMARY KEY,
  commitment_id integer NOT NULL REFERENCES manifesto_commitments(id) ON DELETE CASCADE,
  initiative_id integer REFERENCES parliamentary_initiatives(id) ON DELETE CASCADE,
  vote_id integer REFERENCES parliamentary_votes(id) ON DELETE CASCADE,
  party_id integer NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
  relation_type text NOT NULL DEFAULT 'related',
  party_position text,
  score numeric(4,3) NOT NULL,
  rationale text NOT NULL,
  match_source text NOT NULL DEFAULT 'hybrid',
  review_status text NOT NULL DEFAULT 'pending',
  reviewer_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz
);

CREATE INDEX IF NOT EXISTS commitment_parliament_commitment_idx
  ON commitment_parliament_links (commitment_id);
CREATE INDEX IF NOT EXISTS commitment_parliament_initiative_idx
  ON commitment_parliament_links (initiative_id);
CREATE INDEX IF NOT EXISTS commitment_parliament_vote_idx
  ON commitment_parliament_links (vote_id);
CREATE INDEX IF NOT EXISTS commitment_parliament_party_idx
  ON commitment_parliament_links (party_id);
CREATE INDEX IF NOT EXISTS commitment_parliament_status_idx
  ON commitment_parliament_links (review_status);

CREATE UNIQUE INDEX IF NOT EXISTS commitment_parliament_init_unique_idx
  ON commitment_parliament_links (commitment_id, initiative_id, party_id)
  WHERE initiative_id IS NOT NULL AND vote_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS commitment_parliament_vote_unique_idx
  ON commitment_parliament_links (commitment_id, vote_id, party_id)
  WHERE vote_id IS NOT NULL;
