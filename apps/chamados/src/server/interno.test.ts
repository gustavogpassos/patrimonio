import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { authHeaders, startChamados } from './test-helpers'

const attend = authHeaders(['chamados', 'chamados-atender'], 'carla')
const bearer = { Authorization: 'Bearer tok-test' }
const jsonBearer = { ...bearer, 'Content-Type': 'application/json' }

async function seedSectors(base: string) {
  const ids: Record<string, number> = {}
  for (const body of [
    { name: 'TI', description: '', active: true },
    { name: 'Arquivo', description: 'Inativo', active: false },
  ]) {
    const res = await fetch(`${base}/api/sectors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...attend },
      body: JSON.stringify(body),
    })
    if (res.status !== 201) throw new Error(`sector seed failed: ${await res.text()}`)
    ids[body.name] = ((await res.json()) as { id: number }).id
  }
  return ids
}

describe('internal WhatsApp API', () => {
  let srv: Awaited<ReturnType<typeof startChamados>>
  let base: string
  let sectors: Record<string, number>

  const create = (body: Record<string, unknown>) =>
    fetch(`${base}/api/interno/whatsapp/chamados`, {
      method: 'POST',
      headers: jsonBearer,
      body: JSON.stringify(body),
    })

  beforeAll(async () => {
    srv = await startChamados({ WHATSAPP_INTERNAL_TOKEN: 'tok-test' })
    base = srv.base
    sectors = await seedSectors(base)
  }, 30_000)
  afterAll(() => srv?.stop())

  test('without token: 401; wrong token: 401', async () => {
    expect((await fetch(`${base}/api/interno/whatsapp/setores`)).status).toBe(401)
    expect(
      (await fetch(`${base}/api/interno/whatsapp/setores`, { headers: { Authorization: 'Bearer x' } })).status,
    ).toBe(401)
  })

  test('forged X-User-* headers do not open internal routes', async () => {
    const res = await fetch(`${base}/api/interno/whatsapp/setores`, { headers: attend })
    expect(res.status).toBe(401)
  })

  test('setores lists only active sectors, by name', async () => {
    const body = await (await fetch(`${base}/api/interno/whatsapp/setores`, { headers: bearer })).json()
    expect(body).toEqual({ sectors: [{ id: expect.any(Number), name: 'TI' }] })
  })

  test('creates a WhatsApp ticket', async () => {
    const res = await create({
      phone: '5511999998888',
      contactName: 'Maria',
      sectorId: sectors.TI,
      description: 'Impressora não liga',
    })
    expect(res.status).toBe(201)
    const { id } = (await res.json()) as { id: number }
    const list = await (await fetch(`${base}/api/tickets`, { headers: attend })).json()
    const t = list.tickets.find((x: { id: number }) => x.id === id)
    expect(t).toMatchObject({
      title: 'Impressora não liga',
      priority: 'media',
      state: 'aberto',
      author: 'whatsapp:5511999998888',
      authorName: 'Maria',
      sector: 'TI',
    })
  })

  test('empty contactName falls back to phone', async () => {
    const res = await create({
      phone: '5511999998888',
      contactName: '  ',
      sectorId: sectors.TI,
      description: 'Sem nome',
    })
    expect(res.status).toBe(201)
    expect(((await res.json()) as { authorName: string }).authorName).toBe('5511999998888')
  })

  test('comments are internal by default; visibleToAuthor is opt-in and validated', async () => {
    const created = await create({
      phone: '5511977776666',
      contactName: 'Ana',
      sectorId: sectors.TI,
      description: 'Comentarios',
    })
    const { id } = (await created.json()) as { id: number }
    const post = (body: Record<string, unknown>) =>
      fetch(`${base}/api/tickets/${id}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...attend },
        body: JSON.stringify(body),
      })
    expect((await post({ body: 'interno' })).status).toBe(201)
    expect((await post({ body: 'publico', visibleToAuthor: true })).status).toBe(201)
    expect((await post({ body: 'ruim', visibleToAuthor: 'sim' })).status).toBe(400)
    const { tickets: list } = (await (await fetch(`${base}/api/tickets`, { headers: attend })).json()) as {
      tickets: { id: number; comments: { visibleToAuthor: boolean }[] }[]
    }
    const ticket = list.find((t) => t.id === id)!
    expect(ticket.comments.map((c) => c.visibleToAuthor)).toEqual([false, true])
  })

  test('inactive sector, missing description or missing phone: 400', async () => {
    const ok = { phone: '5511999998888', sectorId: sectors.TI, description: 'x' }
    expect((await create({ ...ok, sectorId: sectors.Arquivo })).status).toBe(400)
    expect((await create({ ...ok, description: '  ' })).status).toBe(400)
    expect((await create({ ...ok, phone: '' })).status).toBe(400)
  })
})

describe('internal WhatsApp API without token configured', () => {
  let srv: Awaited<ReturnType<typeof startChamados>>
  beforeAll(async () => {
    const { WHATSAPP_INTERNAL_TOKEN: _t, ...rest } = process.env as Record<string, string>
    srv = await startChamados({ ...rest, WHATSAPP_INTERNAL_TOKEN: '' })
  }, 30_000)
  afterAll(() => srv?.stop())

  test('internal routes answer 503 when the token is not configured', async () => {
    const res = await fetch(`${srv.base}/api/interno/whatsapp/setores`, { headers: bearer })
    expect(res.status).toBe(503)
  })
})
