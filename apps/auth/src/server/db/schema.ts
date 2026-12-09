import { SQL } from 'bun'

const DDL = `
CREATE TABLE IF NOT EXISTS setores (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9-]{1,30}$' AND key NOT IN ('geral','home')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  login text NOT NULL UNIQUE,
  name text NOT NULL,
  setor_key text NOT NULL REFERENCES setores (key),
  papel text NOT NULL CHECK (papel IN ('leitor','editor')),
  is_admin boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  password_hash text NOT NULL,
  must_change_password boolean NOT NULL DEFAULT true,
  failed_logins int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_user_id ON sessions (user_id);

INSERT INTO setores (key, name) VALUES
  ('almoxarifado', 'Almoxarifado'),
  ('financeiro', 'Financeiro'),
  ('ti', 'TI')
ON CONFLICT (key) DO NOTHING;
`

export async function applySchema(sql: SQL): Promise<void> {
  await sql.begin(async (tx) => {
    await tx.unsafe(DDL)
  })
}

export async function openDatabase(databaseUrl: string): Promise<SQL> {
  const sql = new SQL(databaseUrl)
  await applySchema(sql)
  return sql
}
