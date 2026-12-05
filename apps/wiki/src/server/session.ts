import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

const SESSION_TTL = 900
const AUX_TTL = 300
const AUD = 'wiki'

export type SessionActor = {
  sub: string
  email: string
  name: string
  groups: string[]
}

function getSessionKey(): Buffer {
  const raw = process.env.SESSION_SECRET
  if (!raw) throw new Error('SESSION_SECRET ausente')
  const key = Buffer.from(raw, 'base64')
  if (key.length !== 32) throw new Error('SESSION_SECRET inválido')
  return key
}

export function sessionSecretValid(): boolean {
  try {
    getSessionKey()
    return true
  } catch {
    return false
  }
}

const b64 = (buf: Buffer) => buf.toString('base64url')

export function seal(actor: SessionActor, now: number): string {
  const iv = randomBytes(12)
  const payload = JSON.stringify({
    aud: AUD,
    sub: actor.sub,
    email: actor.email,
    name: actor.name,
    groups: actor.groups,
    exp: now + SESSION_TTL,
  })
  const cipher = createCipheriv('aes-256-gcm', getSessionKey(), iv)
  const enc = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()])
  return b64(Buffer.concat([iv, enc, cipher.getAuthTag()]))
}

export function open(token: string, now: number): SessionActor | null {
  try {
    const buf = Buffer.from(token, 'base64url')
    if (buf.length < 12 + 16) return null
    const decipher = createDecipheriv('aes-256-gcm', getSessionKey(), buf.subarray(0, 12))
    decipher.setAuthTag(buf.subarray(buf.length - 16))
    const plain = Buffer.concat([
      decipher.update(buf.subarray(12, buf.length - 16)),
      decipher.final(),
    ]).toString('utf8')
    const p = JSON.parse(plain) as Record<string, unknown>
    if (p.aud !== AUD) return null
    if (typeof p.exp !== 'number' || now >= p.exp) return null
    if (typeof p.sub !== 'string' || typeof p.email !== 'string' || typeof p.name !== 'string') return null
    if (!Array.isArray(p.groups) || !p.groups.every((g) => typeof g === 'string')) return null
    return { sub: p.sub, email: p.email, name: p.name, groups: p.groups as string[] }
  } catch {
    return null
  }
}

const COOKIE_FLAGS = 'HttpOnly; Path=/wiki; SameSite=Lax'

export function sessionCookie(token: string): string {
  return `wiki_session=${token}; ${COOKIE_FLAGS}; Max-Age=${SESSION_TTL}`
}

export function clearSessionCookie(): string {
  return `wiki_session=; ${COOKIE_FLAGS}; Max-Age=0`
}

export function auxCookie(name: string, value: string): string {
  return `${name}=${value}; ${COOKIE_FLAGS}; Max-Age=${AUX_TTL}`
}

export function clearAuxCookie(name: string): string {
  return `${name}=; ${COOKIE_FLAGS}; Max-Age=0`
}

export const AUTHENTIK_LOGOUT_PATH = '/authentik/if/flow/default-invalidation-flow/'

function expiredCookie(name: string, path: string): string {
  return `${name}=; HttpOnly; Path=${path}; SameSite=Lax; Max-Age=0`
}

// Must stay identical in apps/wiki, apps/chamados and apps/patrimonio (spec section 11).
export function logoutCookies(): string[] {
  return [
    expiredCookie('patrimonio_session', '/patrimonio'),
    expiredCookie('patrimonio_next', '/patrimonio'),
    expiredCookie('patrimonio_pkce', '/patrimonio'),
    expiredCookie('patrimonio_state', '/patrimonio'),
    expiredCookie('chamados_session', '/chamados'),
    expiredCookie('chamados_next', '/chamados'),
    expiredCookie('chamados_pkce', '/chamados'),
    expiredCookie('chamados_state', '/chamados'),
    expiredCookie('wiki_session', '/wiki'),
    expiredCookie('wiki_next', '/wiki'),
    expiredCookie('wiki_pkce', '/wiki'),
    expiredCookie('wiki_state', '/wiki'),
    expiredCookie('jwt', '/'),
  ]
}

export function safeNext(value: string | null | undefined): string {
  if (value == null || value === '') return '/'
  if (!/^\/[A-Za-z0-9._~/-]*$/.test(value)) return '/'
  if (value.startsWith('//') || value.includes('..')) return '/'
  return value
}

export function createPkce(): { verifier: string; challenge: string; method: 'S256' } {
  const verifier = b64(randomBytes(32))
  const challenge = b64(createHash('sha256').update(verifier).digest())
  return { verifier, challenge, method: 'S256' }
}

export function oauthEndpoint(
  issuer: string,
  endpoint: 'authorize' | 'token' | 'userinfo',
  origin?: string,
): URL {
  const issuerUrl = new URL(issuer)
  const path = issuerUrl.pathname.endsWith('/') ? issuerUrl.pathname : `${issuerUrl.pathname}/`
  const marker = '/application/o/'
  const at = path.indexOf(marker)
  const root = at === -1 ? path : path.slice(0, at + marker.length)
  return new URL(`${root}${endpoint}/`, origin ?? issuerUrl.origin)
}

export function authorizationUrl(params: {
  issuer: string
  browserOrigin: string
  redirectUri: string
  state: string
  codeChallenge: string
}): string {
  const url = oauthEndpoint(params.issuer, 'authorize', params.browserOrigin)
  url.searchParams.set('client_id', 'wiki')
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', 'openid profile email groups')
  url.searchParams.set('redirect_uri', params.redirectUri)
  url.searchParams.set('state', params.state)
  url.searchParams.set('code_challenge', params.codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  return url.toString()
}

export function readIdToken(idToken: string): SessionActor | null {
  const parts = idToken.split('.')
  if (parts.length < 2) return null
  try {
    const c = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as Record<string, unknown>
    if (typeof c.sub !== 'string') return null
    const email = typeof c.email === 'string' ? c.email : ''
    const name = [c.name, c.preferred_username, c.email, c.sub].find(
      (v): v is string => typeof v === 'string' && v !== '',
    )!
    const groups = Array.isArray(c.groups)
      ? c.groups.filter((g): g is string => typeof g === 'string')
      : []
    return { sub: c.sub, email, name: name.slice(0, 200), groups }
  } catch {
    return null
  }
}

export function randomState(): string {
  return b64(randomBytes(16))
}
