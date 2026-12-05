import type { SQL } from 'bun'
import type { SessionActor } from '../session'

export type Ctx = {
  sql: SQL
  actor: SessionActor
  req: Request
  url: URL
  params: Record<string, string>
}

type Result = Response | Promise<Response>

// Authenticated route: the middleware already checked the cookie and the "wiki" group.
export type Route = { method: string; pattern: string; handler: (c: Ctx) => Result }
// Public route (only /wiki/api/auth/*): no session required.
export type PublicRoute = { method: string; pattern: string; handler: (req: Request, url: URL) => Result }

export function matchRoute<R extends { method: string; pattern: string }>(
  routes: R[],
  method: string,
  path: string,
): { route: R; params: Record<string, string> } | null {
  const parts = path.split('/')
  for (const route of routes) {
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
