import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createDecipheriv } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { hasGroup } from '@/server/session'

const TEST_SESSION_SECRET = Buffer.from(new Uint8Array(32).fill(7)).toString(
  'base64',
)

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (typeof addr !== 'object' || !addr) {
        server.close()
        reject(new Error('could not bind ephemeral port'))
        return
      }
      const { port } = addr
      server.close((err) => {
        if (err) reject(err)
        else resolve(port)
      })
    })
    server.on('error', reject)
  })
}

async function waitForStdout(
  stream: ReadableStream<Uint8Array>,
  needle: string,
  timeoutMs: number,
): Promise<boolean> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    const { value, done } = await reader.read()
    if (value) buffer += decoder.decode(value)
    if (buffer.includes(needle)) {
      reader.releaseLock()
      return true
    }
    if (done) break
  }

  reader.releaseLock()
  return buffer.includes(needle)
}

function decryptToken(token: string): Record<string, unknown> | null {
  try {
    const buf = Buffer.from(token, 'base64url')
    const key = Buffer.from(TEST_SESSION_SECRET, 'base64')
    const d = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12))
    d.setAuthTag(buf.subarray(buf.length - 16))
    const plain = Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()])
    return JSON.parse(plain.toString('utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}

function startPatrimonioStub() {
  const equipment = [
    { id: 10, assetTag: 'PAT-000010', name: 'Nobreak', status: 'in_use' },
    { id: 11, assetTag: 'PAT-000011', name: 'Monitor', status: 'in_stock' },
  ]
  return Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const url = new URL(req.url)
      // mirrors patrimonio's openEquipmentLookup: read-only token, own audience
      const bearer = /^Bearer (\S+)$/.exec(req.headers.get('authorization') ?? '')?.[1]
      const lookup = bearer ? decryptToken(bearer) : null
      const now = Math.floor(Date.now() / 1000)
      if (
        lookup?.aud !== 'patrimonio-equipment' ||
        typeof lookup.exp !== 'number' ||
        lookup.exp > now + 60 ||
        now >= lookup.exp ||
        req.headers.get('cookie')
      ) {
        return new Response('Não autorizado.', { status: 401 })
      }
      if (url.pathname === '/patrimonio/api/equipment' && req.method === 'GET') {
        const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
        const items = q
          ? equipment.filter(
              (item) =>
                item.assetTag.toLowerCase().includes(q) || item.name.toLowerCase().includes(q),
            )
          : equipment
        return Response.json({ items, total: items.length })
      }
      return new Response('Not Found', { status: 404 })
    },
  })
}

// What nginx forwards after the auth service accepted the session.
function authHeaders(groups: string[], id: string, name = id): Record<string, string> {
  return {
    'X-User-Id': id,
    'X-User-Login': id,
    'X-User-Name': encodeURIComponent(name),
    'X-User-Groups': groups.join(','),
  }
}

