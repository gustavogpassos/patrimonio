import { expect } from 'bun:test'
import { useTestDatabase } from '../db/test-db'
import { call, headersFor, expectSecurityHeaders, makeHandler } from './test-helpers'

const db = useTestDatabase()
const handler = () => makeHandler(db.sql())
const ROOT = ['wiki', 'wiki-geral-editar']
const FIN_EDIT = ['wiki', 'wiki-financeiro', 'wiki-financeiro-editar']
const FIN_READ = ['wiki', 'wiki-financeiro']
const ALMOX = ['wiki', 'wiki-almoxarifado']

type R = Record<string, any>
const req = (method: string, path: string, groups: string[], body?: unknown, sub = 'u1') =>
  call(handler(), method, path, { headers: headersFor(groups, sub), body })
const j = async (res: Response): Promise<R> => res.json()

const spaces: Record<string, string> = {}
async function reset() {
  const sql = db.sql()
  await sql`DELETE FROM kb_nodes`
  await sql`DELETE FROM kb_spaces WHERE key <> 'home'`
  for (const [key, name] of [['financeiro', 'Financeiro'], ['almoxarifado', 'Almoxarifado']]) {
    await sql`INSERT INTO kb_spaces (key, name, color, description) VALUES (${key}, ${name}, '#0f766e', '')`
  }
  for (const r of await sql`SELECT id, key FROM kb_spaces`) spaces[r.key] = r.id
}
const mk = async (key: string, body: R, groups = ROOT, sub = 'u1') => {
  const res = await req('POST', `/wiki/api/spaces/${key}/nodes`, groups, body, sub)
  expect(res.status).toBe(201)
  return j(res)
}
const page = (key: string, title: string, extra: R = {}, groups = ROOT, sub = 'u1') =>
  mk(key, { kind: 'page', title, pageType: 'tutorial', body: '<p>x</p>', ...extra }, groups, sub)
const folder = (key: string, title: string, extra: R = {}) => mk(key, { kind: 'folder', title, ...extra })
const dbRow = async (id: string) => (await db.sql()`SELECT * FROM kb_nodes WHERE id = ${id}`)[0]

db.test('almoxarifado recebe 404 sem titulo em pagina, revisoes e arvore do financeiro', async () => {
  await reset()
  const p = await page('financeiro', 'Segredo Financeiro')
  for (const path of [
    `/wiki/api/pages/${p.id}`,
    `/wiki/api/pages/${p.id}/revisions`,
    '/wiki/api/spaces/financeiro/tree',
  ]) {
    const res = await req('GET', path, ALMOX)
    expect(res.status).toBe(404)
    expect(await res.text()).toBe('{"error":"nao-encontrado"}')
  }
  expect((await req('PATCH', `/wiki/api/pages/${p.id}`, ALMOX, { title: 'x' })).status).toBe(404)
  expect((await req('GET', `/wiki/api/pages/${p.id}`, ROOT)).status).toBe(200)
  expect((await req('PATCH', `/wiki/api/pages/${p.id}`, ROOT, { title: 'Novo' })).status).toBe(200)
})

db.test('editar sem grupo de leitura e 404; leitor nao edita', async () => {
  await reset()
  const p = await page('financeiro', 'P')
  expect((await req('PATCH', `/wiki/api/pages/${p.id}`, ['wiki', 'wiki-financeiro-editar'], { title: 'x' })).status).toBe(404)
  expect((await req('PATCH', `/wiki/api/pages/${p.id}`, FIN_READ, { title: 'x' })).status).toBe(404)
  expect((await req('DELETE', `/wiki/api/pages/${p.id}`, FIN_READ)).status).toBe(404)
  expect((await req('GET', `/wiki/api/pages/${p.id}/revisions`, FIN_READ)).status).toBe(404)
  const post = await req('POST', '/wiki/api/spaces/financeiro/nodes', FIN_READ, { kind: 'folder', title: 'x' })
  expect(post.status).toBe(404)
  expect((await req('PATCH', `/wiki/api/pages/${p.id}`, FIN_EDIT, { title: 'ok' })).status).toBe(200)
})

