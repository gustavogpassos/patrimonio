import { expect, spyOn } from 'bun:test'
import { useTestDatabase } from '../db/test-db'
import { cookieFor, ENV, makeHandler, ORIGIN } from './test-helpers'

const db = useTestDatabase()
const ROOT = ['wiki', 'wiki-geral-editar']
const FIN = ['wiki', 'wiki-financeiro']
const ALMOX = ['wiki', 'wiki-almoxarifado']

type R = Record<string, any>
const get = (path: string, groups: string[]) =>
  makeHandler(db.sql())(new Request(ORIGIN + path, { headers: { cookie: cookieFor(groups) } }))
const resolve = (path: string, groups: string[]) => get(`/wiki/api/resolve?path=${encodeURIComponent(path)}`, groups)
const search = (q: string, groups: string[]) => get(`/wiki/api/search?q=${encodeURIComponent(q)}`, groups)
const results = async (q: string, groups: string[]) => ((await (await search(q, groups)).json()) as R).results as R[]

const ids: Record<string, string> = {}
async function node(key: string, parent: string | null, kind: string, title: string, slug: string, body: string | null) {
  const sql = db.sql()
  const [space] = await sql`SELECT id FROM kb_spaces WHERE key = ${key}`
  const [row] = await sql`
    INSERT INTO kb_nodes (space_id, parent_id, kind, title, slug, page_type, body_html, updated_by_sub, updated_by_name)
    VALUES (${space.id}, ${parent}, ${kind}, ${title}, ${slug}, ${kind === 'page' ? 'tutorial' : null}, ${body}, 'u1', 'N')
    RETURNING id`
  ids[slug] = row.id
  return row.id as string
}

async function seed() {
  const sql = db.sql()
  await sql`DELETE FROM kb_nodes`
  await sql`DELETE FROM kb_spaces WHERE key <> 'home'`
  for (const [key, name] of [['financeiro', 'Financeiro'], ['almoxarifado', 'Almoxarifado']]) {
    await sql`INSERT INTO kb_spaces (key, name, color, description) VALUES (${key}, ${name}, '#0f766e', '')`
  }
  await node('financeiro', null, 'page', 'Fechamento', 'fechamento', '<p>balancete trimestral</p>')
  await node('financeiro', null, 'page', 'Orcamento anual', 'orcamento', '<p>previsao</p>')
  await node('financeiro', null, 'page', 'Links', 'links', '<p><a href="https://exemplo.com/zzqwhref">ver</a></p>')
  const folder = await node('almoxarifado', null, 'folder', 'Estoque', 'estoque', null)
  const sub = await node('almoxarifado', folder, 'folder', 'Itens', 'itens', null)
  await node('almoxarifado', sub, 'page', 'Parafusos', 'parafusos', '<p>caixa de parafusos</p>')
  await node('almoxarifado', null, 'page', 'Inventario', 'inventario', '<p>contagem mensal</p>')
}

const MISSING_HOME = { kind: 'missing', redirect: '/wiki/home' }

db.test('resolve: setup', async () => {
  await seed()
})

db.test('resolve: unreadable page is missing /wiki/home, no ids or titles', async () => {
  const res = await resolve('financeiro/fechamento', ALMOX)
  expect(res.status).toBe(200)
  const text = await res.text()
  expect(JSON.parse(text)).toEqual(MISSING_HOME)
  expect(text).not.toContain('pageId')
  expect(text).not.toContain('Fechamento')
})

db.test('resolve: readable page, folder, nested folder, space', async () => {
  expect(await (await resolve('financeiro/fechamento', FIN)).json()).toEqual({ kind: 'page', pageId: ids.fechamento })
  expect(await (await resolve('almoxarifado/estoque', ALMOX)).json()).toEqual({ kind: 'folder', spaceKey: 'almoxarifado', folderId: ids.estoque })
  expect(await (await resolve('almoxarifado/estoque/itens', ALMOX)).json()).toEqual({ kind: 'folder', spaceKey: 'almoxarifado', folderId: ids.itens })
  expect(await (await resolve('almoxarifado/estoque/itens/parafusos', ALMOX)).json()).toEqual({ kind: 'page', pageId: ids.parafusos })
  expect(await (await resolve('almoxarifado', ALMOX)).json()).toEqual({ kind: 'space', spaceKey: 'almoxarifado' })
  expect(await (await resolve('financeiro/fechamento', ROOT)).json()).toEqual({ kind: 'page', pageId: ids.fechamento })
})

