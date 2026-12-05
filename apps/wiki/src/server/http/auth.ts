import {
  AUTHENTIK_LOGOUT_PATH,
  auxCookie,
  authorizationUrl,
  clearAuxCookie,
  createPkce,
  logoutCookies,
  oauthEndpoint,
  randomState,
  readIdToken,
  safeNext,
  seal,
  sessionCookie,
  verifyIdToken,
} from '../session'
import { fail } from './respond'
import type { PublicRoute } from './router'

export type AuthEnv = { INTRANET_IP?: string; AUTHENTIK_ISSUER?: string; WIKI_OIDC_SECRET?: string }

export const DEFAULT_ISSUER = 'http://authentik:9000/authentik/application/o/wiki/'

function cookieValue(header: string | null, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const t = part.trim()
    const eq = t.indexOf('=')
    if (eq !== -1 && t.slice(0, eq) === name) return t.slice(eq + 1)
  }
  return undefined
}

export function authRoutes(deps: { env: AuthEnv; fetch: typeof fetch; now: () => number }): PublicRoute[] {
  const { env } = deps
  const issuer = env.AUTHENTIK_ISSUER ?? DEFAULT_ISSUER
  // Misconfiguration is a server bug, not a client error: surfaces as 500 {}.
  const ip = () => {
    if (!env.INTRANET_IP) throw new Error('INTRANET_IP ausente')
    return env.INTRANET_IP
  }
  const redirectUri = () => `http://${ip()}/wiki/api/auth/callback`
  const denied = () => fail('nao-autenticado', 401)

  return [
    {
      method: 'GET',
      pattern: '/wiki/api/auth/login',
      handler: (_req, url) => {
        const pkce = createPkce()
        const state = randomState()
        const location = authorizationUrl({
          issuer,
          browserOrigin: `http://${ip()}`,
          redirectUri: redirectUri(),
          state,
          codeChallenge: pkce.challenge,
        })
        const headers = new Headers({ Location: location })
        headers.append('Set-Cookie', auxCookie('wiki_next', safeNext(url.searchParams.get('next'))))
        headers.append('Set-Cookie', auxCookie('wiki_pkce', pkce.verifier))
        headers.append('Set-Cookie', auxCookie('wiki_state', state))
        return new Response(null, { status: 302, headers })
      },
    },
    {
      method: 'GET',
      pattern: '/wiki/api/auth/callback',
      handler: async (req, url) => {
        const cookies = req.headers.get('cookie')
        const savedState = cookieValue(cookies, 'wiki_state')
        const verifier = cookieValue(cookies, 'wiki_pkce')
        const state = url.searchParams.get('state')
        const code = url.searchParams.get('code')
        if (!state || !code || !savedState || !verifier || state !== savedState) return denied()
        if (!env.WIKI_OIDC_SECRET) throw new Error('WIKI_OIDC_SECRET ausente')

        let idToken: unknown
        try {
          const res = await deps.fetch(oauthEndpoint(issuer, 'token').toString(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              grant_type: 'authorization_code',
              code,
              redirect_uri: redirectUri(),
              client_id: 'wiki',
              client_secret: env.WIKI_OIDC_SECRET,
              code_verifier: verifier,
            }),
          })
          if (!res.ok) return denied()
          idToken = ((await res.json()) as { id_token?: unknown }).id_token
        } catch {
          return denied()
        }
        const actor =
          typeof idToken === 'string' &&
          (await verifyIdToken(idToken, { issuer, clientId: 'wiki', now: deps.now(), fetch: deps.fetch }))
            ? readIdToken(idToken)
            : null
        if (!actor) return denied()

        const next = safeNext(cookieValue(cookies, 'wiki_next'))
        const headers = new Headers({ Location: next === '/' ? '/wiki/home' : `/wiki${next}` })
        headers.append('Set-Cookie', sessionCookie(seal(actor, deps.now())))
        for (const name of ['wiki_next', 'wiki_pkce', 'wiki_state']) {
          headers.append('Set-Cookie', clearAuxCookie(name))
        }
        return new Response(null, { status: 302, headers })
      },
    },
    {
      method: 'POST',
      pattern: '/wiki/api/auth/logout',
      handler: () => {
        const headers = new Headers({ Location: AUTHENTIK_LOGOUT_PATH })
        for (const c of logoutCookies()) headers.append('Set-Cookie', c)
        return new Response(null, { status: 302, headers })
      },
    },
  ]
}
