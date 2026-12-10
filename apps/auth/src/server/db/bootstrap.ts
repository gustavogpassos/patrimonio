import type { SQL } from 'bun'

// First start only: create the `admin` user when the users table is empty.
export async function bootstrapAdmin(sql: SQL, password: string | undefined): Promise<'created' | 'skipped'> {
  if (!password) return 'skipped'
  const hash = await Bun.password.hash(password)
  // Single statement, so two instances starting together cannot both insert (login is unique).
  const rows = await sql`
    INSERT INTO users (login, name, setor_key, papel, is_admin, must_change_password, password_hash)
    SELECT 'admin', 'Administrador', 'ti', 'editor', true, false, ${hash}
    WHERE NOT EXISTS (SELECT 1 FROM users)
    ON CONFLICT (login) DO NOTHING
    RETURNING id`
  return rows.length ? 'created' : 'skipped'
}