db.test('resolve: missing inside readable space redirects to the space', async () => {
  expect(await (await resolve('almoxarifado/nada', ALMOX)).json()).toEqual({ kind: 'missing', redirect: '/wiki/almoxarifado' })
  // page used as a folder
  expect(await (await resolve('almoxarifado/inventario/x', ALMOX)).json()).toEqual({ kind: 'missing', redirect: '/wiki/almoxarifado' })
  // slug exists only at the root, asked under a folder
  expect(await (await resolve('almoxarifado/estoque/inventario', ALMOX)).json()).toEqual({ kind: 'missing', redirect: '/wiki/almoxarifado' })
})

db.test('resolve: unknown space, unreadable space, odd paths -> missing /wiki/home', async () => {
  for (const p of ['nada/x', 'financeiro', 'financeiro/', 'almoxarifado/', '', '..', 'almoxarifado/../financeiro', 'almoxarifado//estoque', 'a\\b']) {
    const res = await resolve(p, ALMOX)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(MISSING_HOME)
  }
})

db.test('resolve: double encoded or encoded separators never reach the DB', async () => {
  const res = await get('/wiki/api/resolve?path=financeiro%252ffechamento', ROOT)
  expect(await res.json()).toEqual(MISSING_HOME)
  const res2 = await get('/wiki/api/resolve?path=financeiro%255cfechamento', ROOT)
  expect(await res2.json()).toEqual(MISSING_HOME)
  // handler with an unusable sql would throw if touched
  const h = makeHandler({} as any)
  const res3 = await h(new Request(ORIGIN + '/wiki/api/resolve?path=a%252fb', { headers: { cookie: cookieFor(ROOT) } }))
  expect(await res3.json()).toEqual(MISSING_HOME)
})

db.test('resolve: missing path param -> missing /wiki/home', async () => {
  expect(await (await get('/wiki/api/resolve', ROOT)).json()).toEqual(MISSING_HOME)
})

db.test('resolve: requires session', async () => {
  const res = await makeHandler(db.sql())(new Request(ORIGIN + '/wiki/api/resolve?path=x'))
  expect(res.status).toBe(401)
})

db.test('search: short, long, empty -> []', async () => {
  expect(await results('a', ROOT)).toEqual([])
  expect(await results('  b  ', ROOT)).toEqual([])
  expect(await results('', ROOT)).toEqual([])
  expect(await results('a'.repeat(201), ROOT)).toEqual([])
  expect((await (await get('/wiki/api/search', ROOT)).json()) as R).toEqual({ results: [] })
})

db.test('search: result shape has exactly four keys', async () => {
  const r = await results('parafusos', ALMOX)
  expect(r).toEqual([{ pageId: ids.parafusos, title: 'Parafusos', spaceKey: 'almoxarifado', spaceName: 'Almoxarifado' }])
  expect(Object.keys(r[0]!).sort()).toEqual(['pageId', 'spaceKey', 'spaceName', 'title'])
})

db.test('search: word only in finance body is hidden from almoxarifado, visible to finance and root', async () => {
  expect(await results('balancete', ALMOX)).toEqual([])
  expect((await results('balancete', FIN)).map((r) => r.pageId)).toEqual([ids.fechamento])
  expect((await results('balancete', ROOT)).map((r) => r.pageId)).toEqual([ids.fechamento])
})

db.test('search: finds a word that only appears in the title; folders are not listed', async () => {
  expect((await results('orcamento', FIN)).map((r) => r.pageId)).toEqual([ids.orcamento])
  expect(await results('estoque', ALMOX)).toEqual([])
})

db.test('search: tag and attribute text is not indexed', async () => {
  expect(await results('zzqwhref', ROOT)).toEqual([])
  expect(await results('href', ROOT)).toEqual([])
})

db.test('search: odd syntax returns 200 with a results array', async () => {
  for (const q of ['"" OR -', '"unclosed', '!!!', "'; DROP TABLE kb_nodes; --", '& | ( )']) {
    const res = await search(q, ROOT)
    expect(res.status).toBe(200)
    expect(Array.isArray(((await res.json()) as R).results)).toBe(true)
  }
})

db.test('search: postgres error -> empty results, nothing logged with q', async () => {
  const lines: string[] = []
  const { createHandler } = await import('../index')
  const failing = (() => { throw new Error('boom') }) as any
  const h = createHandler({ sql: failing as any, env: ENV, now: () => 1_000_000, log: (l) => lines.push(l) })
  const errors = spyOn(console, 'error').mockImplementation(() => {})
  try {
    const res = await h(new Request(ORIGIN + '/wiki/api/search?q=segredo', { headers: { cookie: cookieFor(ROOT) } }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ results: [] })
    expect(errors.mock.calls).toEqual([['search-error']]) // the search handler logs through console.error
  } finally {
    errors.mockRestore()
  }
  expect(lines.join('\n')).not.toContain('segredo')
})
