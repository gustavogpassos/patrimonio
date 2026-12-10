import { expect, test } from 'bun:test'
import type { SQL } from 'bun'
import { createHandler } from './index'

const handler = createHandler({ sql: {} as SQL, log: () => {} })

test('health answers 200 with security headers', async () => {
  const res = await handler(new Request('http://x/auth/api/health'))
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({})
  expect(res.headers.get('content-security-policy')).toContain("default-src 'self'")
})

test('unknown route is 404', async () => {
  expect((await handler(new Request('http://x/auth/api/nope'))).status).toBe(404)
})

test("unexpected error logs message and stack, answers 500 with an empty object", async () => {
  const lines: string[] = []
  const h = createHandler({ sql: {} as SQL, log: (l) => lines.push(l) })
  const res = await h(new Request("http://x/auth/api/check", { headers: { cookie: "intranet_session=abc" } }))
  expect([res.status, await res.json()]).toEqual([500, {}])
  expect(lines[0]).toMatch(/^error [\s\S]*\n\s+at /)
})
