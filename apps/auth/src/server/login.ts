import type { SQL } from 'bun'

export const LOCK_AFTER = 5
export const LOCK_SECONDS = 900

export const normalizeLogin = (raw: string): string => raw.trim().toLowerCase()

// Same-origin path only; anything else falls back to the launcher.
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || /[\\\u0000-\u001f]/.test(raw)) return '/'
  return raw
}

let dummyHash: Promise<string> | undefined

export async function attemptLogin(
  sql: SQL,
  login: string,
  password: string,
  now: number,
): Promise<
  | { ok: true; userId: string; mustChangePassword: boolean }
  | { ok: false; error: 'credenciais-invalidas' | 'bloqueado' }
> {
  const [u] = await sql`
    SELECT id, password_hash, active, must_change_password, coalesce(locked_until > to_timestamp(${now}), false) AS locked
    FROM users WHERE login = ${normalizeLogin(login)}`
  if (!u || !u.active) {
    // Same work as a real check so timing does not reveal which logins exist.
    await Bun.password.verify(password, await (dummyHash ??= Bun.password.hash('dummy-password')))
    return { ok: false, error: 'credenciais-invalidas' }
  }
  const good = await Bun.password.verify(password, u.password_hash)
  if (u.locked) return { ok: false, error: 'bloqueado' }
  if (!good) {
    await sql`UPDATE users SET
      locked_until = CASE WHEN failed_logins + 1 >= ${LOCK_AFTER} THEN to_timestamp(${now + LOCK_SECONDS}) ELSE locked_until END,
      failed_logins = CASE WHEN failed_logins + 1 >= ${LOCK_AFTER} THEN 0 ELSE failed_logins + 1 END
      WHERE id = ${u.id}`
    return { ok: false, error: 'credenciais-invalidas' }
  }
  await sql`UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ${u.id}`
  return { ok: true, userId: u.id, mustChangePassword: u.must_change_password }
}
