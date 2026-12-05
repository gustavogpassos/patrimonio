import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPublicKey,
  randomBytes,
  verify,
  type KeyObject,
} from 'node:crypto'

const SESSION_TTL = 900
const AUX_TTL = 300
const AUD = 'chamados'
const EQUIPMENT_LOOKUP_AUD = 'patrimonio-equipment'
const EQUIPMENT_LOOKUP_TTL = 60

function getSessionKey(): Buffer {
  const raw = process.env.SESSION_SECRET
  if (!raw) {
    throw new Error('SESSION_SECRET ausente')
  }
  const key = Buffer.from(raw, 'base64')
  if (key.length !== 32) {
    throw new Error('SESSION_SECRET inválido')
  }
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

function base64urlEncode(buf: Buffer): string {
  return buf.toString('base64url')
}

function base64urlDecode(str: string): Buffer {
  return Buffer.from(str, 'base64url')
}

export function seal(
  groups: string[],
  sub: string,
  email: string,
  now: number,
): string {
  return encrypt({ aud: AUD, groups, sub, email, exp: now + SESSION_TTL })
}

// Read-only credential for patrimonio's GET /api/equipment (openEquipmentLookup there).
export function sealEquipmentLookup(sub: string, now: number): string {
  return encrypt({ aud: EQUIPMENT_LOOKUP_AUD, sub, exp: now + EQUIPMENT_LOOKUP_TTL })
}

function encrypt(payload: Record<string, unknown>): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', getSessionKey(), iv)
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(payload), 'utf8'),
    cipher.final(),
  ])
  const tag = cipher.getAuthTag()
  return base64urlEncode(Buffer.concat([iv, encrypted, tag]))
}

export function open(
  token: string,
  now: number,
): { groups: string[]; sub: string; email: string } | null {
  try {
    const key = getSessionKey()
    const buf = base64urlDecode(token)
    if (buf.length < 12 + 16) return null
    const iv = buf.subarray(0, 12)
    const tag = buf.subarray(buf.length - 16)
    const ciphertext = buf.subarray(12, buf.length - 16)
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    const plain = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8')
    const payload = JSON.parse(plain) as {
      aud?: unknown
      groups?: unknown
      sub?: unknown
      email?: unknown
      exp?: unknown
    }
    if (payload.aud !== AUD) return null
    if (typeof payload.exp !== 'number' || now >= payload.exp) return null
    if (typeof payload.sub !== 'string') return null
    if (!Array.isArray(payload.groups)) return null
    const groups = payload.groups.filter((g): g is string => typeof g === 'string')
    const email = typeof payload.email === 'string' ? payload.email : ''
    return { groups, sub: payload.sub, email }
  } catch {
    return null
  }
}

export function hasGroup(groups: string[], name: string): boolean {
  if (!groups.includes(name)) return false
  if (name.startsWith('chamados-') && !groups.includes('chamados')) {
    return false
  }
  return true
}

const COOKIE_FLAGS = 'HttpOnly; Path=/chamados; SameSite=Lax'

export function sessionCookie(token: string): string {
  return `chamados_session=${token}; ${COOKIE_FLAGS}; Max-Age=${SESSION_TTL}`
}

export function clearSessionCookie(): string {
  return `chamados_session=; ${COOKIE_FLAGS}; Max-Age=0`
}

export const AUTHENTIK_LOGOUT_PATH = '/authentik/if/flow/default-invalidation-flow/'

function expiredCookie(name: string, path: string): string {
  return `${name}=; HttpOnly; Path=${path}; SameSite=Lax; Max-Age=0`
}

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

export function auxCookie(name: string, value: string): string {
  return `${name}=${value}; ${COOKIE_FLAGS}; Max-Age=${AUX_TTL}`
}

export function clearAuxCookie(name: string): string {
  return `${name}=; ${COOKIE_FLAGS}; Max-Age=0`
}

export function safeNext(value: string | null | undefined): string {
  if (value == null || value === '') return '/'
  if (!/^\/[A-Za-z0-9._~/-]*$/.test(value)) return '/'
  if (value.startsWith('//')) return '/'
  if (value.includes('..')) return '/'
  return value
}

