import { expect, test } from 'bun:test'
import { normalizeLogin, safeNext } from './login'

test('safeNext', () => {
  for (const bad of [null, '', '//evil.com', '/\\evil.com', 'http://evil.com', 'javascript:x', 'wiki', '/a\r\nSet-Cookie: x'])
    expect(safeNext(bad)).toBe('/')
  expect(safeNext('/wiki/ti?x=1')).toBe('/wiki/ti?x=1')
})
test('normalizeLogin', () => expect(normalizeLogin(' Gustavo ')).toBe('gustavo'))