db.test('ids que nao sao uuid e espaco inexistente: 404', async () => {
  await reset()
  expect((await req('GET', '/wiki/api/pages/abc', ROOT)).status).toBe(404)
  expect((await req('DELETE', '/wiki/api/folders/abc', ROOT)).status).toBe(404)
  expect((await req('GET', '/wiki/api/spaces/nada/tree', ROOT)).status).toBe(404)
  expect((await req('POST', '/wiki/api/spaces/nada/nodes', ROOT, { kind: 'folder', title: 'x' })).status).toBe(404)
  expect((await req('GET', '/wiki/api/pages/00000000-0000-4000-8000-000000000000', ROOT)).status).toBe(404)
})

db.test('Home: nao-root edita 404; root edita', async () => {
  await reset()
  const ed = ['wiki', 'wiki-home-editar']
  expect((await req('POST', '/wiki/api/spaces/home/nodes', ed, { kind: 'folder', title: 'x' })).status).toBe(404)
  expect((await req('POST', '/wiki/api/spaces/home/nodes', ['wiki'], { kind: 'folder', title: 'x' })).status).toBe(404)
  const p = await page('home', 'Boas vindas')
  expect((await req('GET', `/wiki/api/pages/${p.id}`, ['wiki'])).status).toBe(200)
  expect((await req('PATCH', `/wiki/api/pages/${p.id}`, ['wiki'], { title: 'y' })).status).toBe(404)
})

db.test('criar pagina grava HTML sanitizado e devolve o formato de GET page', async () => {
  await reset()
  const res = await req('POST', '/wiki/api/spaces/financeiro/nodes', ROOT, {
    kind: 'page', title: '  Minha Página ', pageType: 'procedimento', body: '<p>oi</p><script>alert(1)</script>',
  }, 'ana')
  expect(res.status).toBe(201)
  expectSecurityHeaders(res)
  const p = await j(res)
  expect(Object.keys(p).sort()).toEqual(
    ['attachments', 'bodyHtml', 'createdAt', 'id', 'pageType', 'parentId', 'path', 'slug', 'spaceColor', 'spaceId',
      'spaceKey', 'spaceName', 'title', 'updatedAt', 'updatedByName'],
  )
  expect(p).toMatchObject({
    title: 'Minha Página', slug: 'minha-pagina', pageType: 'procedimento', parentId: null, spaceKey: 'financeiro',
    spaceName: 'Financeiro', spaceColor: '#0f766e', path: '/wiki/financeiro/minha-pagina', attachments: [],
    updatedByName: 'Nome ana',
  })
  expect(p.bodyHtml).not.toContain('script')
  expect(p.bodyHtml).toContain('<p>oi</p>')
  expect(p.createdAt).toBe(p.updatedAt)
  const row = await dbRow(p.id)
  expect(row.body_html).toBe(p.bodyHtml)
  expect(row.updated_by_sub).toBe('ana')
})

db.test('pagina sem body vira <p></p>; pasta devolve formato de no da arvore', async () => {
  await reset()
  const p = await mk('financeiro', { kind: 'page', title: 'Vazia', pageType: 'tutorial' })
  expect(p.bodyHtml).toBe('<p></p>')
  const f = await folder('financeiro', 'Pasta A')
  expect(f).toEqual({ id: f.id, parentId: null, kind: 'folder', title: 'Pasta A', slug: 'pasta-a', pageType: null })
})