describe('tickets API', () => {
  let port: number
  let proc: ReturnType<typeof Bun.spawn>
  let dbDir: string
  let patrimonio: ReturnType<typeof startPatrimonioStub>

  beforeAll(async () => {
    process.env.SESSION_SECRET = TEST_SESSION_SECRET
    patrimonio = startPatrimonioStub()
    port = await freePort()
    const dataRoot = join(process.cwd(), 'data', 'test-tmp')
    mkdirSync(dataRoot, { recursive: true })
    dbDir = mkdtempSync(join(dataRoot, 'tickets-'))
    const dbPath = join(dbDir, 'chamados.db')

    const { DATABASE_URL: _db, ...baseEnv } = process.env
    proc = Bun.spawn(['bun', 'src/server/index.ts'], {
      cwd: process.cwd(),
      env: {
        ...baseEnv,
        PORT: String(port),
        CHAMADOS_DB: dbPath,
        SESSION_SECRET: TEST_SESSION_SECRET,
        PATRIMONIO_URL: `http://127.0.0.1:${patrimonio.port}`,
      },
      stdout: 'pipe',
      stderr: 'pipe',
    })

    const ready = await waitForStdout(proc.stdout, 'Chamados ouvindo', 20_000)
    if (!ready) {
      const err = await new Response(proc.stderr).text()
      throw new Error(`server did not start: ${err}`)
    }

    const attend = authHeaders(['chamados', 'chamados-atender'], 'carla')
    for (const body of [
      { name: 'TI', description: '', active: true },
      { name: 'Arquivo', description: 'Inativo', active: false },
    ]) {
      const created = await fetch(`http://127.0.0.1:${port}/chamados/api/sectors`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...attend },
        body: JSON.stringify(body),
      })
      if (created.status !== 201) {
        throw new Error(`sector seed failed: ${await created.text()}`)
      }
    }
  }, 30_000)

  afterAll(async () => {
    if (proc) {
      proc.kill()
      await proc.exited
    }
    patrimonio?.stop(true)
    if (dbDir) {
      rmSync(dbDir, { recursive: true, force: true })
    }
  })

  test('hasGroup chamados-atender requires chamados parent', () => {
    expect(hasGroup(['chamados-atender'], 'chamados-atender')).toBe(false)
    expect(hasGroup(['chamados', 'chamados-atender'], 'chamados-atender')).toBe(
      true,
    )
  })

  test('POST /chamados/api/tickets without cookie returns 401', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/chamados/api/tickets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Falha de rede',
        description: 'Sem acesso',
        priority: 'alta',
        sectorId: 1,
      }),
    })
    expect(res.status).toBe(401)
  })

  test('creates ticket as ana', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/chamados/api/tickets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(['chamados'], 'ana'),
      },
      body: JSON.stringify({
        title: 'Impressora parada',
        description: 'Não imprime',
        priority: 'media',
        sectorId: 1,
      }),
    })
    expect(res.status).toBe(201)
    const body = (await res.json()) as { author: string; state: string }
    expect(body.author).toBe('ana')
    expect(body.state).toBe('aberto')
    expect((body as { sector: string; sector_id: number }).sector).toBe('TI')
    expect((body as { sector_id: number }).sector_id).toBe(1)
  })

  test('sector is required and must be a known sector', async () => {
    const missing = await fetch(`http://127.0.0.1:${port}/chamados/api/tickets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(['chamados'], 'ana'),
      },
      body: JSON.stringify({
        title: 'Sem setor',
        description: 'Faltou o setor',
        priority: 'baixa',
      }),
    })
    expect(missing.status).toBe(400)
    expect(await missing.text()).toBe('Informe o setor atendido.')

    const invalid = await fetch(`http://127.0.0.1:${port}/chamados/api/tickets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(['chamados'], 'ana'),
      },
      body: JSON.stringify({
        title: 'Setor ruim',
        description: 'Não existe',
        priority: 'baixa',
        sectorId: 999,
      }),
    })
    expect(invalid.status).toBe(400)
    expect(await invalid.text()).toBe('Setor inválido.')

    const inactive = await fetch(`http://127.0.0.1:${port}/chamados/api/tickets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(['chamados'], 'ana'),
      },
      body: JSON.stringify({
        title: 'Setor inativo',
        description: 'Não pode',
        priority: 'baixa',
        sectorId: 2,
      }),
    })
    expect(inactive.status).toBe(400)
    expect(await inactive.text()).toBe('Setor inválido.')
  })

  test('sectors are stored by chamados', async () => {
    const list = await fetch(`http://127.0.0.1:${port}/chamados/api/sectors`, {
      headers: { ...authHeaders(['chamados'], 'ana') },
    })
    expect(list.status).toBe(200)
    const listed = (await list.json()) as {
      canManage: boolean
      sectors: { id: number; name: string }[]
    }
    expect(listed.canManage).toBe(false)
    expect(listed.sectors.map((item) => item.name)).toEqual(['TI'])

    const denied = await fetch(`http://127.0.0.1:${port}/chamados/api/sectors`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(['chamados'], 'ana'),
      },
      body: JSON.stringify({ name: 'Financeiro', description: '', active: true }),
    })
    expect(denied.status).toBe(403)

    const attend = authHeaders(['chamados', 'chamados-atender'], 'carla')
    const created = await fetch(`http://127.0.0.1:${port}/chamados/api/sectors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...attend },
      body: JSON.stringify({
        name: 'Financeiro',
        description: 'Contas',
        active: true,
      }),
    })
    expect(created.status).toBe(201)
    const sector = (await created.json()) as { id: number; name: string }
    expect(sector.name).toBe('Financeiro')

    const duplicate = await fetch(`http://127.0.0.1:${port}/chamados/api/sectors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...attend },
      body: JSON.stringify({ name: 'financeiro', description: '', active: true }),
    })
    expect(duplicate.status).toBe(400)
    expect(await duplicate.text()).toBe('Já existe um setor com este nome.')

    const ticket = await fetch(`http://127.0.0.1:${port}/chamados/api/tickets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...attend },
      body: JSON.stringify({
        title: 'Setor com chamado',
        description: 'Não pode excluir',
        priority: 'baixa',
        sectorId: sector.id,
      }),
    })
    expect(ticket.status).toBe(201)

    const blocked = await fetch(
      `http://127.0.0.1:${port}/chamados/api/sectors/${sector.id}`,
      { method: 'DELETE', headers: { ...attend } },
    )
    expect(blocked.status).toBe(400)
    expect(await blocked.text()).toBe(
      'Não é possível excluir: há chamados neste setor. Inative o setor.',
    )

    const all = await fetch(
      `http://127.0.0.1:${port}/chamados/api/sectors?includeInactive=true`,
      { headers: { ...attend } },
    )
    const allBody = (await all.json()) as { canManage: boolean; sectors: { name: string }[] }
    expect(allBody.canManage).toBe(true)
    expect(allBody.sectors.map((item) => item.name)).toEqual(['Arquivo', 'Financeiro', 'TI'])
  })

  test('alreadyFinished creates the ticket as resolvido', async () => {
    const finished = await fetch(`http://127.0.0.1:${port}/chamados/api/tickets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(['chamados'], 'ana'),
      },
      body: JSON.stringify({
        title: 'Troca de teclado',
        description: 'Atendimento feito na sala',
        priority: 'baixa',
        sectorId: 1,
        alreadyFinished: true,
      }),
    })
    expect(finished.status).toBe(201)
    const finishedBody = (await finished.json()) as { state: string }
    expect(finishedBody.state).toBe('resolvido')

    const stillOpen = await fetch(`http://127.0.0.1:${port}/chamados/api/tickets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(['chamados'], 'ana'),
      },
      body: JSON.stringify({
        title: 'Monitor piscando',
        description: 'Ainda não foi visto',
        priority: 'media',
        sectorId: 1,
        alreadyFinished: false,
      }),
    })
    expect(stillOpen.status).toBe(201)
    const openBody = (await stillOpen.json()) as { state: string }
    expect(openBody.state).toBe('aberto')

    const invalid = await fetch(`http://127.0.0.1:${port}/chamados/api/tickets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(['chamados'], 'ana'),
      },
      body: JSON.stringify({
        title: 'Valor ruim',
        description: 'Não é booleano',
        priority: 'baixa',
        sectorId: 1,
        alreadyFinished: 'sim',
      }),
    })
    expect(invalid.status).toBe(400)
    expect(await invalid.text()).toBe('Já finalizado inválido.')
  })

  test('visibility per author and attend group', async () => {
    const createBruno = await fetch(
      `http://127.0.0.1:${port}/chamados/api/tickets`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(['chamados'], 'bruno'),
        },
        body: JSON.stringify({
          title: 'VPN',
          description: 'Não conecta',
          priority: 'alta',
        sectorId: 1,
        }),
      },
    )
    expect(createBruno.status).toBe(201)

    const anaList = await fetch(
      `http://127.0.0.1:${port}/chamados/api/tickets`,
      { headers: { ...authHeaders(['chamados'], 'ana') } },
    )
    const anaBody = (await anaList.json()) as {
      tickets: { author: string }[]
    }
    expect(anaBody.tickets.some((t) => t.author === 'bruno')).toBe(false)
    expect(anaBody.tickets.some((t) => t.author === 'ana')).toBe(true)

    const brunoList = await fetch(
      `http://127.0.0.1:${port}/chamados/api/tickets`,
      { headers: { ...authHeaders(['chamados'], 'bruno') } },
    )
    const brunoBody = (await brunoList.json()) as {
      tickets: { author: string }[]
    }
    expect(brunoBody.tickets.some((t) => t.author === 'bruno')).toBe(true)

    const attendList = await fetch(
      `http://127.0.0.1:${port}/chamados/api/tickets`,
      {
        headers: {
          ...authHeaders(['chamados', 'chamados-atender'], 'ana'),
        },
      },
    )
    const attendBody = (await attendList.json()) as {
      tickets: { author: string }[]
    }
    expect(attendBody.tickets.some((t) => t.author === 'bruno')).toBe(true)
    expect(attendBody.tickets.some((t) => t.author === 'ana')).toBe(true)
  })

  test('PATCH state permissions', async () => {
    const listRes = await fetch(
      `http://127.0.0.1:${port}/chamados/api/tickets`,
      { headers: { ...authHeaders(['chamados'], 'ana') } },
    )
    const listBody = (await listRes.json()) as { tickets: { id: number }[] }
    const ticketId = listBody.tickets.find(() => true)?.id
    expect(ticketId).toBeDefined()

    const forbidden = await fetch(
      `http://127.0.0.1:${port}/chamados/api/tickets/${ticketId}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(['chamados'], 'ana'),
        },
        body: JSON.stringify({ state: 'em_andamento' }),
      },
    )
    expect(forbidden.status).toBe(403)
    expect(await forbidden.text()).toBe('Sem permissão para atender.')

    const allowed = await fetch(
      `http://127.0.0.1:${port}/chamados/api/tickets/${ticketId}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(['chamados', 'chamados-atender'], 'ana'),
        },
        body: JSON.stringify({ state: 'em_andamento' }),
      },
    )
    expect(allowed.status).toBe(200)
    const patched = (await allowed.json()) as { state: string }
    expect(patched.state).toBe('em_andamento')
  })

  test('no identity returns 401, identity without the chamados group returns 403', async () => {
    const url = `http://127.0.0.1:${port}/chamados/api/tickets`
    const anonymous = await fetch(url)
    expect(anonymous.status).toBe(401)
    expect(await anonymous.text()).toBe('Não autorizado.')

    const noAccess = await fetch(url, { headers: authHeaders(['wiki'], 'zeca') })
    expect(noAccess.status).toBe(403)
    expect(await noAccess.text()).toBe('Sem acesso.')
  })

  test('GET /chamados/api/health is open; other methods are not', async () => {
    const url = `http://127.0.0.1:${port}/chamados/api/health`
    const res = await fetch(url)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({})
    expect((await fetch(url, { method: 'POST' })).status).toBe(401)
  })

  test('ticket and comment store the author name from X-User-Name', async () => {
    const base = `http://127.0.0.1:${port}/chamados/api`
    const headers = {
      'Content-Type': 'application/json',
      ...authHeaders(['chamados'], 'joao-id', 'João Conceição'),
    }
    const created = await fetch(`${base}/tickets`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'Teclado',
        description: 'Falha nas teclas',
        priority: 'baixa',
        sectorId: 1,
      }),
    })
    expect(created.status).toBe(201)
    const ticket = (await created.json()) as { id: number; author: string; authorName: string | null }
    expect(ticket.author).toBe('joao-id')
    expect(ticket.authorName).toBe('João Conceição')

    const comment = await fetch(`${base}/tickets/${ticket.id}/comments`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ body: 'Ainda falhando' }),
    })
    expect(comment.status).toBe(201)
    expect(((await comment.json()) as { authorName: string | null }).authorName).toBe('João Conceição')

    const listed = await fetch(`${base}/tickets`, { headers })
    const { tickets } = (await listed.json()) as {
      tickets: { id: number; authorName: string | null; comments: { authorName: string | null }[] }[]
    }
    const found = tickets.find((t) => t.id === ticket.id)
    expect(found?.authorName).toBe('João Conceição')
    expect(found?.comments[0]?.authorName).toBe('João Conceição')
  })

  test('POST comment as ana on her ticket', async () => {
    const listRes = await fetch(
      `http://127.0.0.1:${port}/chamados/api/tickets`,
      { headers: { ...authHeaders(['chamados'], 'ana') } },
    )
    const listBody = (await listRes.json()) as { tickets: { id: number }[] }
    const ticketId = listBody.tickets.find(() => true)?.id
    expect(ticketId).toBeDefined()

    const res = await fetch(
      `http://127.0.0.1:${port}/chamados/api/tickets/${ticketId}/comments`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(['chamados'], 'ana'),
        },
        body: JSON.stringify({ body: 'Atualização do solicitante' }),
      },
    )
    expect(res.status).toBe(201)
    const comment = (await res.json()) as { author: string }
    expect(comment.author).toBe('ana')
  })

  test('asset number is optional and omits maintenance fields', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/chamados/api/tickets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(['chamados'], 'ana'),
      },
      body: JSON.stringify({
        title: 'Sem patrimônio',
        description: 'Chamado comum',
        priority: 'baixa',
        sectorId: 1,
        assetTag: '   ',
      }),
    })
    expect(res.status).toBe(201)
    const body = (await res.json()) as { asset_tag: string | null; problem: string | null }
    expect(body.asset_tag).toBeNull()
    expect(body.problem).toBeNull()
  })

  test('asset number requires the same maintenance fields', async () => {
    const missing = await fetch(`http://127.0.0.1:${port}/chamados/api/tickets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(['chamados'], 'ana'),
      },
      body: JSON.stringify({
        title: 'Manutenção incompleta',
        description: 'Falta o problema',
        priority: 'alta',
        sectorId: 1,
        assetTag: 'PAT-000010',
        maintenanceType: 'corrective',
        openedOn: '2020-01-15',
      }),
    })
    expect(missing.status).toBe(400)
    expect(await missing.text()).toBe('Informe o problema da manutenção.')

    const future = await fetch(`http://127.0.0.1:${port}/chamados/api/tickets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(['chamados'], 'ana'),
      },
      body: JSON.stringify({
        title: 'Data futura',
        description: 'Não pode',
        priority: 'alta',
        sectorId: 1,
        assetTag: 'PAT-000010',
        maintenanceType: 'preventive',
        openedOn: '2999-01-01',
        problem: 'Troca preventiva',
      }),
    })
    expect(future.status).toBe(400)
    expect(await future.text()).toBe('Data de abertura não pode ser futura.')

    const badCost = await fetch(`http://127.0.0.1:${port}/chamados/api/tickets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(['chamados'], 'ana'),
      },
      body: JSON.stringify({
        title: 'Custo ruim',
        description: 'Valor inválido',
        priority: 'media',
        sectorId: 1,
        assetTag: 'PAT-000010',
        maintenanceType: 'corrective',
        openedOn: '2020-01-15',
        problem: 'Não liga',
        cost: 'abc',
      }),
    })
    expect(badCost.status).toBe(400)
    expect(await badCost.text()).toBe('Custo inválido.')

    const created = await fetch(`http://127.0.0.1:${port}/chamados/api/tickets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(['chamados'], 'ana'),
      },
      body: JSON.stringify({
        title: 'Notebook em manutenção',
        description: 'Equipamento do setor',
        priority: 'alta',
        sectorId: 1,
        assetTag: 'PAT-000010',
        maintenanceType: 'corrective',
        openedOn: '2020-01-15',
        problem: 'Não liga',
        cost: '1.234,56',
        serviceProvider: 'Assistência Central',
      }),
    })
    const unknown = await fetch(`http://127.0.0.1:${port}/chamados/api/tickets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(['chamados'], 'ana'),
      },
      body: JSON.stringify({
        title: 'Patrimônio inexistente',
        description: 'Não está no patrimônio',
        priority: 'baixa',
        sectorId: 1,
        assetTag: 'PAT-999999',
        maintenanceType: 'corrective',
        openedOn: '2020-01-15',
        problem: 'Não existe',
      }),
    })
    expect(unknown.status).toBe(400)
    expect(await unknown.text()).toBe('Equipamento não encontrado no patrimônio.')

    const found = await fetch(
      `http://127.0.0.1:${port}/chamados/api/equipment?q=nobreak`,
      { headers: { ...authHeaders(['chamados'], 'ana') } },
    )
    expect(found.status).toBe(200)
    const hits = (await found.json()) as { items: { assetTag: string }[] }
    expect(hits.items.map((item) => item.assetTag)).toEqual(['PAT-000010'])

    expect(created.status).toBe(201)
    const ticket = (await created.json()) as {
      asset_tag: string
      maintenance_type: string
      opened_on: string
      problem: string
      cost_cents: number
      service_provider: string
    }
    expect(ticket.asset_tag).toBe('PAT-000010')
    expect(ticket.maintenance_type).toBe('corrective')
    expect(ticket.opened_on).toBe('2020-01-15')
    expect(ticket.problem).toBe('Não liga')
    expect(ticket.cost_cents).toBe(123456)
    expect(ticket.service_provider).toBe('Assistência Central')
  })
})