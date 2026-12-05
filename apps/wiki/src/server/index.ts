import type { SQL } from 'bun'
import { join, resolve, sep } from 'node:path'
import { isRoot } from './access'
import { openDatabase } from './db/migrate'
import { authRoutes, type AuthEnv } from './http/auth'
import { fail, HttpError, json, notFound } from './http/respond'
import { matchRoute, type Route } from './http/router'
import { filesRoutes } from './http/files'
import { nodesRoutes } from './http/nodes'
import { readRoutes } from './http/read'
import { spacesRoutes } from './http/spaces'
import { open } from './session'

export type Deps = {
  sql: SQL
  env: AuthEnv
  fetch?: typeof fetch
  now?: () => number // unix seconds
  log?: (line: string) => void
  distDir?: string // built front end; default `dist` next to the app
}

// Later tasks: add their route arrays here.
const routes: Route[] = [
  {
    method: 'GET',
    pattern: '/wiki/api/session',
    handler: (c) => {
      const { sub, email, name, groups } = c.actor
      return json({ sub, email, name, root: isRoot(groups) })
    },
  },
  ...spacesRoutes,
  ...nodesRoutes,
  ...filesRoutes,
  ...readRoutes,
]

const SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
}

const DEFAULT_DIST = join(import.meta.dir, '..', '..', 'dist')

// GET under /wiki/ (not /wiki/api/): redirect the root, serve a file inside distDir, else the SPA shell.
async function serveStatic(pathname: string, distDir: string): Promise<Response> {
  if (pathname === '/wiki' || pathname === '/wiki/') return new Response(null, { status: 302, headers: { Location: '/wiki/home' } })
  let rel: string
  try {
    rel = decodeURIComponent(pathname.slice('/wiki/'.length))
  } catch {
    rel = ''
  }
  const root = resolve(distDir)
  const target = resolve(root, rel)
  if (rel !== '' && !rel.includes('\0') && !rel.includes('\\') && target.startsWith(root + sep)) {
    const file = Bun.file(target)
    if (await file.exists()) return new Response(file)
  }
  const index = Bun.file(join(root, 'index.html'))
  return (await index.exists()) ? new Response(index) : notFound()
}

function sessionCookie(req: Request): string | undefined {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const t = part.trim()
    if (t.startsWith('wiki_session=')) return t.slice('wiki_session='.length)
  }
  return undefined
}

export function createHandler(deps: Deps): (req: Request) => Promise<Response> {
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000))
  const log = deps.log ?? console.log
  const publicRoutes = authRoutes({ env: deps.env, fetch: deps.fetch ?? fetch, now })

  // `seen.pattern` is set as soon as a route matches, so errors still log the route model.
  async function dispatch(req: Request, url: URL, seen: { pattern: string }): Promise<Response> {
    const pub = matchRoute(publicRoutes, req.method, url.pathname)
    if (pub) {
      seen.pattern = pub.route.pattern
      return pub.route.handler(req, url)
    }
    const hit = matchRoute(routes, req.method, url.pathname)
    if (!hit) {
      const p = url.pathname
      if (req.method === 'GET' && (p === '/wiki' || (p.startsWith('/wiki/') && !p.startsWith('/wiki/api/')))) {
        seen.pattern = 'static'
        return serveStatic(p, deps.distDir ?? DEFAULT_DIST)
      }
      return notFound()
    }
    seen.pattern = hit.route.pattern

    const token = sessionCookie(req)
    const actor = token ? open(token, now()) : null
    if (!actor || !actor.groups.includes('wiki')) return fail('nao-autenticado', 401)
    return hit.route.handler({ sql: deps.sql, actor, req, url, params: hit.params })
  }

  return async (req) => {
    const seen = { pattern: 'unmatched' }
    let res: Response
    try {
      res = await dispatch(req, new URL(req.url), seen)
    } catch (e) {
      // Unexpected errors: empty body, no details (spec forbids stack/SQL/constraint names).
      res = e instanceof HttpError ? fail(e.code, e.status) : json({}, 500)
      if (!(e instanceof HttpError)) log('error')
    }
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.headers.set(k, v)
    log(`${req.method} ${seen.pattern} ${res.status}`)
    return res
  }
}

if (import.meta.main) {
  const sql = await openDatabase(process.env.DATABASE_URL!)
  const port = Number(process.env.PORT ?? 8789)
  Bun.serve({ hostname: '0.0.0.0', port, maxRequestBodySize: 12 * 1024 * 1024, fetch: createHandler({
      sql,
      env: {
        INTRANET_IP: process.env.INTRANET_IP,
        AUTHENTIK_ISSUER: process.env.AUTHENTIK_ISSUER,
        WIKI_OIDC_SECRET: process.env.WIKI_OIDC_SECRET,
      },
    }) })
  console.log(`Wiki ouvindo em http://0.0.0.0:${port}`)
}