db.test('validacao: titulo, tipo, kind, json, tipos errados, corpo grande', async () => {
  await reset()
  const post = (body: unknown, raw?: string) =>
    raw !== undefined
      ? call(handler(), 'POST', '/wiki/api/spaces/financeiro/nodes', { headers: headersFor(ROOT), rawBody: raw })
      : req('POST', '/wiki/api/spaces/financeiro/nodes', ROOT, body)
  const code = async (res: Response) => ((await res.json()) as R).error
  for (const title of ['', '   ', '!!!', 'a'.repeat(201), 5, null]) {
    const res = await post({ kind: 'folder', title })
    expect([res.status, await code(res)]).toEqual([400, 'titulo-vazio'])
  }
  expect((await post({ kind: 'folder', title: 'a'.repeat(200) })).status).toBe(201)
  for (const body of [{ kind: 'x', title: 'a' }, { title: 'a' }, { kind: 'page', title: 'a' },
    { kind: 'page', title: 'a', pageType: 'nada' }, { kind: 'page', title: 'a', pageType: 3 }]) {
    const res = await post(body)
    expect([res.status, await code(res)]).toEqual([400, 'tipo-invalido'])
  }
  expect(await code(await post(null, '{nope'))).toBe('titulo-vazio')
  expect(await code(await post(null, '[1]'))).toBe('titulo-vazio')
  expect(await code(await post({ kind: 'page', title: 'a', pageType: 'tutorial', body: 5 }))).toBe('titulo-vazio')
  const big = await post({ kind: 'page', title: 'big', pageType: 'tutorial', body: '<p>' + 'a'.repeat(200_001) + '</p>' })
  expect([big.status, await code(big)]).toEqual([400, 'corpo-grande'])
  expect(await code(await post({ kind: 'folder', title: 'f', parentId: 7 }))).toBe('titulo-vazio')
})

db.test('arvore ordenada por titulo com acento, sem body', async () => {
  await reset()
  for (const t of ['Beta', 'Álvaro', 'alfa', 'Zeta']) await page('financeiro', t)
  await folder('financeiro', 'Gama')
  const res = await req('GET', '/wiki/api/spaces/financeiro/tree', FIN_READ)
  expect(res.status).toBe(200)
  const { nodes } = await j(res)
  expect(nodes.map((n: R) => n.title)).toEqual(['alfa', 'Álvaro', 'Beta', 'Gama', 'Zeta'])
  expect(Object.keys(nodes[0]).sort()).toEqual(['id', 'kind', 'pageType', 'parentId', 'slug', 'title'])
  expect((await req('GET', '/wiki/api/spaces/financeiro/tree', ALMOX)).status).toBe(404)
})

db.test('criar em pasta de outro espaco ou pai que e pagina: 404', async () => {
  await reset()
  const other = await folder('almoxarifado', 'Outra')
  const pg = await page('financeiro', 'Pag')
  const res = await req('POST', '/wiki/api/spaces/financeiro/nodes', ROOT, { kind: 'folder', title: 'x', parentId: other.id })
  expect(res.status).toBe(404)
  const res2 = await req('POST', '/wiki/api/spaces/financeiro/nodes', ROOT, { kind: 'folder', title: 'x', parentId: pg.id })
  expect(res2.status).toBe(404)
  const res3 = await req('POST', '/wiki/api/spaces/financeiro/nodes', ROOT, { kind: 'folder', title: 'x', parentId: 'zzz' })
  expect(res3.status).toBe(404)
})

db.test('slug: Acao ao lado de Ação e 409; rename de pagina mantem slug', async () => {
  await reset()
  await page('financeiro', 'Ação')
  const dup = await req('POST', '/wiki/api/spaces/financeiro/nodes', ROOT, { kind: 'folder', title: 'Acao' })
  expect([dup.status, (await j(dup)).error]).toEqual([409, 'nome-repetido'])
  const foo = await page('financeiro', 'Foo')
  const renamed = await j(await req('PATCH', `/wiki/api/pages/${foo.id}`, ROOT, { title: 'Bar' }))
  expect(renamed).toMatchObject({ title: 'Bar', slug: 'foo' })
  const again = await req('POST', '/wiki/api/spaces/financeiro/nodes', ROOT, { kind: 'page', title: 'Foo', pageType: 'tutorial' })
  expect(again.status).toBe(409)
  // same title in a different parent is fine
  const f = await folder('financeiro', 'F')
  expect((await req('POST', '/wiki/api/spaces/financeiro/nodes', ROOT, { kind: 'page', title: 'Foo', pageType: 'tutorial', parentId: f.id })).status).toBe(201)
})

