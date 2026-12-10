import type { SQL } from 'bun'

export const LOCK_AFTER = 5
export const LOCK_SECONDS = 900
export const MAX_PASSWORD = 256 // longer is never hashed or verified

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
    SELECT id, password_hash, active, must_change_password
    FROM users WHERE login = ${normalizeLogin(login)}`
  if (!u || !u.active) {
    // Same work as a real check so timing does not reveal which logins exist.
    await Bun.password.verify(password.slice(0, MAX_PASSWORD), await (dummyHash ??= Bun.password.hash('dummy-password')))
    return { ok: false, error: 'credenciais-invalidas' }
  }
  // Claim an attempt atomically before the slow verify, so parallel guesses cannot all
  // slip past a lock that is set only after they started. At most LOCK_AFTER attempts
  // can be in flight or failed per lock window.
  const [claim] = await sql`UPDATE users SET failed_logins = failed_logins + 1
    WHERE id = ${u.id} AND failed_logins < ${LOCK_AFTER} AND (locked_until IS NULL OR locked_until <= to_timestamp(${now}))
    RETURNING failed_logins AS n`
  if (!claim) return { ok: false, error: 'bloqueado' }
  const good = password.length <= MAX_PASSWORD && (await Bun.password.verify(password, u.password_hash))
  if (!good) {
    if (claim.n >= LOCK_AFTER)
      await sql`UPDATE users SET failed_logins = 0, locked_until = to_timestamp(${now + LOCK_SECONDS}) WHERE id = ${u.id}`
    return { ok: false, error: 'credenciais-invalidas' }
  }
  // Never erase a lock that a concurrent failure just set.
  const ok = await sql`UPDATE users SET failed_logins = 0, locked_until = NULL
    WHERE id = ${u.id} AND (locked_until IS NULL OR locked_until <= to_timestamp(${now})) RETURNING id`
  if (!ok.length) return { ok: false, error: 'bloqueado' }
  return { ok: true, userId: u.id, mustChangePassword: u.must_change_password }
}
