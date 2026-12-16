import { afterEach, expect, test } from 'bun:test'
import { evolutionClient } from './client'

const real = globalThis.fetch
afterEach(() => {
  globalThis.fetch = real
})

test('connection: missing instance is recreated and reported as desconectado', async () => {
  const calls: string[] = []
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method} ${new URL(url).pathname}`)
    return calls.length === 1 ? new Response('', { status: 404 }) : new Response('{}', { status: 201 })
  }) as unknown as typeof fetch
  const c = evolutionClient({ url: 'http://evo', apiKey: 'k', instance: 'intranet', webhookUrl: 'http://w/hook' })
  expect(await c.connection()).toEqual({ state: 'desconectado', qr: null })
  expect(calls).toEqual(['GET /instance/connectionState/intranet', 'POST /instance/create', 'POST /webhook/set/intranet'])
})