db.test('renomear pagina para titulo cujo slug e de irmao: 409 e titulo nao muda', async () => {
  await reset()
  await page('financeiro', 'Alfa')
  const b = await page('financeiro', 'Beta')
  const res = await req('PATCH', `/wiki/api/pages/${b.id}`, ROOT, { title: 'ALFA' })
  expect([res.status, (await j(res)).error]).toEqual([409, 'nome-repetido'])
  expect((await dbRow(b.id)).title).toBe('Beta')
  // renaming to a title with its own slug is fine
  expect((await req('PATCH', `/wiki/api/pages/${b.id}`, ROOT, { title: 'BETA!' })).status).toBe(200)
})

db.test('PATCH de body grava revisao com HTML e autor anteriores; leitor nao ve o HTML antigo', async () => {
  await reset()
  const p = await page('financeiro', 'P', { body: '<p>v1</p>' }, ROOT, 'userA')
  const res = await req('PATCH', `/wiki/api/pages/${p.id}`, FIN_EDIT, { body: '<p>v2</p>' }, 'userB')
  expect(res.status).toBe(200)
  const upd = await j(res)
  expect(upd.bodyHtml).toBe('<p>v2</p>')
  expect(upd.updatedByName).toBe('Nome userB')
  const revs = await db.sql()`SELECT * FROM kb_revisions WHERE node_id = ${p.id}`
  expect(revs).toHaveLength(1)
  expect(revs[0]).toMatchObject({ body_html: '<p>v1</p>', editor_sub: 'userA', editor_name: 'Nome userA' })
  const read = await req('GET', `/wiki/api/pages/${p.id}`, FIN_READ)
  const text = await read.text()
  expect(text).toContain('v2')
  expect(text).not.toContain('v1')
  expect((await req('PATCH', `/wiki/api/pages/${p.id}`, FIN_EDIT, { body: '<p>v3<script>x</script></p>' })).status).toBe(200)
  expect((await dbRow(p.id)).body_html).toBe('<p>v3</p>')
  const big = await req('PATCH', `/wiki/api/pages/${p.id}`, FIN_EDIT, { body: '<p>' + 'a'.repeat(200_001) + '</p>' })
  expect([big.status, (await j(big)).error]).toEqual([400, 'corpo-grande'])
})

db.test('PATCH com body identico nao cria revisao nem muda updated_at', async () => {
  await reset()
  const p = await page('financeiro', 'P', { body: '<p>v1</p>' })
  const res = await req('PATCH', `/wiki/api/pages/${p.id}`, ROOT, { body: '<p>v1</p>', title: 'P', pageType: 'tutorial' })
  expect(res.status).toBe(200)
  expect((await j(res)).updatedAt).toBe(p.updatedAt)
  expect(await db.sql()`SELECT 1 FROM kb_revisions WHERE node_id = ${p.id}`).toHaveLength(0)
  // body that sanitizes to the stored one is also identical
  await req('PATCH', `/wiki/api/pages/${p.id}`, ROOT, { body: '<p>v1</p><script>x</script>' })
  expect(await db.sql()`SELECT 1 FROM kb_revisions WHERE node_id = ${p.id}`).toHaveLength(0)
})

db.test('PATCH so de titulo ou tipo: sem revisao, muda updated_at e autor', async () => {
  await reset()
  const p = await page('financeiro', 'P', {}, ROOT, 'userA')
  await Bun.sleep(5)
  const t = await j(await req('PATCH', `/wiki/api/pages/${p.id}`, ROOT, { title: 'Novo titulo' }, 'userB'))
  expect(t.title).toBe('Novo titulo')
  expect(t.updatedAt).not.toBe(p.updatedAt)
  expect(t.updatedByName).toBe('Nome userB')
  expect(t.createdAt).toBe(p.createdAt)
  const ty = await j(await req('PATCH', `/wiki/api/pages/${p.id}`, ROOT, { pageType: 'comunicado' }))
  expect(ty.pageType).toBe('comunicado')
  expect(await db.sql()`SELECT 1 FROM kb_revisions WHERE node_id = ${p.id}`).toHaveLength(0)
  expect((await req('PATCH', `/wiki/api/pages/${p.id}`, ROOT, { pageType: 'x' })).status).toBe(400)
  expect((await req('PATCH', `/wiki/api/pages/${p.id}`, ROOT, { title: ' ' })).status).toBe(400)
})

