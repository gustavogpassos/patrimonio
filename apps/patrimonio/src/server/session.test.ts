import { beforeAll, describe, expect, test } from 'bun:test'
import { createCipheriv, randomBytes } from 'node:crypto'
import {
  AUTHENTIK_LOGOUT_PATH,
  authorizationUrl,
  createPkce,
  hasGroup,
  logoutCookies,
  open,
  openEquipmentLookup,
  safeNext,
  seal,
  sessionCookie,
} from '@/server/session'

const TEST_SECRET = Buffer.from(new Uint8Array(32).fill(7)).toString('base64')

// Seals an arbitrary payload the way any app holding SESSION_SECRET could.
function sealRaw(payload: Record<string, unknown>): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(process.env.SESSION_SECRET!, 'base64'), iv)
  const enc = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()])
  return Buffer.concat([iv, enc, cipher.getAuthTag()]).toString('base64url')
}

beforeAll(() => {
  process.env.SESSION_SECRET = TEST_SECRET
})

describe('seal and open', () => {
  const now = 1_700_000_000

  test('round-trip preserves groups, sub and email', () => {
    const groups = ['patrimonio', 'patrimonio-baixa']
    const token = seal(groups, 'user-1', 'a@b.c', now)
    const session = open(token, now)
    expect(session).toEqual({ groups, sub: 'user-1', email: 'a@b.c' })
  })

  test('open accepts token until exp', () => {
    const token = seal([], 'sub', '', now)
    expect(open(token, now + 899)).not.toBeNull()
  })

  test('open returns null after exp', () => {
    const token = seal([], 'sub', '', now)
    expect(open(token, now + 901)).toBeNull()
  })

  test('tampered token returns null', () => {
    const token = seal(['patrimonio'], 'sub', '', now)
    const broken = token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a')
    expect(open(broken, now)).toBeNull()
  })
})

describe('audience', () => {
  const now = 1_700_000_000
  const exp = now + 900

  test('open rejects tokens minted for another app or without aud', () => {
    for (const aud of ['chamados', 'wiki', 'patrimonio-equipment', undefined]) {
      expect(open(sealRaw({ aud, groups: ['patrimonio'], sub: 's', email: '', exp }), now)).toBeNull()
    }
    expect(open(sealRaw({ aud: 'patrimonio', groups: ['patrimonio'], sub: 's', email: '', exp }), now)).not.toBeNull()
  })

  test('openEquipmentLookup accepts only its own audience, until exp', () => {
    const lookup = sealRaw({ aud: 'patrimonio-equipment', sub: 's', exp: now + 60 })
    expect(openEquipmentLookup(lookup, now)).toEqual({ sub: 's' })
    expect(openEquipmentLookup(lookup, now + 60)).toBeNull()
    expect(openEquipmentLookup(seal(['patrimonio'], 's', '', now), now)).toBeNull()
    expect(openEquipmentLookup('garbage', now)).toBeNull()
  })
})

describe('hasGroup', () => {
  test('patrimonio-baixa without patrimonio parent', () => {
    expect(hasGroup(['patrimonio-baixa'], 'patrimonio-baixa')).toBe(false)
  })

  test('patrimonio-baixa with patrimonio parent', () => {
    expect(hasGroup(['patrimonio', 'patrimonio-baixa'], 'patrimonio-baixa')).toBe(
      true,
    )
  })

  test('patrimonio alone', () => {
    expect(hasGroup(['patrimonio'], 'patrimonio')).toBe(true)
  })

  test('empty list', () => {
    expect(hasGroup([], 'patrimonio')).toBe(false)
  })
})

describe('sessionCookie', () => {
  test('has required attributes and no Domain', () => {
    const header = sessionCookie('tok')
    expect(header).toContain('patrimonio_session=')
    expect(header).toContain('HttpOnly')
    expect(header).toContain('Path=/patrimonio')
    expect(header).toContain('SameSite=Lax')
    expect(header).toContain('Max-Age=900')
    expect(header).not.toContain('Domain=')
  })
})

describe('logoutCookies', () => {
  test('clears both apps and the wiki jwt, and leaves the Authentik cookie', () => {
    const joined = logoutCookies().join('\n')
    expect(joined).toContain('patrimonio_session=;')
    expect(joined).toContain('Path=/patrimonio')
    expect(joined).toContain('chamados_session=;')
    expect(joined).toContain('Path=/chamados')
    expect(joined).toContain('jwt=;')
    expect(joined).toContain('Path=/;')
    expect(joined).toContain('Max-Age=0')
    expect(joined).not.toContain('authentik_session')
    expect(joined).not.toContain('Domain=')
    expect(AUTHENTIK_LOGOUT_PATH).toBe(
      '/authentik/if/flow/default-invalidation-flow/',
    )
  })
})

describe('authorizationUrl', () => {
  test('rewrites issuer host to browser origin', () => {
    const url = authorizationUrl({
      issuer: 'http://authentik:9000/authentik/application/o/patrimonio/',
      browserOrigin: 'http://10.0.0.8',
      redirectUri: 'http://10.0.0.8/patrimonio/api/auth/callback',
      state: 'st',
      codeChallenge: 'ch',
    })
    expect(url.startsWith('http://10.0.0.8/authentik/application/o/authorize/')).toBe(
      true,
    )
    expect(url).not.toContain('authentik:9000')
  })
})

describe('createPkce', () => {
  test('uses S256', () => {
    const pkce = createPkce()
    expect(pkce.method).toBe('S256')
    expect(pkce.verifier.length).toBeGreaterThan(0)
    expect(pkce.challenge.length).toBeGreaterThan(0)
  })
})

describe('safeNext', () => {
  test('rejects open redirect patterns', () => {
    expect(safeNext('//evil')).toBe('/')
    expect(safeNext('/../x')).toBe('/')
    expect(safeNext('/ok/path')).toBe('/ok/path')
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
