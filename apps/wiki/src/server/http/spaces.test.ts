import { expect } from 'bun:test'
import { useTestDatabase } from '../db/test-db'
import { call, headersFor, makeHandler } from './test-helpers'

const db = useTestDatabase()
const handler = () => makeHandler(db.sql())
const ROOT = ['wiki', 'wiki-geral-editar']
const get = (path: string, groups: string[]) => call(handler(), 'GET', path, { headers: headersFor(groups) })
const post = (body: unknown, groups = ROOT) =>
  call(handler(), 'POST', '/wiki/api/admin/spaces', { headers: headersFor(groups), body })
const patch = (id: string, body: unknown, groups = ROOT) =>
  call(handler(), 'PATCH', `/wiki/api/admin/spaces/${id}`, { headers: headersFor(groups), body })
const valid = { key: 'compras', name: 'Compras', color: '#0f766e', description: 'Setor' }

async function reset() {
  await db.sql()`DELETE FROM kb_spaces WHERE key <> 'home'`
}

db.test('ator wiki ve so Home, sem canEdit e sem grupos', async () => {
  await reset()
  const res = await get('/wiki/api/spaces', ['wiki'])
  expect(res.status).toBe(200)
  const list = await res.json()
  expect(list).toHaveLength(1)
  expect(list[0]).toMatchObject({ key: 'home', name: 'Home', color: '#1d4ed8', description: '', canEdit: false })
  expect(Object.keys(list[0]).sort()).toEqual(['canEdit', 'color', 'description', 'id', 'key', 'name'])
})

db.test('editor de compras ve compras com canEdit true', async () => {
  await reset()
  expect((await post(valid)).status).toBe(201)
  const list = await (await get('/wiki/api/spaces', ['wiki', 'wiki-compras', 'wiki-compras-editar'])).json()
  expect(list.map((s: { key: string }) => s.key).sort()).toEqual(['compras', 'home'])
  expect(list.find((s: { key: string }) => s.key === 'compras').canEdit).toBe(true)
  expect(list.find((s: { key: string }) => s.key === 'home').canEdit).toBe(false)
  const reader = await (await get('/wiki/api/spaces', ['wiki', 'wiki-compras'])).json()
  expect(reader.find((s: { key: string }) => s.key === 'compras').canEdit).toBe(false)
})

db.test('root ve tudo; admin traz readGroup e editGroup', async () => {
  await reset()
  await post(valid)
  const list = await (await get('/wiki/api/spaces', ['wiki', 'wiki-geral-editar'])).json()
  expect(list).toHaveLength(2)
  expect(list.every((s: { canEdit: boolean }) => s.canEdit)).toBe(true)
  const admin = await (await get('/wiki/api/admin/spaces', ROOT)).json()
  const by = Object.fromEntries(admin.map((s: { key: string }) => [s.key, s]))
  expect(by.compras).toMatchObject({ readGroup: 'wiki-compras', editGroup: 'wiki-compras-editar' })
  expect(by.home).toMatchObject({ readGroup: 'wiki', editGroup: 'wiki-geral-editar' })
})

db.test('ordem pt-BR sensivel a acento, insensivel a maiuscula', async () => {
  await reset()
  const names = ['Beta', 'Álvaro', 'alfa', 'Zeta']
  for (const [i, name] of names.entries()) {
    expect((await post({ ...valid, key: `k${i}`, name })).status).toBe(201)
  }
  const list = await (await get('/wiki/api/spaces', ROOT)).json()
  expect(list.map((s: { name: string }) => s.name)).toEqual(['alfa', 'Álvaro', 'Beta', 'Home', 'Zeta'])
  const admin = await (await get('/wiki/api/admin/spaces', ROOT)).json()
  expect(admin.map((s: { name: string }) => s.name)).toEqual(['alfa', 'Álvaro', 'Beta', 'Home', 'Zeta'])
})

db.test('rotas de gestao sem root: 404', async () => {
  await reset()
  for (const [m, p] of [['GET', '/wiki/api/admin/spaces'], ['POST', '/wiki/api/admin/spaces'], ['PATCH', '/wiki/api/admin/spaces/x']] as const) {
    const res = await call(handler(), m, p, { headers: headersFor(['wiki', 'wiki-compras-editar']), body: valid })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'nao-encontrado' })
  }
  expect((await db.sql()`SELECT count(*)::int AS n FROM kb_spaces`)[0].n).toBe(1)
})

db.test('POST com chave invalida: 400 chave-invalida', async () => {
  await reset()
  for (const key of ['Home', 'home', 'geral', 'wiki', 'api', 'espacos', 'assets', 'compras-editar', '../x', '', 'a'.repeat(41), 7, null]) {
    const res = await post({ ...valid, key })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'chave-invalida' })
  }
})

