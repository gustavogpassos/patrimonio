import type { SQL } from 'bun'

const PALETTE = "'#1d4ed8','#0f766e','#b45309','#be123c','#6d28d9','#3f6212','#0e7490','#44403c'"

const DDL = `
CREATE TABLE IF NOT EXISTS kb_spaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  color text NOT NULL CHECK (color IN (${PALETTE})),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS kb_nodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES kb_spaces (id),
  parent_id uuid REFERENCES kb_nodes (id),
  kind text NOT NULL CHECK (kind IN ('page','folder')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  slug text NOT NULL,
  page_type text,
  body_html text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by_sub text NOT NULL,
  updated_by_name text NOT NULL,
  CONSTRAINT kb_nodes_kind_fields CHECK (
    (kind = 'page' AND page_type IS NOT NULL AND page_type IN ('procedimento','tutorial','referencia','comunicado') AND body_html IS NOT NULL)
    OR (kind = 'folder' AND page_type IS NULL AND body_html IS NULL)
  ),
  search_vector tsvector GENERATED ALWAYS AS (
    to_tsvector('portuguese'::regconfig,
      title || ' ' || regexp_replace(coalesce(body_html, ''), '<[^>]+>', ' ', 'g'))
  ) STORED
);

CREATE UNIQUE INDEX IF NOT EXISTS kb_nodes_sibling_slug
  ON kb_nodes (space_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), slug);
CREATE INDEX IF NOT EXISTS kb_nodes_search_vector ON kb_nodes USING gin (search_vector);

CREATE TABLE IF NOT EXISTS kb_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  node_id uuid NOT NULL REFERENCES kb_nodes (id) ON DELETE CASCADE,
  body_html text NOT NULL,
  editor_sub text NOT NULL,
  editor_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kb_revisions_node_id ON kb_revisions (node_id);

CREATE TABLE IF NOT EXISTS kb_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  node_id uuid NOT NULL REFERENCES kb_nodes (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('image','attachment')),
  byte_size integer NOT NULL,
  original_name text NOT NULL,
  detected_type text NOT NULL,
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kb_files_node_id ON kb_files (node_id);

CREATE TABLE IF NOT EXISTS kb_space_members (
  space_id uuid NOT NULL REFERENCES kb_spaces (id) ON DELETE CASCADE,
  user_id text NOT NULL,
  can_edit boolean NOT NULL DEFAULT false,
  PRIMARY KEY (space_id, user_id)
);

INSERT INTO kb_spaces (key, name, color, description)
VALUES ('home', 'Home', '#1d4ed8', '') ON CONFLICT (key) DO NOTHING;
`

export async function applySchema(sql: SQL): Promise<void> {
  await sql.begin(async (tx) => {
    await tx.unsafe(DDL)
  })
}
