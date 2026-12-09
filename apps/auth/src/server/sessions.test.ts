import { expect, test } from 'bun:test'
import { identityHeaders, needsTouch, sessionAlive, type SessionUser } from './sessions'

test('alive inside both limits', () => expect(sessionAlive({ createdAt: 0, lastSeenAt: 3000 }, 3599)).toBe(true))
test('dead after 1 h idle', () => expect(sessionAlive({ createdAt: 0, lastSeenAt: 0 }, 3600)).toBe(false))
test('dead at 10 h even when active', () => expect(sessionAlive({ createdAt: 0, lastSeenAt: 35990 }, 36000)).toBe(false))
test('touch throttled to 60 s', () => {
  expect(needsTouch(100, 159)).toBe(false)
  expect(needsTouch(100, 160)).toBe(true)
})
test('identityHeaders encodes accented names', () => {
  const h = identityHeaders({ id: 'u1', login: 'joao', name: 'João Conceição', groups: ['wiki', 'chamados'] } as SessionUser)
  expect(h['X-User-Name']).toBe('Jo%C3%A3o%20Concei%C3%A7%C3%A3o')
  expect(h['X-User-Groups']).toBe('wiki,chamados')
})
