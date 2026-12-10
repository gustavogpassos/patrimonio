import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { SQL } from 'bun'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHandler } from './index'

let parent: string
let handler: (req: Request) => Promise<Response>

beforeAll(() => {
  parent = mkdtempSync(join(tmpdir(), 'auth-static-'))
  const dir = join(parent, 'dist')
  mkdirSync(join(dir, 'assets'), { recursive: true })
  writeFileSync(join(dir, 'index.html'), '<html>shell</html>')
  writeFileSync(join(dir, 'assets', 'a.js'), 'console.log(1)')
  writeFileSync(join(parent, 'secret'), 'top secret')
  handler = createHandler({ sql: {} as SQL, log: () => {}, distDir: dir })
})
afterAll(() => rmSync(parent, { recursive: true, force: true }))

const get = (path: string) => handler(new Request(`http://x${path}`))

test('serves the SPA shell for its pages and files from dist', async () => {
  for (const p of ['/', '/auth/entrar', '/auth/trocar-senha', '/auth/admin', '/auth/admin/setores']) {
    const res = await get(p)
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('<html>shell</html>')
  }
  const js = await get('/auth/assets/a.js')
  expect(js.status).toBe(200)
  expect(await js.text()).toBe('console.log(1)')
})

test('never serves files outside distDir', async () => {
  for (const p of ['/auth/../secret', '/auth/%2e%2e/secret', '/auth/..%2fsecret', '/auth/assets/..%5c..%5csecret']) {
    expect(await (await get(p)).text()).not.toContain('top secret')
  }
})

test('unknown paths and API paths are 404, not the shell', async () => {
  expect((await get('/auth/api/nao-existe')).status).toBe(404)
  expect((await get('/auth/nao-existe.js')).status).toBe(404)
  expect((await get('/outra')).status).toBe(404)
})

test('only GET serves the shell', async () => {
  expect((await handler(new Request('http://x/auth/entrar', { method: 'POST' }))).status).toBe(404)
})
