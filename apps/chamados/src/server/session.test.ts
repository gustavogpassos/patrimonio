import { describe, expect, test } from 'bun:test'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { logoutCookies, open, seal, sealEquipmentLookup } from './session'

process.env.SESSION_SECRET = Buffer.from(new Uint8Array(32).fill(7)).toString('base64')

// Seals an arbitrary payload the way any app holding SESSION_SECRET could.
function sealRaw(payload: Record<string, unknown>): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(process.env.SESSION_SECRET!, 'base64'), iv)
  const enc = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()])
  return Buffer.concat([iv, enc, cipher.getAuthTag()]).toString('base64url')
}

function unseal(token: string): Record<string, unknown> {
  const buf = Buffer.from(token, 'base64url')
  const d = createDecipheriv('aes-256-gcm', Buffer.from(process.env.SESSION_SECRET!, 'base64'), buf.subarray(0, 12))
  d.setAuthTag(buf.subarray(buf.length - 16))
  return JSON.parse(Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]).toString('utf8'))
}

describe('audience', () => {
  const now = 1_700_000_000
  const exp = now + 900

  test('open rejects tokens minted for another app or without aud', () => {
    for (const aud of ['patrimonio', 'wiki', 'patrimonio-equipment', undefined]) {
      expect(open(sealRaw({ aud, groups: ['chamados'], sub: 's', email: '', exp }), now)).toBeNull()
    }
    expect(open(seal(['chamados'], 's', '', now), now)).not.toBeNull()
  })

  test('equipment lookup token: own audience, sub only, 60 seconds', () => {
    const token = sealEquipmentLookup('s', now)
    expect(unseal(token)).toEqual({ aud: 'patrimonio-equipment', sub: 's', exp: now + 60 })
    expect(open(token, now)).toBeNull()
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
