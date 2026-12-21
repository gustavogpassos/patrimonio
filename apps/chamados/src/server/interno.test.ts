import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { authHeaders, freePort, startChamados } from './test-helpers'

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
    const created = (await res.json()) as { id: number }
    expect(Object.keys(created)).toEqual(['id'])
    const { id } = created
    const { tickets } = (await (await fetch(`${base}/api/tickets`, { headers: attend })).json()) as {
      tickets: { id: number; authorName: string }[]
    }
    expect(tickets.find((t) => t.id === id)!.authorName).toBe('5511999998888')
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

  const P1 = '5511900000001'
  const P2 = '5511900000002'
  const lookup = (phone?: string, id?: number) =>
    fetch(
      `${base}/api/interno/whatsapp/chamados${id ? `/${id}` : ''}${phone === undefined ? '' : `?phone=${encodeURIComponent(phone)}`}`,
      { headers: bearer },
    )
  const mk = async (phone: string, description: string) =>
    ((await (await create({ phone, sectorId: sectors.TI, description })).json()) as { id: number }).id
  const patch = (id: number, state: string) =>
    fetch(`${base}/api/tickets/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...attend },
      body: JSON.stringify({ state }),
    })
  const comment = (id: number, body: string, visibleToAuthor: boolean) =>
    fetch(`${base}/api/tickets/${id}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...attend },
      body: JSON.stringify({ body, visibleToAuthor }),
    })

  test('lists open tickets plus recently closed, max 5, newest first', async () => {
    const ids: number[] = []
    for (let i = 0; i < 7; i++) ids.push(await mk(P1, `Chamado ${i}`))
    await patch(ids[5], 'cancelado')
    const { tickets } = (await (await lookup(P1)).json()) as { tickets: { id: number; state: string }[] }
    expect(tickets.map((t) => t.id)).toEqual(ids.slice(2).reverse())
    expect(tickets).toHaveLength(5)
    expect(tickets.find((t) => t.id === ids[5])?.state).toBe('cancelado')
  })

  test('closed more than 7 days ago is not listed', async () => {
    const phone = '5511900000003'
    const id = await mk(phone, 'Antigo')
    await patch(id, 'resolvido')
    const old = new Date(Date.now() - 8 * 86_400_000).toISOString()
    const db = new Database(srv.dbPath)
    db.prepare('UPDATE tickets SET state_changed_at = ? WHERE id = ?').run(old, id)
    db.close()
    expect(((await (await lookup(phone)).json()) as { tickets: unknown[] }).tickets).toEqual([])
  })

  test('other numbers tickets are not listed', async () => {
    expect(await (await lookup(P2)).json()).toEqual({ tickets: [] })
  })

  test('detail shows only the last 3 visible comments, oldest first', async () => {
    const id = await mk(P2, 'Com comentarios')
    for (const c of ['c1', 'c2']) await comment(id, c, true)
    await comment(id, 'interno', false)
    for (const c of ['c3', 'c4']) await comment(id, c, true)
    const res = await lookup(P2, id)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { comments: { body: string }[]; sector: string }
    expect(body.comments.map((c) => c.body)).toEqual(['c2', 'c3', 'c4'])
    expect(body.sector).toBe('TI')
  })

  test('detail with another phone is 404', async () => {
    const id = await mk(P2, 'Alheio')
    expect((await lookup(P1, id)).status).toBe(404)
    expect((await lookup(P2, 999999)).status).toBe(404)
  })

  test('missing phone is 400', async () => {
    expect((await lookup()).status).toBe(400)
    expect((await lookup(undefined, 1)).status).toBe(400)
  })

  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const upload = (id: number, phone: string, body: Uint8Array, type = 'image/png', filename?: string) =>
    fetch(`${base}/api/interno/whatsapp/chamados/${id}/anexos?phone=${phone}`, {
      method: 'POST',
      headers: { ...bearer, 'Content-Type': type, ...(filename ? { 'X-Filename': filename } : {}) },
      body,
    })

  test('uploads an image and TI downloads the same bytes', async () => {
    const id = await mk(P1, 'Com foto')
    const res = await upload(id, P1, png, 'image/png', 'foto.png')
    expect(res.status).toBe(201)
    const { id: anexoId } = (await res.json()) as { id: number }
    const { tickets } = (await (await fetch(`${base}/api/tickets`, { headers: attend })).json()) as {
      tickets: { id: number; attachments: unknown[] }[]
    }
    expect(tickets.find((t) => t.id === id)?.attachments).toEqual([
      { id: anexoId, filename: 'foto.png', content_type: 'image/png', size: 8 },
    ])
    const dl = await fetch(`${base}/api/tickets/${id}/anexos/${anexoId}`, { headers: attend })
    expect(dl.status).toBe(200)
    expect(dl.headers.get('content-type')).toBe('image/png')
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(png)
  })

  test('rejects non-image types and files over 5 MB', async () => {
    const id = await mk(P1, 'Rejeitar')
    expect((await upload(id, P1, png, 'text/plain')).status).toBe(400)
    expect((await upload(id, P1, new Uint8Array(5 * 1024 * 1024 + 1), 'image/jpeg')).status).toBe(400)
    expect((await upload(id, P1, new Uint8Array(5 * 1024 * 1024), 'image/jpeg')).status).toBe(201)
  })

  test('sixth attachment is rejected', async () => {
    const id = await mk(P1, 'Muitas fotos')
    for (let i = 0; i < 5; i++) expect((await upload(id, P1, png)).status).toBe(201)
    expect((await upload(id, P1, png)).status).toBe(400)
  })

  test('upload with another phone or unsafe id is 404', async () => {
    const id = await mk(P1, 'Alheio foto')
    expect((await upload(id, P2, png)).status).toBe(404)
    expect((await upload(999999, P1, png)).status).toBe(404)
    expect((await upload(99999999999999999999 as number, P1, png)).status).toBe(404)
  })

  test('an attachment is not served under another ticket id', async () => {
    const a = await mk(P1, 'Ticket A')
    const b = await mk(P1, 'Ticket B')
    const { id: anexoId } = (await (await upload(a, P1, png)).json()) as { id: number }
    expect((await fetch(`${base}/api/tickets/${b}/anexos/${anexoId}`, { headers: attend })).status).toBe(404)
  })

  test('a user without chamados-atender who is not the author cannot download', async () => {
    const id = await mk(P1, 'Privado')
    const { id: anexoId } = (await (await upload(id, P1, png)).json()) as { id: number }
    const ana = authHeaders(['chamados'], 'ana')
    expect((await fetch(`${base}/api/tickets/${id}/anexos/${anexoId}`, { headers: ana })).status).toBe(404)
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

type Notice = { authorization: string | null; body: Record<string, unknown> }

// One stub for the WhatsApp manager; later tasks add the connection routes here.
function startManagerStub() {
  const notices: Notice[] = []
  const disconnects: (string | null)[] = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const path = new URL(req.url).pathname
      if (req.method === 'POST' && path === '/whatsapp/api/interno/avisos') {
        notices.push({ authorization: req.headers.get('authorization'), body: await req.json() })
        return new Response(null, { status: 204 })
      }
      if (path.startsWith('/whatsapp/api/interno/conexao')) {
        if (req.headers.get('authorization') !== 'Bearer tok-test') return new Response('no', { status: 401 })
        if (req.method === 'GET' && path === '/whatsapp/api/interno/conexao') {
          return Response.json({ state: 'desconectado', qr: 'data:image/png;base64,AAAA' })
        }
        if (req.method === 'POST' && path === '/whatsapp/api/interno/conexao/desconectar') {
          disconnects.push(req.headers.get('authorization'))
          return new Response(null, { status: 204 })
        }
      }
      return new Response('not found', { status: 404 })
    },
  })
  const waitForNotices = async (n: number, ms = 2000) => {
    const deadline = Date.now() + ms
    while (notices.length < n && Date.now() < deadline) await Bun.sleep(20)
    return notices
  }
  return { notices, disconnects, url: `http://127.0.0.1:${server.port}`, waitForNotices, stop: () => server.stop(true) }
}

