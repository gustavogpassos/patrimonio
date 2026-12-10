import type { SQL } from 'bun'

export type AdminUser = {
  id: string
  login: string
  name: string
  setorKey: string
  papel: string
  isAdmin: boolean
  active: boolean
  mustChangePassword: boolean
}

// Never selects password_hash, failed_logins or locked_until.
const COLS = `id, login, name, setor_key AS "setorKey", papel, is_admin AS "isAdmin", active,
  must_change_password AS "mustChangePassword"`

export const listUsers = (sql: SQL): Promise<AdminUser[]> =>
  sql.unsafe(`SELECT ${COLS} FROM users ORDER BY name, login`)

export async function getUser(sql: SQL, id: string): Promise<AdminUser | null> {
  const [u] = await sql.unsafe(`SELECT ${COLS} FROM users WHERE id = $1`, [id])
  return u ?? null
}

export const setorExists = async (sql: SQL, key: string): Promise<boolean> =>
  (await sql`SELECT 1 FROM setores WHERE key = ${key}`).length > 0

// null when the login is taken.
export async function createUser(
  sql: SQL,
  u: { login: string; name: string; setorKey: string; papel: string; isAdmin: boolean },
  passwordHash: string,
): Promise<AdminUser | null> {
  const [row] = await sql`INSERT INTO users (login, name, setor_key, papel, is_admin, password_hash)
    VALUES (${u.login}, ${u.name}, ${u.setorKey}, ${u.papel}, ${u.isAdmin}, ${passwordHash})
    ON CONFLICT (login) DO NOTHING RETURNING id`
  return row ? getUser(sql, row.id) : null
}

export type UserPatch = { name?: string; setorKey?: string; papel?: string; isAdmin?: boolean; active?: boolean }

export async function updateUser(sql: SQL, id: string, p: UserPatch): Promise<void> {
  await sql`UPDATE users SET
    name = COALESCE(${p.name ?? null}, name),
    setor_key = COALESCE(${p.setorKey ?? null}, setor_key),
    papel = COALESCE(${p.papel ?? null}, papel),
    is_admin = COALESCE(${p.isAdmin ?? null}::boolean, is_admin),
    active = COALESCE(${p.active ?? null}::boolean, active),
    failed_logins = CASE WHEN ${p.active === true}::boolean THEN 0 ELSE failed_logins END,
    locked_until = CASE WHEN ${p.active === true}::boolean THEN NULL ELSE locked_until END,
    updated_at = now()
    WHERE id = ${id}`
}

// Also the way out of a stuck lock.
export async function setTemporaryPassword(sql: SQL, id: string, passwordHash: string): Promise<void> {
  await sql`UPDATE users SET password_hash = ${passwordHash}, must_change_password = true,
    failed_logins = 0, locked_until = NULL, updated_at = now() WHERE id = ${id}`
}

export const directory = (sql: SQL) => sql`SELECT id, login, name, active FROM users ORDER BY name, login`

export const listSetores = (sql: SQL) => sql`
  SELECT s.key, s.name, count(u.id)::int AS users
  FROM setores s LEFT JOIN users u ON u.setor_key = s.key GROUP BY s.key ORDER BY s.name`

export async function createSetor(sql: SQL, key: string, name: string): Promise<boolean> {
  return (await sql`INSERT INTO setores (key, name) VALUES (${key}, ${name}) ON CONFLICT (key) DO NOTHING RETURNING key`).length > 0
}

export async function renameSetor(sql: SQL, key: string, name: string) {
  const [s] = await sql`UPDATE setores SET name = ${name} WHERE key = ${key} RETURNING key, name`
  return s ?? null
}

export async function deleteSetor(sql: SQL, key: string): Promise<'ok' | 'inexistente' | 'em-uso'> {
  const gone = await sql`DELETE FROM setores WHERE key = ${key}
    AND NOT EXISTS (SELECT 1 FROM users WHERE setor_key = ${key}) RETURNING key`
  if (gone.length) return 'ok'
  return (await setorExists(sql, key)) ? 'em-uso' : 'inexistente'
}
