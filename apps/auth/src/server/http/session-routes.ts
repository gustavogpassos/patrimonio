import type { SQL } from 'bun'
import { appsFor } from '../groups'
import type { Route } from '../index'
import { attemptLogin, MAX_PASSWORD, safeNext } from '../login'
import {
  createSession,
  deleteSession,
  deleteUserSessions,
  findSession,
  identityHeaders,
  MAX_SECONDS,
  type SessionUser,
} from '../sessions'

const COOKIE = 'intranet_session'
const cookie = (value: string, maxAge: number) => `${COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`
export const fail = (code: string, status: number) => Response.json({ error: code }, { status })

function tokenFrom(req: Request): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === COOKIE) return v.join('=') || null
  }
  return null
}

export async function sessionFromRequest(
  req: Request,
  sql: SQL,
  now: number,
): Promise<{ token: string; user: SessionUser } | null> {
  const token = tokenFrom(req)
  const user = token ? await findSession(sql, token, now) : null
  return token && user ? { token, user } : null
}

async function body(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = await req.json()
    return b && typeof b === 'object' ? (b as Record<string, unknown>) : null
  } catch {
    return null
  }
}

// Session that may use the apps: not waiting for a forced password change.
async function usable(req: Request, sql: SQL, now: number) {
  const s = await sessionFromRequest(req, sql, now)
  return s && !s.user.mustChangePassword ? s : null
}

export const sessionRoutes: Route[] = [
  {
    method: 'POST',
    pattern: '/auth/api/entrar',
    handler: async (req, _url, _params, { sql, now }) => {
      const b = await body(req)
      if (!b || typeof b.login !== 'string' || typeof b.senha !== 'string') return fail('requisicao-invalida', 400)
      const t = now()
      const r = await attemptLogin(sql, b.login, b.senha, t)
      if (!r.ok) return fail(r.error, 401)
      const token = await createSession(sql, r.userId, t)
      const next = safeNext(typeof b.next === 'string' ? b.next : null)
      const res = Response.json({ next: r.mustChangePassword ? `/auth/trocar-senha?next=${encodeURIComponent(next)}` : next })
      res.headers.set('Set-Cookie', cookie(token, MAX_SECONDS))
      return res
    },
  },
  {
    method: 'POST',
    pattern: '/auth/api/trocar-senha',
    handler: async (req, _url, _params, { sql, now }) => {
      const s = await sessionFromRequest(req, sql, now())
      if (!s) return fail('nao-autenticado', 401)
      const b = await body(req)
      if (!b || typeof b.atual !== 'string' || typeof b.nova !== 'string') return fail('requisicao-invalida', 400)
      if (b.atual.length > MAX_PASSWORD) return fail('senha-atual-incorreta', 400)
      const [u] = await sql`SELECT password_hash FROM users WHERE id = ${s.user.id}`
      if (!(await Bun.password.verify(b.atual, u.password_hash))) return fail('senha-atual-incorreta', 400)
      if (b.nova.length < 8) return fail('senha-curta', 400)
      if (b.nova.length > MAX_PASSWORD) return fail('senha-longa', 400)
      if (b.nova === b.atual) return fail('senha-igual', 400)
      await sql`UPDATE users SET password_hash = ${await Bun.password.hash(b.nova)}, must_change_password = false,
        updated_at = now() WHERE id = ${s.user.id}`
      await deleteUserSessions(sql, s.user.id, s.token)
      return new Response(null, { status: 204 })
    },
  },
  {
    method: 'POST',
    pattern: '/auth/api/sair',
    handler: async (req, _url, _params, { sql }) => {
      const token = tokenFrom(req)
      if (token) await deleteSession(sql, token)
      return new Response(null, { status: 302, headers: { Location: '/auth/entrar', 'Set-Cookie': cookie('', 0) } })
    },
  },
  {
    method: 'GET',
    pattern: '/auth/api/check',
    handler: async (req, _url, _params, { sql, now }) => {
      const s = await usable(req, sql, now())
      return new Response(null, { status: s ? 200 : 401, headers: s ? identityHeaders(s.user) : {} })
    },
  },
  {
    method: 'GET',
    pattern: '/auth/api/eu',
    handler: async (req, _url, _params, { sql, now }) => {
      const s = await usable(req, sql, now())
      if (!s) return fail('nao-autenticado', 401)
      const { id, login, name, isAdmin, groups } = s.user
      return Response.json({ id, login, name, admin: isAdmin, apps: appsFor(groups) })
    },
  },
]
