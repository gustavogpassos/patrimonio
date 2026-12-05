import type { SQL } from 'bun'
import { createHandler } from '../index'
import { seal, type SessionActor } from '../session'

export const NOW = 1_000_000
export const ORIGIN = 'http://localhost'

process.env.SESSION_SECRET ??= Buffer.alloc(32, 7).toString('base64')

export const ENV = {
  INTRANET_IP: '10.0.0.5',
  AUTHENTIK_ISSUER: 'http://authentik:9000/authentik/application/o/wiki/',
  WIKI_OIDC_SECRET: 'oidc-secret',
}

export function makeHandler(sql: SQL = {} as SQL, fetchFn?: typeof fetch) {
  return createHandler({ sql, env: ENV, fetch: fetchFn, now: () => NOW, log: () => {} })
}

export function cookieFor(groups: string[], sub = 'u1'): string {
  const actor: SessionActor = { sub, email: `${sub}@x.test`, name: `Nome ${sub}`, groups }
  return `wiki_session=${seal(actor, NOW)}`
}

export function call(
  handler: (req: Request) => Promise<Response>,
  method: string,
  path: string,
  opts: { cookie?: string; body?: unknown; rawBody?: string } = {},
) {
  const headers: Record<string, string> = {}
  if (opts.cookie) headers.cookie = opts.cookie
  const body = opts.rawBody ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body))
  if (body !== undefined) headers['content-type'] = 'application/json'
  return handler(new Request(ORIGIN + path, { method, headers, body, redirect: 'manual' }))
}

export const CSP =
  "default-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"

export function expectSecurityHeaders(res: Response) {
  const h = res.headers
  const got = {
    cache: h.get('cache-control'),
    nosniff: h.get('x-content-type-options'),
    referrer: h.get('referrer-policy'),
    frame: h.get('x-frame-options'),
    csp: h.get('content-security-policy'),
  }
  return got
}
