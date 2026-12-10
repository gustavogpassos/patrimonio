import { expect, test } from 'bun:test'
import { call, headersFor, makeHandler } from './test-helpers'

const handler = makeHandler()

test('health answers 200 without identity, GET only', async () => {
  expect((await call(handler, 'GET', '/wiki/api/health')).status).toBe(200)
  expect((await call(handler, 'POST', '/wiki/api/health')).status).toBe(404)
})

test('no actor -> 401 nao-autenticado', async () => {
  const res = await call(handler, 'GET', '/wiki/api/session')
  expect(res.status).toBe(401)
  expect(await res.json()).toEqual({ error: 'nao-autenticado' })
})

test('actor without the wiki group -> 403 proibido', async () => {
  const res = await call(handler, 'GET', '/wiki/api/session', { headers: headersFor(['chamados']) })
  expect(res.status).toBe(403)
  expect(await res.json()).toEqual({ error: 'proibido' })
})

test('session returns id, login, name and root', async () => {
  const res = await call(handler, 'GET', '/wiki/api/session', { headers: headersFor(['wiki'], 'ana') })
  expect(await res.json()).toEqual({ id: 'ana', login: 'ana', name: 'Nome ana', root: false })
})
