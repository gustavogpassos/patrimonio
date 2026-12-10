import type { SQL } from 'bun'
import { createHandler } from '../index'

export const NOW = 1_000_000
export const ORIGIN = 'http://localhost'

// Stub sql with no memberships; other queries go to `inner` (default: throw, "must not be touched").
export function noMembersSql(inner: (...a: unknown[]) => unknown = () => { throw new Error('sql touched') }): SQL {
  return ((strings: TemplateStringsArray, ...a: unknown[]) =>
    strings.join('?').includes('kb_space_members') ? Promise.resolve([]) : inner(strings, ...a)) as unknown as SQL
}

export function makeHandler(sql: SQL = noMembersSql(), fetchFn?: typeof fetch) {
  return createHandler({ sql, fetch: fetchFn, now: () => NOW, log: () => {} })
}

export function headersFor(groups: string[], id = 'u1'): Record<string, string> {
  return {
    'X-User-Id': id,
    'X-User-Login': id,
    'X-User-Name': encodeURIComponent(`Nome ${id}`),
    'X-User-Groups': groups.join(','),
  }
}

export function call(
  handler: (req: Request) => Promise<Response>,
  method: string,
  path: string,
  opts: { headers?: Record<string, string>; body?: unknown; rawBody?: string } = {},
) {
  const headers: Record<string, string> = { ...opts.headers }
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
