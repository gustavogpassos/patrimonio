import { SQL } from 'bun'
import { createHash, timingSafeEqual } from 'node:crypto'
import { chamadosClient } from '../chamados'
import { evolutionClient, type Evolution } from '../evolution/client'
import { parseWebhook } from '../evolution/parse'
import { handleInbound, handleNotice, type Deps } from '../handle'
import { postgresStore, type Store } from '../store'

const sha = (v: string) => createHash('sha256').update(v).digest()
const same = (given: string, expected: string) => timingSafeEqual(sha(given), sha(expected))

function tokenMatches(header: string | null, expected: string | undefined): boolean {
  if (!expected || !header) return false
  const given = /^Bearer (.+)$/.exec(header)?.[1]
  return !!given && same(given, expected)
}

const env = process.env
const fakes = env.WHATSAPP_TEST_FAKES === '1'
if (!env.WHATSAPP_WEBHOOK_TOKEN) throw new Error('WHATSAPP_WEBHOOK_TOKEN is required')
const log = (msg: string, e?: unknown) => console.error(`[whatsapp] ${msg}`, e ?? '')

const fakeEvolution: Evolution = {
  ensureInstance: async () => {},
  connection: async () => ({ state: 'desconectado', qr: null }),
  logout: async () => {},
  sendText: async () => `F${Date.now()}${Math.random()}`,
  downloadMedia: async () => ({ contentType: 'image/jpeg', data: new Uint8Array() }),
}

const webhookUrl = `http://whatsapp:8791/whatsapp/api/webhook/${env.WHATSAPP_WEBHOOK_TOKEN}`

const store: Store = fakes ? (await import('../test/memory-store')).memoryStore() : await postgresStore(new SQL(env.DATABASE_URL!))
const evolution = fakes
  ? fakeEvolution
  : evolutionClient({ url: env.EVOLUTION_URL!, apiKey: env.EVOLUTION_API_KEY!, instance: env.EVOLUTION_INSTANCE ?? 'intranet', webhookUrl })
const deps: Deps = {
  store,
  evolution,
  chamados: chamadosClient(env.CHAMADOS_URL ?? 'http://chamados:8788', env.WHATSAPP_INTERNAL_TOKEN ?? ''),
}

const API = '/whatsapp/api'

async function internal(req: Request, path: string): Promise<Response> {
  const expected = env.WHATSAPP_INTERNAL_TOKEN
  if (!expected) return new Response('API interna não configurada.', { status: 503 })
  if (!tokenMatches(req.headers.get('authorization'), expected)) return new Response('Não autorizado.', { status: 401 })
  try {
    if (path === '/conexao' && req.method === 'GET') return Response.json(await evolution.connection())
    if (path === '/conexao/desconectar' && req.method === 'POST') {
      await evolution.logout()
      return new Response(null, { status: 204 })
    }
    if (path === '/avisos' && req.method === 'POST') {
      const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
      const comment = b?.comment ?? null
      if (
        !b ||
        typeof b.phone !== 'string' || !b.phone ||
        !Number.isInteger(b.ticketId) ||
        typeof b.title !== 'string' ||
        typeof b.state !== 'string' ||
        (comment !== null && typeof comment !== 'string')
      ) {
        return new Response('Corpo inválido.', { status: 400 })
      }
      await handleNotice({ phone: b.phone, ticketId: b.ticketId as number, title: b.title, state: b.state, comment }, deps)
      return new Response(null, { status: 204 })
    }
  } catch (e) {
    log(`internal ${path} failed`, e)
    return new Response('Falha ao falar com o Evolution.', { status: 502 })
  }
  return new Response('Não encontrado.', { status: 404 })
}

const server = Bun.serve({
  port: Number(env.PORT ?? 8791),
  async fetch(req) {
    const { pathname } = new URL(req.url)
    if (!pathname.startsWith(`${API}/`)) return new Response('Não encontrado.', { status: 404 })
    const path = pathname.slice(API.length)

    if (path === '/health') return new Response('ok')

    if (path.startsWith('/webhook/') && req.method === 'POST') {
      const expected = env.WHATSAPP_WEBHOOK_TOKEN
      if (!expected || !same(path.slice('/webhook/'.length), expected)) return new Response('Não encontrado.', { status: 404 })
      const body = await req.json().catch(() => null)
      const event = parseWebhook(body)
      // ack now (Evolution must not wait for the flow); handleInbound answers the person itself on failure
      if (event) handleInbound(event, deps).catch((e) => log('handleInbound failed', e))
      return new Response('ok')
    }

    if (path.startsWith('/interno/')) return internal(req, path.slice('/interno'.length))
    return new Response('Não encontrado.', { status: 404 })
  },
})

// Evolution may still be starting: keep trying without blocking the server or the healthcheck.
async function ensureInstance(): Promise<void> {
  try {
    await evolution.ensureInstance(webhookUrl)
  } catch (e) {
    log('ensureInstance failed, retrying in 30s', e)
    setTimeout(ensureInstance, 30000)
  }
}
void ensureInstance()

console.log(`whatsapp listening on ${server.port}`)