db.test('GET page: path de pastas aninhadas, anexos so attachment em ordem, sem data', async () => {
  await reset()
  const a = await folder('financeiro', 'Pasta Um')
  const b = await folder('financeiro', 'Sub Pasta', { parentId: a.id })
  const p = await page('financeiro', 'Folha', { parentId: b.id })
  const sql = db.sql()
  await sql`INSERT INTO kb_files (node_id, role, byte_size, original_name, detected_type, data, created_at)
    VALUES (${p.id}, 'attachment', 3, 'b.pdf', 'application/octet-stream', ${Buffer.from('abc')}, now()),
           (${p.id}, 'attachment', 2, 'a.pdf', 'application/octet-stream', ${Buffer.from('ab')}, now() - interval '1 hour'),
           (${p.id}, 'image', 1, 'i.png', 'image/png', ${Buffer.from('a')}, now())`
  const res = await req('GET', `/wiki/api/pages/${p.id}`, FIN_READ, undefined, 'other')
  expect(res.status).toBe(200)
  const v = await j(res)
  expect(v.path).toBe('/wiki/financeiro/pasta-um/sub-pasta/folha')
  expect(v.attachments.map((x: R) => [x.originalName, x.byteSize])).toEqual([['a.pdf', 2], ['b.pdf', 3]])
  expect(Object.keys(v.attachments[0]).sort()).toEqual(['byteSize', 'id', 'originalName'])
  const fresh = await j(await req('GET', `/wiki/api/pages/${(await page('financeiro', 'Sem')).id}`, FIN_READ))
  expect(fresh.attachments).toEqual([])
  // a folder id is not a page
  expect((await req('GET', `/wiki/api/pages/${a.id}`, ROOT)).status).toBe(404)
})

db.test('mover para outro espaco: path novo, updated_at e autor intactos', async () => {
  await reset()
  const p = await page('financeiro', 'Mover', {}, ROOT, 'userA')
  const dest = await folder('almoxarifado', 'Destino')
  const res = await req('POST', `/wiki/api/pages/${p.id}/move`, ROOT, { spaceId: spaces.almoxarifado, parentId: dest.id }, 'userB')
  expect(res.status).toBe(200)
  const v = await j(res)
  expect(v).toMatchObject({ spaceKey: 'almoxarifado', parentId: dest.id, path: '/wiki/almoxarifado/destino/mover', slug: 'mover' })
  expect(v.updatedAt).toBe(p.updatedAt)
  expect(v.updatedByName).toBe('Nome userA')
  const root = await j(await req('POST', `/wiki/api/pages/${p.id}/move`, ROOT, { spaceId: spaces.financeiro, parentId: null }))
  expect(root.path).toBe('/wiki/financeiro/mover')
})

db.test('mover: pasta 400, pai pagina 404, so origem canEdit 404, destino inexistente 404', async () => {
  await reset()
  const p = await page('financeiro', 'P')
  const f = await folder('financeiro', 'F')
  const pg2 = await page('almoxarifado', 'Outra')
  const mv = (id: string, body: unknown, groups = ROOT) => req('POST', `/wiki/api/pages/${id}/move`, groups, body)
  const r1 = await mv(f.id, { spaceId: spaces.financeiro, parentId: null })
  expect([r1.status, (await j(r1)).error]).toEqual([400, 'pasta-nao-move'])
  expect((await mv(p.id, { spaceId: spaces.almoxarifado, parentId: pg2.id })).status).toBe(404)
  expect((await mv(p.id, { spaceId: spaces.almoxarifado, parentId: null }, FIN_EDIT)).status).toBe(404)
  expect((await mv(p.id, { spaceId: '00000000-0000-4000-8000-000000000000', parentId: null })).status).toBe(404)
  expect((await mv(p.id, { spaceId: 'nope', parentId: null })).status).toBe(404)
  expect((await mv(p.id, { spaceId: spaces.financeiro, parentId: null }, ALMOX)).status).toBe(404)
  expect((await mv(p.id, { spaceId: spaces.home, parentId: null }, FIN_EDIT)).status).toBe(404)
  expect((await dbRow(p.id)).space_id).toBe(spaces.financeiro)
  // wrong types
  expect((await mv(p.id, { spaceId: 5, parentId: null })).status).toBe(400)
})

