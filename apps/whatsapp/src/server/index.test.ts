import { afterAll, beforeAll, expect, test } from 'bun:test'

const port = 18791
const base = `http://127.0.0.1:${port}/whatsapp/api`
const auth = { Authorization: 'Bearer secret' }
let proc: ReturnType<typeof Bun.spawn>

beforeAll(async () => {
  proc = Bun.spawn(['bun', 'src/server/index.ts'], {
    env: { ...process.env, WHATSAPP_TEST_FAKES: '1', PORT: String(port), WHATSAPP_INTERNAL_TOKEN: 'secret', WHATSAPP_WEBHOOK_TOKEN: 'hook' },
    stdout: 'ignore',
    stderr: 'ignore',
  })
  for (let i = 0; i < 50; i++) {
    if (await fetch(`${base}/health`).then((r) => r.ok, () => false)) return
    await Bun.sleep(100)
  }
})
afterAll(() => proc.kill())

test('health is open', async () => expect((await fetch(`${base}/health`)).status).toBe(200))

test('webhook with wrong token: 404; right token: 200', async () => {
  expect((await fetch(`${base}/webhook/x`, { method: 'POST', body: '{}' })).status).toBe(404)
  expect((await fetch(`${base}/webhook/hook`, { method: 'POST', body: '{}' })).status).toBe(200)
})

test('internal routes require the Bearer', async () => {
  expect((await fetch(`${base}/interno/conexao`)).status).toBe(401)
  expect((await fetch(`${base}/interno/conexao`, { headers: { Authorization: 'Bearer nope' } })).status).toBe(401)
  const res = await fetch(`${base}/interno/conexao`, { headers: auth })
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ state: 'desconectado', qr: null })
  expect((await fetch(`${base}/interno/conexao/desconectar`, { method: 'POST' })).status).toBe(401)
  expect((await fetch(`${base}/interno/conexao/desconectar`, { method: 'POST', headers: auth })).status).toBe(204)
})

test('notice with invalid body: 400; valid: 2xx', async () => {
  const post = (body: unknown) => fetch(`${base}/interno/avisos`, { method: 'POST', headers: auth, body: JSON.stringify(body) })
  expect((await post({})).status).toBe(400)
  expect((await post({ phone: '551', ticketId: 1, title: 't', state: 'aberto', comment: null })).status).toBe(204)
})
