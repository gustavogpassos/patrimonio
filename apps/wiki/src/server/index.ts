import type { SQL } from 'bun'
import { join, resolve, sep } from 'node:path'
import { isRoot } from './access'
import { openDatabase } from './db/migrate'
import { fail, HttpError, json, notFound } from './http/respond'
import { matchRoute, type Route } from './http/router'
import { filesRoutes } from './http/files'
import { nodesRoutes } from './http/nodes'
import { readRoutes } from './http/read'
import { spacesRoutes } from './http/spaces'
import { actorFromHeaders } from './actor'
import { fetchDirectory } from './directory'
import { memberGroups } from './members'

export type Deps = {
  sql: SQL
  authUrl?: string // auth service; used by the directory lookup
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
      const { id, login, name, groups } = c.actor
      return json({ id, login, name, root: isRoot(groups) })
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

export function createHandler(deps: Deps): (req: Request) => Promise<Response> {
  const log = deps.log ?? console.log

  // `seen.pattern` is set as soon as a route matches, so errors still log the route model.
  async function dispatch(req: Request, url: URL, seen: { pattern: string }): Promise<Response> {
    if (req.method === 'GET' && url.pathname === '/wiki/api/health') {
      seen.pattern = '/wiki/api/health'
      return json({})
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

    const actor = actorFromHeaders(req.headers)
    if (!actor) return fail('nao-autenticado', 401)
    if (!actor.groups.includes('wiki')) return fail('proibido', 403)
    const merged = { ...actor, groups: [...new Set([...actor.groups, ...(await memberGroups(deps.sql, actor.id))])] }
    const directory = () =>
      fetchDirectory(deps.authUrl ?? 'http://auth:8790', deps.fetch).catch(() => {
        throw new HttpError('diretorio-indisponivel', 502)
      })
    return hit.route.handler({ sql: deps.sql, actor: merged, req, url, params: hit.params, directory })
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
      authUrl: process.env.AUTH_URL ?? 'http://auth:8790',
    }) })
  console.log(`Wiki ouvindo em http://0.0.0.0:${port}`)
}