db.test('mover com conflito de slug: 409 e parent_id permanece', async () => {
  await reset()
  const f = await folder('financeiro', 'F')
  const p = await page('financeiro', 'Dup', { parentId: f.id })
  await page('financeiro', 'Dup')
  const res = await req('POST', `/wiki/api/pages/${p.id}/move`, ROOT, { spaceId: spaces.financeiro, parentId: null })
  expect([res.status, (await j(res)).error]).toEqual([409, 'nome-repetido'])
  expect((await dbRow(p.id)).parent_id).toBe(f.id)
})

db.test('restore troca so o HTML e empurra o corrente para revisao', async () => {
  await reset()
  const p = await page('financeiro', 'P', { body: '<p>v1</p>' }, ROOT, 'userA')
  await req('PATCH', `/wiki/api/pages/${p.id}`, ROOT, { body: '<p>v2</p>' }, 'userB')
  const list = await j(await req('GET', `/wiki/api/pages/${p.id}/revisions`, FIN_EDIT))
  expect(list.revisions).toHaveLength(1)
  expect(Object.keys(list.revisions[0]).sort()).toEqual(['createdAt', 'editorName', 'id'])
  expect(list.revisions[0].editorName).toBe('Nome userA')
  const res = await req('POST', `/wiki/api/pages/${p.id}/revisions/${list.revisions[0].id}/restore`, FIN_EDIT, undefined, 'userC')
  expect(res.status).toBe(200)
  const v = await j(res)
  expect(v).toMatchObject({ bodyHtml: '<p>v1</p>', title: 'P', pageType: 'tutorial', updatedByName: 'Nome userC' })
  const revs = await db.sql()`SELECT body_html, editor_sub FROM kb_revisions WHERE node_id = ${p.id} ORDER BY created_at`
  expect(revs.map((r: R) => [r.body_html, r.editor_sub])).toEqual([['<p>v1</p>', 'userA'], ['<p>v2</p>', 'userB']])
  const after = await j(await req('GET', `/wiki/api/pages/${p.id}/revisions`, FIN_EDIT))
  expect(after.revisions).toHaveLength(2)
  // revision of another page / unknown / non-uuid
  const other = await page('financeiro', 'Outra')
  expect((await req('POST', `/wiki/api/pages/${other.id}/revisions/${list.revisions[0].id}/restore`, ROOT)).status).toBe(404)
  expect((await req('POST', `/wiki/api/pages/${p.id}/revisions/zzz/restore`, ROOT)).status).toBe(404)
  expect((await req('POST', `/wiki/api/pages/${p.id}/revisions/${list.revisions[0].id}/restore`, FIN_READ)).status).toBe(404)
})

db.test('restore sanitiza de novo o HTML da revisao', async () => {
  await reset()
  const p = await page('financeiro', 'P', { body: '<p>v1</p>' })
  await req('PATCH', `/wiki/api/pages/${p.id}`, ROOT, { body: '<p>v2</p>' })
  const sql = db.sql()
  await sql`UPDATE kb_revisions SET body_html = '<p>ok</p><script>alert(1)</script><div onclick="x">d</div>' WHERE node_id = ${p.id}`
  const [rev] = await sql`SELECT id FROM kb_revisions WHERE node_id = ${p.id}`
  const res = await req('POST', `/wiki/api/pages/${p.id}/revisions/${rev.id}/restore`, ROOT)
  expect(res.status).toBe(200)
  expect((await j(res)).bodyHtml).toBe('<p>ok</p>d')
  expect((await dbRow(p.id)).body_html).toBe('<p>ok</p>d')
})

