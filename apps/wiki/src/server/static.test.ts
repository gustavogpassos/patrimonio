import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHandler } from './index'
import { CSP, ENV, NOW, ORIGIN } from './http/test-helpers'

let root: string
let handler: (req: Request) => Promise<Response>

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'wiki-static-'))
  const dist = join(root, 'dist')
  mkdirSync(join(dist, 'assets'), { recursive: true })
  writeFileSync(join(dist, 'index.html'), '<!doctype html><div id="root"></div>')
  writeFileSync(join(dist, 'assets', 'app.js'), 'console.log(1)')
  writeFileSync(join(dist, 'assets', 'app.css'), 'body{}')
  writeFileSync(join(root, 'secret.txt'), 'segredo')
  handler = createHandler({ sql: {} as never, env: ENV, now: () => NOW, log: () => {}, distDir: dist })
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const get = (path: string) => handler(new Request(ORIGIN + path, { redirect: 'manual' }))

describe('static and SPA serving', () => {
  test('/wiki and /wiki/ redirect to /wiki/home without a session', async () => {
    for (const p of ['/wiki', '/wiki/']) {
      const res = await get(p)
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toBe('/wiki/home')
    }
  })

  test('unknown page path falls back to index.html', async () => {
    for (const p of ['/wiki/home', '/wiki/financeiro/pasta/pagina', '/wiki/espacos']) {
      const res = await get(p)
      expect(res.status).toBe(200)
      expect(await res.text()).toContain('<div id="root">')
    }
  })

  test('an asset is served with its own type', async () => {
    const js = await get('/wiki/assets/app.js')
    expect(js.headers.get('content-type')).toContain('javascript')
    expect(await js.text()).toBe('console.log(1)')
    expect((await get('/wiki/assets/app.css')).headers.get('content-type')).toContain('text/css')
  })

  test('traversal cannot leave distDir', async () => {
    for (const p of ['/wiki/..%2fsecret.txt', '/wiki/%2e%2e/secret.txt', '/wiki/assets/..%2f..%2fsecret.txt', '/wiki/..%5csecret.txt', '/wiki/a%00b']) {
      const res = await get(p)
      expect(await res.text()).not.toContain('segredo')
    }
  })

  test('unknown api path stays a JSON 404 and POST is not served', async () => {
    const res = await get('/wiki/api/nope')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'nao-encontrado' })
    const post = await handler(new Request(ORIGIN + '/wiki/home', { method: 'POST' }))
    expect(post.status).toBe(404)
  })

  test('security headers on every static response', async () => {
    for (const p of ['/wiki', '/wiki/home', '/wiki/assets/app.js']) {
      const h = (await get(p)).headers
      expect(h.get('cache-control')).toBe('private, no-store')
      expect(h.get('x-content-type-options')).toBe('nosniff')
      expect(h.get('referrer-policy')).toBe('same-origin')
      expect(h.get('x-frame-options')).toBe('DENY')
      expect(h.get('content-security-policy')).toBe(CSP)
    }
  })
})
