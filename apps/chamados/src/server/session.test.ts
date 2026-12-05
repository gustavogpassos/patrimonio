import { describe, expect, test } from 'bun:test'
import { logoutCookies } from './session'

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