db.test('POST: corpo e campos invalidos', async () => {
  await reset()
  const expectErr = async (res: Response, code: string) => {
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: code })
  }
  await expectErr(await call(handler(), 'POST', '/wiki/api/admin/spaces', { headers: headersFor(ROOT), rawBody: '{nope' }), 'chave-invalida')
  await expectErr(await post([]), 'chave-invalida')
  await expectErr(await post({ ...valid, name: 5 }), 'chave-invalida')
  await expectErr(await post({ ...valid, name: '   ' }), 'titulo-vazio')
  await expectErr(await post({ ...valid, name: 'x'.repeat(81) }), 'titulo-vazio')
  await expectErr(await post({ ...valid, color: '#ffffff' }), 'chave-invalida')
  await expectErr(await post({ ...valid, description: 'd'.repeat(501) }), 'chave-invalida')
  await expectErr(await post({ ...valid, description: undefined }), 'chave-invalida')
})

db.test('POST: nome com trim, descricao 500 aceita, 201 com grupos', async () => {
  await reset()
  const res = await post({ ...valid, name: '  Compras  ', description: ` ${'d'.repeat(500)} ` })
  expect(res.status).toBe(201)
  const body = await res.json()
  expect(body).toMatchObject({ key: 'compras', name: 'Compras', readGroup: 'wiki-compras', editGroup: 'wiki-compras-editar' })
  expect(body.description).toHaveLength(500)
  expect(body.id).toMatch(/^[0-9a-f-]{36}$/)
})

db.test('POST: chave repetida 400 chave-repetida sem vazar constraint', async () => {
  await reset()
  await post(valid)
  const res = await post({ ...valid, name: 'Outro' })
  expect(res.status).toBe(400)
  expect(await res.json()).toEqual({ error: 'chave-repetida' })
})

db.test('PATCH: atualiza descricao, cor e nome', async () => {
  await reset()
  const created = await (await post(valid)).json()
  const res = await patch(created.id, { name: ' Novo ', color: '#be123c', description: ' Nova ' })
  expect(res.status).toBe(200)
  expect(await res.json()).toMatchObject({
    id: created.id, key: 'compras', name: 'Novo', color: '#be123c', description: 'Nova',
    readGroup: 'wiki-compras', editGroup: 'wiki-compras-editar',
  })
  const partial = await (await patch(created.id, { description: 'so isso' })).json()
  expect(partial).toMatchObject({ name: 'Novo', color: '#be123c', description: 'so isso' })
})

db.test('PATCH: key e 400; Home com name e 400; Home aceita cor e descricao', async () => {
  await reset()
  const created = await (await post(valid)).json()
  const [home] = await db.sql()`SELECT id FROM kb_spaces WHERE key = 'home'`
  for (const [id, body] of [[created.id, { key: 'outra' }], [created.id, { key: 'compras' }], [home.id, { name: 'Casa' }], [created.id, { color: 'vermelho' }], [created.id, { name: '' }]] as const) {
    const res = await patch(id, body)
    expect(res.status).toBe(400)
  }
  expect((await (await patch(home.id, { key: 'x' })).json())).toEqual({ error: 'chave-invalida' })
  const ok = await patch(home.id, { color: '#44403c', description: 'Inicio' })
  expect(ok.status).toBe(200)
  expect(await ok.json()).toMatchObject({ key: 'home', name: 'Home', color: '#44403c', readGroup: 'wiki' })
  const [row] = await db.sql()`SELECT key FROM kb_spaces WHERE id = ${created.id}`
  expect(row.key).toBe('compras')
})

db.test('PATCH: id desconhecido ou nao-uuid: 404', async () => {
  await reset()
  for (const id of ['00000000-0000-0000-0000-000000000000', 'nao-uuid']) {
    const res = await patch(id, { description: 'x' })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'nao-encontrado' })
  }
})

// --- members ---
const DIR = [
  { id: 'u9', login: 'ana', name: 'Ana', active: true },
  { id: 'u8', login: 'bia', name: 'Bia', active: false },
]
const dirFetch = (async () => Response.json(DIR)) as unknown as typeof fetch
const mHandler = (f: typeof fetch = dirFetch) => makeHandler(db.sql(), f)
const mcall = (method: string, path: string, groups = ROOT, body?: unknown, f?: typeof fetch) =>
  call(mHandler(f), method, path, { headers: headersFor(groups, 'root'), body })
async function space(key: string) {
  await db.sql()`DELETE FROM kb_spaces WHERE key = ${key}`
  return (await (await post({ ...valid, key })).json()).id as string
}
const spacesOf = async (id: string) =>
  (await (await call(mHandler(), 'GET', '/wiki/api/spaces', { headers: headersFor(['wiki', 'wiki-almoxarifado'], id) })).json()) as {
    key: string
    canEdit: boolean
  }[]