db.test('delete de pagina remove revisoes (cascade) e responde 204 vazio com headers', async () => {
  await reset()
  const p = await page('financeiro', 'P', { body: '<p>v1</p>' })
  await req('PATCH', `/wiki/api/pages/${p.id}`, ROOT, { body: '<p>v2</p>' })
  expect(await db.sql()`SELECT 1 FROM kb_revisions WHERE node_id = ${p.id}`).toHaveLength(1)
  const res = await req('DELETE', `/wiki/api/pages/${p.id}`, ROOT)
  expect(res.status).toBe(204)
  expect(await res.text()).toBe('')
  expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  expect(await db.sql()`SELECT 1 FROM kb_revisions WHERE node_id = ${p.id}`).toHaveLength(0)
  expect(await dbRow(p.id)).toBeUndefined()
  expect((await req('DELETE', `/wiki/api/pages/${p.id}`, ROOT)).status).toBe(404)
})

db.test('pastas: delete com filho 409, vazia 204; rename troca slug e path do filho', async () => {
  await reset()
  const f = await folder('financeiro', 'Antiga')
  const p = await page('financeiro', 'Filha', { parentId: f.id })
  const del = await req('DELETE', `/wiki/api/folders/${f.id}`, ROOT)
  expect([del.status, (await j(del)).error]).toEqual([409, 'pasta-com-conteudo'])
  const before = await dbRow(p.id)
  const ren = await req('PATCH', `/wiki/api/folders/${f.id}`, ROOT, { title: 'Nova Pasta' })
  expect(ren.status).toBe(200)
  expect(await j(ren)).toEqual({ id: f.id, parentId: null, kind: 'folder', title: 'Nova Pasta', slug: 'nova-pasta', pageType: null })
  const v = await j(await req('GET', `/wiki/api/pages/${p.id}`, ROOT))
  expect(v.path).toBe('/wiki/financeiro/nova-pasta/filha')
  const after = await dbRow(p.id)
  expect(after.updated_at).toEqual(before.updated_at)
  expect(after.updated_by_sub).toBe(before.updated_by_sub)
  // conflict
  await folder('financeiro', 'Outra')
  const c = await req('PATCH', `/wiki/api/folders/${f.id}`, ROOT, { title: 'outra' })
  expect([c.status, (await j(c)).error]).toEqual([409, 'nome-repetido'])
  expect((await req('PATCH', `/wiki/api/folders/${f.id}`, ROOT, { title: '' })).status).toBe(400)
  expect((await req('PATCH', `/wiki/api/folders/${p.id}`, ROOT, { title: 'x' })).status).toBe(404)
  expect((await req('PATCH', `/wiki/api/folders/${f.id}`, FIN_READ, { title: 'x' })).status).toBe(404)
  // empty folder
  const e = await folder('financeiro', 'Vazia')
  expect((await req('DELETE', `/wiki/api/folders/${e.id}`, FIN_READ)).status).toBe(404)
  const ok = await req('DELETE', `/wiki/api/folders/${e.id}`, ROOT)
  expect(ok.status).toBe(204)
  expect(await ok.text()).toBe('')
  expect((await req('DELETE', `/wiki/api/folders/${p.id}`, ROOT)).status).toBe(404)
})

db.test('unique_violation do indice de irmaos vira 409 nome-repetido', async () => {
  await reset()
  const sql = db.sql()
  // bypass the app-level check by racing a direct insert: conflictSafe must map 23505
  await folder('financeiro', 'Corrida')
  const res = await Promise.all(
    [1, 2, 3, 4].map(() => req('POST', '/wiki/api/spaces/financeiro/nodes', ROOT, { kind: 'folder', title: 'Concorrente' })),
  )
  expect(res.map((r) => r.status).sort()).toEqual([201, 409, 409, 409])
  expect(await sql`SELECT 1 FROM kb_nodes WHERE slug = 'concorrente'`).toHaveLength(1)
})
