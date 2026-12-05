import { beforeAll, describe, expect, test } from 'bun:test'
import { createCipheriv, randomBytes } from 'node:crypto'
import {
  authorizationUrl,
  auxCookie,
  createPkce,
  logoutCookies,
  open,
  readIdToken,
  safeNext,
  seal,
  sessionCookie,
} from './session'

const SECRET = Buffer.from(new Uint8Array(32).fill(7)).toString('base64')
beforeAll(() => {
  process.env.SESSION_SECRET = SECRET
})

const actor = { sub: 's1', email: 'a@b.c', name: 'Ana', groups: ['wiki', 'x'] }

function sealRaw(payload: unknown): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', Buffer.from(SECRET, 'base64'), iv)
  const enc = Buffer.concat([c.update(JSON.stringify(payload), 'utf8'), c.final()])
  return Buffer.concat([iv, enc, c.getAuthTag()]).toString('base64url')
}

describe('seal and open', () => {
  test('round trip', () => {
    expect(open(seal(actor, 1000), 1001)).toEqual(actor)
  })
  test('expires at now >= exp (900s)', () => {
    const t = seal(actor, 1000)
    expect(open(t, 1899)).not.toBeNull()
    expect(open(t, 1900)).toBeNull()
  })
  test('rejects aud chamados, missing aud, bad shape, bad tag, junk', () => {
    const base = { ...actor, exp: 5000 }
    expect(open(sealRaw({ ...base, aud: 'chamados' }), 1)).toBeNull()
    expect(open(sealRaw(base), 1)).toBeNull()
    expect(open(sealRaw({ ...base, aud: 'wiki', groups: 'wiki' }), 1)).toBeNull()
    expect(open(sealRaw({ ...base, aud: 'wiki', groups: [1] }), 1)).toBeNull()
    expect(open(sealRaw({ ...base, aud: 'wiki' }), 1)).not.toBeNull()
    const t = seal(actor, 1000)
    const flipped = t.slice(0, -2) + (t.endsWith('AA') ? 'BB' : 'AA')
    expect(open(flipped, 1001)).toBeNull()
    expect(open('not-a-token', 1)).toBeNull()
  })
})

describe('cookies', () => {
  test('sessionCookie flags', () => {
    const h = sessionCookie('tok')
    expect(h).toContain('wiki_session=tok')
    for (const f of ['HttpOnly', 'Path=/wiki', 'SameSite=Lax', 'Max-Age=900'])
      expect(h).toContain(f)
    expect(h).not.toContain('Domain=')
  })
  test('aux cookie', () => {
    const h = auxCookie('wiki_pkce', 'v')
    for (const f of ['wiki_pkce=v', 'HttpOnly', 'Path=/wiki', 'SameSite=Lax', 'Max-Age=300'])
      expect(h).toContain(f)
    expect(h).not.toContain('Domain=')
  })
})

const EXPECTED_LOGOUT = [
  ['patrimonio_session', '/patrimonio'],
  ['patrimonio_next', '/patrimonio'],
  ['patrimonio_pkce', '/patrimonio'],
  ['patrimonio_state', '/patrimonio'],
  ['chamados_session', '/chamados'],
  ['chamados_next', '/chamados'],
  ['chamados_pkce', '/chamados'],
  ['chamados_state', '/chamados'],
  ['wiki_session', '/wiki'],
  ['wiki_next', '/wiki'],
  ['wiki_pkce', '/wiki'],
  ['wiki_state', '/wiki'],
  ['jwt', '/'],
]

describe('logoutCookies shared list', () => {
  test('matches the 13 cookies of the wiki spec section 11', () => {
    const parsed = logoutCookies().map((c) => c.split('; '))
    expect(parsed.map((p) => [p[0], p[2]])).toEqual(
      EXPECTED_LOGOUT.map(([n, path]) => [`${n}=`, `Path=${path}`]),
    )
    for (const p of parsed) {
      expect(p.slice(1)).toContain('Max-Age=0')
      expect(p).toContain('HttpOnly')
      expect(p).toContain('SameSite=Lax')
      expect(p.some((x) => x.startsWith('Domain'))).toBe(false)
    }
  })
})

describe('safeNext', () => {
  test('accepts and rejects', () => {
    expect(safeNext('/wiki/home')).toBe('/wiki/home')
    expect(safeNext('//evil.com')).toBe('/')
    expect(safeNext('/a/../b')).toBe('/')
    expect(safeNext('http://x')).toBe('/')
    expect(safeNext('/a?b=1')).toBe('/')
    expect(safeNext(null)).toBe('/')
    expect(safeNext('')).toBe('/')
  })
})

describe('pkce and authorizationUrl', () => {
  test('S256 challenge and wiki client', () => {
    const p = createPkce()
    expect(p.method).toBe('S256')
    const u = new URL(
      authorizationUrl({
        issuer: 'http://authentik:9000/authentik/application/o/wiki/',
        browserOrigin: 'http://10.0.0.5',
        redirectUri: 'http://10.0.0.5/wiki/api/auth/callback',
        state: 'st',
        codeChallenge: p.challenge,
      }),
    )
    expect(u.origin).toBe('http://10.0.0.5')
    expect(u.pathname).toBe('/authentik/application/o/authorize/')
    expect(u.searchParams.get('client_id')).toBe('wiki')
    expect(u.searchParams.get('scope')).toBe('openid profile email groups')
    expect(u.searchParams.get('code_challenge_method')).toBe('S256')
    expect(u.searchParams.get('redirect_uri')).toBe(
      'http://10.0.0.5/wiki/api/auth/callback',
    )
    expect(u.searchParams.get('state')).toBe('st')
  })
})

function idToken(claims: Record<string, unknown>): string {
  const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${b({ alg: 'none' })}.${b(claims)}.sig`
}

describe('readIdToken name order', () => {
  test('name, preferred_username, email, sub', () => {
    const base = { sub: 's', email: 'e@x', preferred_username: 'pu', name: 'N' }
    expect(readIdToken(idToken(base))?.name).toBe('N')
    expect(readIdToken(idToken({ ...base, name: '' }))?.name).toBe('pu')
    expect(readIdToken(idToken({ ...base, name: undefined, preferred_username: undefined }))?.name).toBe('e@x')
    expect(readIdToken(idToken({ sub: 's' }))?.name).toBe('s')
  })
  test('cuts name to 200 chars', () => {
    expect(readIdToken(idToken({ sub: 's', name: 'a'.repeat(300) }))?.name).toHaveLength(200)
  })
  test('groups and email', () => {
    expect(readIdToken(idToken({ sub: 's', groups: ['a', 1, 'b'] }))).toMatchObject({ groups: ['a', 'b'], email: '' })
    expect(readIdToken(idToken({ sub: 's', groups: 'a' }))?.groups).toEqual([])
    expect(readIdToken(idToken({ email: 'x' }))).toBeNull()
    expect(readIdToken('garbage')).toBeNull()
  })
})
