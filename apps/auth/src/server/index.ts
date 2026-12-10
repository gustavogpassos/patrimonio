import type { SQL } from 'bun'
import { join, resolve, sep } from 'node:path'
import { bootstrapAdmin } from './db/bootstrap'
import { openDatabase } from './db/schema'
import { adminRoutes } from './http/admin-routes'
import { sessionRoutes } from './http/session-routes'

export type Deps = {
  sql: SQL
  now?: () => number // unix seconds
  log?: (line: string) => void
  distDir?: string // built front end; default `dist` next to the app
}

export class HttpError extends Error {
  code: string
  status: number
  constructor(code: string, status: number) {
    super(code)
    this.code = code
    this.status = status
  }
}

export type Ctx = { sql: SQL; now: () => number }
export type Route = {
  method: string
  pattern: string
  handler: (req: Request, url: URL, params: Record<string, string>, ctx: Ctx) => Response | Promise<Response>
}

const json = (data: unknown, status = 200) => Response.json(data, { status })
const fail = (code: string, status: number) => json({ error: code }, status)

// Later tasks: add their routes here.
const routes: Route[] = [{ method: 'GET', pattern: '/auth/api/health', handler: () => json({}) }, ...sessionRoutes, ...adminRoutes]

export function matchRoute(
  list: Route[],
  method: string,
  path: string,
): { route: Route; params: Record<string, string> } | null {
  const parts = path.split('/')
  for (const route of list) {
    if (route.method !== method) continue
    const pat = route.pattern.split('/')
    if (pat.length !== parts.length) continue
    const params: Record<string, string> = {}
    let ok = true
    for (const [i, seg] of pat.entries()) {
      if (seg.startsWith(':')) {
        try {
          params[seg.slice(1)] = decodeURIComponent(parts[i]!)
        } catch {
          ok = false
        }
        if (parts[i] === '') ok = false
      } else if (seg !== parts[i]) ok = false
      if (!ok) break
    }
    if (ok) return { route, params }
  }
  return null
}

const DEFAULT_DIST = join(import.meta.dir, '..', '..', 'dist')
const notFound = () => fail('nao-encontrado', 404)
const isShellPage = (p: string) => ['/', '/auth/entrar', '/auth/trocar-senha', '/auth/admin'].includes(p) || p.startsWith('/auth/admin/')

// GET only: the SPA shell for its pages, else a file inside distDir (never outside it), else 404.
async function serveStatic(pathname: string, distDir: string): Promise<Response> {
  const root = resolve(distDir)
  const index = Bun.file(join(root, 'index.html'))
  if (isShellPage(pathname)) return (await index.exists()) ? new Response(index) : notFound()
  if (!pathname.startsWith('/auth/') || pathname.startsWith('/auth/api/')) return notFound()
  let rel: string
  try {
    rel = decodeURIComponent(pathname.slice('/auth/'.length))
  } catch {
    return notFound()
  }
  const target = resolve(root, rel)
  if (rel === '' || rel.includes('\0') || rel.includes('\\') || !target.startsWith(root + sep)) return notFound()
  const file = Bun.file(target)
  if (!(await file.exists())) return notFound()
  const res = new Response(file)
  // The shared top bar is loaded by every app: always revalidate.
  if (rel === 'barra.js' || rel === 'barra.css') res.headers.set('Cache-Control', 'no-cache')
  return res
}

const SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
}

export function createHandler(deps: Deps): (req: Request) => Promise<Response> {
  const log = deps.log ?? console.log
  const ctx: Ctx = { sql: deps.sql, now: deps.now ?? (() => Math.floor(Date.now() / 1000)) }

  return async (req) => {
    let pattern = 'unmatched'
    let res: Response
    try {
      const url = new URL(req.url)
      const hit = matchRoute(routes, req.method, url.pathname)
      if (hit) {
        pattern = hit.route.pattern
        res = await hit.route.handler(req, url, hit.params, ctx)
      } else if (req.method === 'GET') {
        pattern = 'static'
        res = await serveStatic(url.pathname, deps.distDir ?? DEFAULT_DIST)
      } else res = notFound()
    } catch (e) {
      // Unexpected errors: empty body to the client; message and stack (never the request) to the log.
      res = e instanceof HttpError ? fail(e.code, e.status) : json({}, 500)
      if (!(e instanceof HttpError)) log(`error ${e instanceof Error ? `${e.message}\n${e.stack}` : String(e)}`)
    }
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!res.headers.has(k)) res.headers.set(k, v)
    log(`${req.method} ${pattern} ${res.status}`)
    return res
  }
}

if (import.meta.main) {
  const sql = await openDatabase(process.env.DATABASE_URL!)
  console.log(`admin bootstrap: ${await bootstrapAdmin(sql, process.env.AUTH_ADMIN_PASSWORD)}`)
  // Sessions past either limit (10 h absolute, 1 h idle).
  await sql`DELETE FROM sessions WHERE created_at < now() - interval '36000 seconds' OR last_seen_at < now() - interval '3600 seconds'`
  const port = Number(process.env.PORT ?? 8790)
  Bun.serve({ hostname: '0.0.0.0', port, fetch: createHandler({ sql }) })
  console.log(`Auth ouvindo em http://0.0.0.0:${port}`)
}