describe('notices to the WhatsApp manager', () => {
  let stub: ReturnType<typeof startManagerStub>
  let srv: Awaited<ReturnType<typeof startChamados>>
  let sectorId: number

  const mkWhatsapp = async (description: string) => {
    const res = await fetch(`${srv.base}/api/interno/whatsapp/chamados`, {
      method: 'POST',
      headers: jsonBearer,
      body: JSON.stringify({ phone: '5511900000003', sectorId, description }),
    })
    return ((await res.json()) as { id: number }).id
  }
  const patch = (id: number, body: Record<string, unknown>) =>
    fetch(`${srv.base}/api/tickets/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...attend },
      body: JSON.stringify(body),
    })
  const comment = (id: number, body: Record<string, unknown>) =>
    fetch(`${srv.base}/api/tickets/${id}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...attend },
      body: JSON.stringify(body),
    })

  beforeAll(async () => {
    stub = startManagerStub()
    srv = await startChamados({ WHATSAPP_INTERNAL_TOKEN: 'tok-test', WHATSAPP_URL: stub.url })
    sectorId = (await seedSectors(srv.base)).TI
  }, 30_000)
  afterAll(() => {
    srv?.stop()
    stub?.stop()
  })

  test('state change on a WhatsApp ticket sends a notice', async () => {
    const id = await mkWhatsapp('Toner acabou')
    expect((await patch(id, { state: 'em_andamento' })).status).toBe(200)
    const got = await stub.waitForNotices(1)
    expect(got[0].authorization).toBe('Bearer tok-test')
    expect(got[0].body).toEqual({
      phone: '5511900000003',
      ticketId: id,
      title: 'Toner acabou',
      state: 'em_andamento',
      comment: null,
    })
  })

  test('visible comment sends a notice with the comment; internal comment sends nothing', async () => {
    const id = await mkWhatsapp('Mouse quebrado')
    const before = stub.notices.length
    expect((await comment(id, { body: 'nota interna', visibleToAuthor: false })).status).toBe(201)
    expect((await comment(id, { body: 'troquei o toner', visibleToAuthor: true })).status).toBe(201)
    const got = await stub.waitForNotices(before + 1)
    expect(got[before].body).toMatchObject({ ticketId: id, state: 'aberto', comment: 'troquei o toner' })
    await Bun.sleep(500)
    expect(stub.notices.length).toBe(before + 1)
  })

  test('PATCH that does not change state sends nothing', async () => {
    const id = await mkWhatsapp('Teclado')
    const before = stub.notices.length
    expect((await patch(id, { assignee: 'carla' })).status).toBe(200)
    expect((await patch(id, { state: 'aberto' })).status).toBe(200)
    await Bun.sleep(500)
    expect(stub.notices.length).toBe(before)
  })

  test('tickets not from WhatsApp send nothing', async () => {
    const res = await fetch(`${srv.base}/api/tickets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(['chamados'], 'ana') },
      body: JSON.stringify({ title: 'Do Ana', description: 'x', priority: 'media', sectorId }),
    })
    expect(res.status).toBe(201)
    const { id } = (await res.json()) as { id: number }
    const before = stub.notices.length
    expect((await patch(id, { state: 'em_andamento' })).status).toBe(200)
    expect((await comment(id, { body: 'oi', visibleToAuthor: true })).status).toBe(201)
    await Bun.sleep(500)
    expect(stub.notices.length).toBe(before)
  })

  test('manager down does not block TI', async () => {
    const dead = await startChamados({
      WHATSAPP_INTERNAL_TOKEN: 'tok-test',
      WHATSAPP_URL: `http://127.0.0.1:${await freePort()}`,
    })
    try {
      const s = (await seedSectors(dead.base)).TI
      const created = await fetch(`${dead.base}/api/interno/whatsapp/chamados`, {
        method: 'POST',
        headers: jsonBearer,
        body: JSON.stringify({ phone: '5511900000003', sectorId: s, description: 'Sem rede' }),
      })
      const { id } = (await created.json()) as { id: number }
      const h = { 'Content-Type': 'application/json', ...attend }
      expect(
        (await fetch(`${dead.base}/api/tickets/${id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ state: 'resolvido' }) })).status,
      ).toBe(200)
      expect(
        (await fetch(`${dead.base}/api/tickets/${id}/comments`, { method: 'POST', headers: h, body: JSON.stringify({ body: 'x', visibleToAuthor: true }) })).status,
      ).toBe(201)
    } finally {
      dead.stop()
    }
  }, 30_000)
})

describe('WhatsApp connection proxy', () => {
  let stub: ReturnType<typeof startManagerStub>
  let srv: Awaited<ReturnType<typeof startChamados>>
  const ana = authHeaders(['chamados'], 'ana')

  beforeAll(async () => {
    stub = startManagerStub()
    srv = await startChamados({ WHATSAPP_INTERNAL_TOKEN: 'tok-test', WHATSAPP_URL: stub.url })
  }, 30_000)
  afterAll(() => {
    srv?.stop()
    stub?.stop()
  })

  test('TI sees the manager connection state', async () => {
    const res = await fetch(`${srv.base}/api/whatsapp/conexao`, { headers: attend })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ state: 'desconectado', qr: 'data:image/png;base64,AAAA' })
  })

  test('requester without chamados-atender gets 403', async () => {
    expect((await fetch(`${srv.base}/api/whatsapp/conexao`, { headers: ana })).status).toBe(403)
    expect(
      (await fetch(`${srv.base}/api/whatsapp/conexao/desconectar`, { method: 'POST', headers: ana })).status,
    ).toBe(403)
  })

  test('disconnect is forwarded', async () => {
    const res = await fetch(`${srv.base}/api/whatsapp/conexao/desconectar`, { method: 'POST', headers: attend })
    expect(res.status).toBe(204)
    expect(stub.disconnects).toEqual(['Bearer tok-test'])
  })

  test('manager down: 502', async () => {
    const dead = await startChamados({
      WHATSAPP_INTERNAL_TOKEN: 'tok-test',
      WHATSAPP_URL: `http://127.0.0.1:${await freePort()}`,
    })
    try {
      const res = await fetch(`${dead.base}/api/whatsapp/conexao`, { headers: attend })
      expect(res.status).toBe(502)
      expect(await res.text()).toBe('Gerenciador do WhatsApp indisponível.')
      expect(
        (await fetch(`${dead.base}/api/whatsapp/conexao/desconectar`, { method: 'POST', headers: attend })).status,
      ).toBe(502)
    } finally {
      dead.stop()
    }
  })
})
