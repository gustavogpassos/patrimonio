import type { SQL } from 'bun'
import { createHash, randomBytes } from 'node:crypto'
import { groupsFor, type Papel } from './groups'

export const IDLE_SECONDS = 3600
export const MAX_SECONDS = 36000
export const TOUCH_SECONDS = 60

export type SessionUser = {
  id: string
  login: string
  name: string
  setorKey: string
  papel: Papel
  isAdmin: boolean
  mustChangePassword: boolean
  groups: string[]
}

export const sessionAlive = (s: { createdAt: number; lastSeenAt: number }, now: number): boolean =>
  now < s.createdAt + MAX_SECONDS && now < s.lastSeenAt + IDLE_SECONDS

export const needsTouch = (lastSeenAt: number, now: number): boolean => now - lastSeenAt >= TOUCH_SECONDS

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')

export const identityHeaders = (u: SessionUser): Record<string, string> => ({
  'X-User-Id': u.id,
  'X-User-Login': u.login,
  'X-User-Name': encodeURIComponent(u.name),
  'X-User-Groups': u.groups.join(','),
})

export async function createSession(sql: SQL, userId: string, now: number): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  await sql`INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at)
    VALUES (${hashToken(token)}, ${userId}, to_timestamp(${now}), to_timestamp(${now}))`
  return token
}

export async function findSession(sql: SQL, token: string, now: number): Promise<SessionUser | null> {
  const hash = hashToken(token)
  const [row] = await sql`
    SELECT extract(epoch FROM s.created_at)::float8 AS created, extract(epoch FROM s.last_seen_at)::float8 AS seen,
           u.id, u.login, u.name, u.setor_key, u.papel, u.is_admin, u.active, u.must_change_password
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ${hash}`
  if (!row) return null
  if (!sessionAlive({ createdAt: Number(row.created), lastSeenAt: Number(row.seen) }, now)) {
    await sql`DELETE FROM sessions WHERE token_hash = ${hash}`
    return null
  }
  if (!row.active) return null
  if (needsTouch(Number(row.seen), now))
    await sql`UPDATE sessions SET last_seen_at = to_timestamp(${now}) WHERE token_hash = ${hash}`
  const setores = await sql`SELECT key FROM setores`
  const user = { setorKey: row.setor_key as string, papel: row.papel as Papel, isAdmin: row.is_admin as boolean }
  return {
    id: row.id,
    login: row.login,
    name: row.name,
    ...user,
    mustChangePassword: row.must_change_password,
    groups: groupsFor(user, setores.map((s: { key: string }) => s.key)),
  }
}

export async function deleteSession(sql: SQL, token: string): Promise<void> {
  await sql`DELETE FROM sessions WHERE token_hash = ${hashToken(token)}`
}

export async function deleteUserSessions(sql: SQL, userId: string, keepToken?: string): Promise<void> {
  await sql`DELETE FROM sessions WHERE user_id = ${userId} AND token_hash <> ${keepToken ? hashToken(keepToken) : ''}`
}