export function createPkce(): {
  verifier: string
  challenge: string
  method: 'S256'
} {
  const verifier = base64urlEncode(randomBytes(32))
  const challenge = base64urlEncode(
    createHash('sha256').update(verifier).digest(),
  )
  return { verifier, challenge, method: 'S256' }
}

export function oauthEndpoint(
  issuer: string,
  endpoint: 'authorize' | 'token' | 'userinfo',
  origin?: string,
): URL {
  const issuerUrl = new URL(issuer)
  const path = issuerUrl.pathname.endsWith('/')
    ? issuerUrl.pathname
    : `${issuerUrl.pathname}/`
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
  url.searchParams.set('client_id', 'chamados')
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', 'openid profile email groups')
  url.searchParams.set('redirect_uri', params.redirectUri)
  url.searchParams.set('state', params.state)
  url.searchParams.set('code_challenge', params.codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  return url.toString()
}

export function readIdToken(
  idToken: string,
): { sub: string; email: string; groups: string[] } | null {
  const parts = idToken.split('.')
  if (parts.length < 2) return null
  try {
    const payload = JSON.parse(
      base64urlDecode(parts[1]!).toString('utf8'),
    ) as Record<string, unknown>
    if (typeof payload.sub !== 'string') return null
    const email = typeof payload.email === 'string' ? payload.email : ''
    let groups: string[] = []
    if (Array.isArray(payload.groups)) {
      groups = payload.groups.filter((g): g is string => typeof g === 'string')
    }
    return { sub: payload.sub, email, groups }
  } catch {
    return null
  }
}

// Must stay identical in apps/wiki, apps/chamados and apps/patrimonio.
// ponytail: RS256 only (Authentik's default RSA signing key); an EC key would need ES256 here.
const jwksCache = new Map<string, Map<string, KeyObject>>()

async function idTokenKey(
  jwksUrl: string,
  kid: string,
  doFetch: typeof fetch,
): Promise<KeyObject | null> {
  let keys = jwksCache.get(jwksUrl)
  if (!keys?.has(kid)) {
    const res = await doFetch(jwksUrl)
    if (!res.ok) return null
    const body = (await res.json()) as { keys?: unknown }
    keys = new Map()
    for (const jwk of Array.isArray(body.keys) ? body.keys : []) {
      if (!jwk || jwk.kty !== 'RSA' || typeof jwk.kid !== 'string' || jwk.use === 'enc') continue
      try {
        keys.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' }))
      } catch {
        // malformed key: skip it
      }
    }
    jwksCache.set(jwksUrl, keys)
  }
  return keys.get(kid) ?? null
}

const withSlash = (s: string) => (s.endsWith('/') ? s : `${s}/`)

// Checks the signature against the provider JWKS, then iss, aud and exp.
export async function verifyIdToken(
  idToken: string,
  opts: { issuer: string; clientId: string; now: number; fetch?: typeof fetch },
): Promise<boolean> {
  try {
    const parts = idToken.split('.')
    if (parts.length !== 3) return false
    const [h, p, s] = parts as [string, string, string]
    const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as Record<string, unknown>
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return false
    const issuer = withSlash(opts.issuer)
    const key = await idTokenKey(`${issuer}jwks/`, header.kid, opts.fetch ?? fetch)
    if (!key) return false
    if (!verify('RSA-SHA256', Buffer.from(`${h}.${p}`), key, Buffer.from(s, 'base64url'))) {
      return false
    }
    const c = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Record<string, unknown>
    if (typeof c.iss !== 'string' || withSlash(c.iss) !== issuer) return false
    const aud = Array.isArray(c.aud) ? c.aud : [c.aud]
    if (!aud.includes(opts.clientId)) return false
    return typeof c.exp === 'number' && opts.now < c.exp
  } catch {
    return false
  }
}

export function randomState(): string {
  return base64urlEncode(randomBytes(16))
}