db.test('a member reads the space without the setor group', async () => {
  await reset()
  const id = await space('financeiro')
  expect((await mcall('PUT', `/wiki/api/admin/spaces/${id}/members/u9`, ROOT, { canEdit: false })).status).toBe(204)
  const fin = (await spacesOf('u9')).find((s) => s.key === 'financeiro')
  expect(fin?.canEdit).toBe(false)
})

db.test('edit membership allows editing', async () => {
  await reset()
  const id = await space('financeiro')
  await mcall('PUT', `/wiki/api/admin/spaces/${id}/members/u9`, ROOT, { canEdit: true })
  expect((await spacesOf('u9')).find((s) => s.key === 'financeiro')?.canEdit).toBe(true)
  await mcall('PUT', `/wiki/api/admin/spaces/${id}/members/u9`, ROOT, { canEdit: false })
  expect((await spacesOf('u9')).find((s) => s.key === 'financeiro')?.canEdit).toBe(false)
})

db.test('removing a member revokes access', async () => {
  await reset()
  const id = await space('financeiro')
  await mcall('PUT', `/wiki/api/admin/spaces/${id}/members/u9`, ROOT, { canEdit: false })
  expect((await mcall('DELETE', `/wiki/api/admin/spaces/${id}/members/u9`)).status).toBe(204)
  expect((await spacesOf('u9')).map((s) => s.key)).toEqual(['home'])
})

db.test('home refuses members', async () => {
  const [home] = await db.sql()`SELECT id FROM kb_spaces WHERE key = 'home'`
  const res = await mcall('PUT', `/wiki/api/admin/spaces/${home.id}/members/u9`, ROOT, { canEdit: false })
  expect(res.status).toBe(400)
  expect(await res.json()).toEqual({ error: 'home-sem-membros' })
})

db.test('non-root cannot manage members (404, like other admin routes)', async () => {
  await reset()
  const id = await space('financeiro')
  for (const [m, p] of [
    ['GET', `/wiki/api/admin/spaces/${id}/members`],
    ['PUT', `/wiki/api/admin/spaces/${id}/members/u9`],
    ['DELETE', `/wiki/api/admin/spaces/${id}/members/u9`],
    ['GET', '/wiki/api/admin/users'],
  ] as const) {
    expect((await mcall(m, p, ['wiki', 'wiki-financeiro-editar'], { canEdit: true })).status).toBe(404)
  }
})

db.test('members list resolves names from the directory; removed users are labeled', async () => {
  await reset()
  const id = await space('financeiro')
  await db.sql()`INSERT INTO kb_space_members (space_id, user_id, can_edit) VALUES (${id}, 'u9', true), (${id}, 'gone', false)`
  const res = await mcall('GET', `/wiki/api/admin/spaces/${id}/members`)
  expect(await res.json()).toEqual([
    { userId: 'gone', login: '', name: '(usuário removido)', canEdit: false },
    { userId: 'u9', login: 'ana', name: 'Ana', canEdit: true },
  ])
})

db.test('PUT validates user and body; users route lists active only', async () => {
  await reset()
  const id = await space('financeiro')
  for (const u of ['u8', 'unknown']) {
    const res = await mcall('PUT', `/wiki/api/admin/spaces/${id}/members/${u}`, ROOT, { canEdit: false })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'usuario-invalido' })
  }
  for (const canEdit of ['true', 1, undefined]) {
    expect((await mcall('PUT', `/wiki/api/admin/spaces/${id}/members/u9`, ROOT, { canEdit })).status).toBe(400)
  }
  expect(await (await mcall('GET', '/wiki/api/admin/users')).json()).toEqual([{ id: 'u9', login: 'ana', name: 'Ana' }])
})

db.test('directory failure answers 502 diretorio-indisponivel', async () => {
  await reset()
  const id = await space('financeiro')
  const bad = (async () => new Response('x', { status: 500 })) as unknown as typeof fetch
  const down = (async () => {
    throw new Error('ECONNREFUSED')
  }) as unknown as typeof fetch
  for (const f of [bad, down]) {
    for (const [m, p] of [
      ['GET', `/wiki/api/admin/spaces/${id}/members`],
      ['PUT', `/wiki/api/admin/spaces/${id}/members/u9`],
      ['GET', '/wiki/api/admin/users'],
    ] as const) {
      const res = await mcall(m, p, ROOT, { canEdit: false }, f)
      expect(res.status).toBe(502)
      expect(await res.json()).toEqual({ error: 'diretorio-indisponivel' })
    }
  }
})
