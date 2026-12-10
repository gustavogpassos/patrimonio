import { expect, test } from 'bun:test'
import { actorFromHeaders } from './actor'

test('reads and decodes identity', () => {
  const h = new Headers({
    'X-User-Id': 'u1',
    'X-User-Login': 'joao',
    'X-User-Name': 'Jo%C3%A3o%20Concei%C3%A7%C3%A3o',
    'X-User-Groups': 'patrimonio,wiki',
  })
  expect(actorFromHeaders(h)).toEqual({
    id: 'u1',
    login: 'joao',
    name: 'João Conceição',
    groups: ['patrimonio', 'wiki'],
  })
})
test('null without X-User-Id', () => expect(actorFromHeaders(new Headers())).toBeNull())
test('empty groups header gives []', () =>
  expect(actorFromHeaders(new Headers({ 'X-User-Id': 'u1', 'X-User-Groups': '' }))?.groups).toEqual([]))
test('malformed percent-encoding falls back to the raw name', () =>
  expect(actorFromHeaders(new Headers({ 'X-User-Id': 'u1', 'X-User-Name': '%E0' }))?.name).toBe('%E0'))
