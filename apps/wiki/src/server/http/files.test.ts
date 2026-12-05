import { expect } from 'bun:test'
import { useTestDatabase } from '../db/test-db'
import { cookieFor, expectSecurityHeaders, makeHandler, ORIGIN } from './test-helpers'

const db = useTestDatabase()
const handler = () => makeHandler(db.sql())
const ROOT = ['wiki', 'wiki-geral-editar']
const FIN_READ = ['wiki', 'wiki-financeiro']
const ALMOX = ['wiki', 'wiki-almoxarifado']

type R = Record<string, any>
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 9])
const PDF = new TextEncoder().encode('%PDF-1.4 secret')

const req = (method: string, path: string, groups: string[], opts: { body?: unknown; form?: FormData } = {}) => {
  const headers: Record<string, string> = { cookie: cookieFor(groups) }
  let body: BodyInit | undefined
  if (opts.form) body = opts.form
  else if (opts.body !== undefined) {
    headers['content-type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }
  return handler()(new Request(ORIGIN + path, { method, headers, body, redirect: 'manual' }))
}
const upload = (pageId: string, groups: string[], role: string | null, bytes: Uint8Array | null, name = 'a.bin', type = 'application/octet-stream') => {
  const form = new FormData()
  if (role !== null) form.set('role', role)
  if (bytes) form.set('file', new File([bytes as BlobPart], name, { type }))
  return req('POST', `/wiki/api/pages/${pageId}/files`, groups, { form })
}
const mkPage = async (key: string, title: string, body = '<p>x</p>') => {
  const res = await req('POST', `/wiki/api/spaces/${key}/nodes`, ROOT, { body: { kind: 'page', title, pageType: 'tutorial', body } })
  expect(res.status).toBe(201)
  return ((await res.json()) as R).id as string
}
const fileCount = async (pageId: string) => (await db.sql()`SELECT count(*)::int AS c FROM kb_files WHERE node_id = ${pageId}`)[0].c as number
const imgTag = (id: string) => `<p><img src="/wiki/api/files/${id}"></p>`

async function reset() {
  const sql = db.sql()
  await sql`DELETE FROM kb_nodes`
  await sql`DELETE FROM kb_spaces WHERE key <> 'home'`
  for (const [key, name] of [['financeiro', 'Financeiro'], ['almoxarifado', 'Almoxarifado']]) {
    await sql`INSERT INTO kb_spaces (key, name, color, description) VALUES (${key}, ${name}, '#0f766e', '')`
  }
}

db.test('upload image: 201 shape, stored detected type regardless of client mime', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  const res = await upload(p, ROOT, 'image', PNG, 'foto.png', 'text/plain')
  expect(res.status).toBe(201)
  const b = (await res.json()) as R
  expect(b).toEqual({ id: b.id, role: 'image', originalName: 'foto.png', byteSize: PNG.length, url: `/wiki/api/files/${b.id}` })
  const [row] = await db.sql()`SELECT detected_type, byte_size, data FROM kb_files WHERE id = ${b.id}`
  expect(row.detected_type).toBe('image/png')
  expect(row.byte_size).toBe(PNG.length)
  expect(new Uint8Array(row.data)).toEqual(PNG)
})

db.test('webp is detected', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  const b = (await (await upload(p, ROOT, 'image', WEBP, 'a.webp')).json()) as R
  const [row] = await db.sql()`SELECT detected_type FROM kb_files WHERE id = ${b.id}`
  expect(row.detected_type).toBe('image/webp')
})

db.test('validation: bad role, missing file, svg, pdf as image -> arquivo-invalido, no row', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  const svg = new TextEncoder().encode('<svg onload="x"/>')
  for (const res of [
    await upload(p, ROOT, 'video', PNG),
    await upload(p, ROOT, null, PNG),
    await upload(p, ROOT, 'image', null),
    await upload(p, ROOT, 'image', svg, 'a.svg', 'image/svg+xml'),
    await upload(p, ROOT, 'image', PDF, 'a.pdf', 'application/pdf'),
  ]) {
    expect(res.status).toBe(400)
    expect(await res.text()).toBe('{"error":"arquivo-invalido"}')
  }
  const notMultipart = await req('POST', `/wiki/api/pages/${p}/files`, ROOT, { body: { role: 'image' } })
  expect(notMultipart.status).toBe(400)
  expect(await fileCount(p)).toBe(0)
})

db.test('10 MiB + 1 -> arquivo-grande without row; exactly 10 MiB attachment is accepted', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  const big = await upload(p, ROOT, 'attachment', new Uint8Array(10_485_761))
  expect(big.status).toBe(400)
  expect(await big.text()).toBe('{"error":"arquivo-grande"}')
  expect(await fileCount(p)).toBe(0)
  const ok = await upload(p, ROOT, 'attachment', new Uint8Array(10_485_760))
  expect(ok.status).toBe(201)
  expect(await fileCount(p)).toBe(1)
})

db.test('31st image and 21st attachment -> limite-arquivos', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  const sql = db.sql()
  await sql`INSERT INTO kb_files (node_id, role, byte_size, original_name, detected_type, data)
    SELECT ${p}, 'image', 1, 'i', 'image/png', ${PNG} FROM generate_series(1, 30)`
  await sql`INSERT INTO kb_files (node_id, role, byte_size, original_name, detected_type, data)
    SELECT ${p}, 'attachment', 1, 'a', 'application/octet-stream', ${PDF} FROM generate_series(1, 19)`
  const img = await upload(p, ROOT, 'image', PNG)
  expect(img.status).toBe(400)
  expect(await img.text()).toBe('{"error":"limite-arquivos"}')
  expect((await upload(p, ROOT, 'attachment', PDF)).status).toBe(201) // 20th
  const att = await upload(p, ROOT, 'attachment', PDF)
  expect(att.status).toBe(400)
  expect(await att.text()).toBe('{"error":"limite-arquivos"}')
  expect(await fileCount(p)).toBe(50)
})

db.test('concurrent uploads cannot exceed the limit', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  await db.sql()`INSERT INTO kb_files (node_id, role, byte_size, original_name, detected_type, data)
    SELECT ${p}, 'attachment', 1, 'a', 'application/octet-stream', ${PDF} FROM generate_series(1, 18)`
  const rs = await Promise.all([1, 2, 3, 4].map(() => upload(p, ROOT, 'attachment', PDF)))
  expect(rs.filter((r) => r.status === 201)).toHaveLength(2)
  expect(await fileCount(p)).toBe(20)
})

db.test('upload without canEdit (reader, other space) -> 404 and no row', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  for (const groups of [FIN_READ, ALMOX]) {
    const res = await upload(p, groups, 'attachment', PDF)
    expect(res.status).toBe(404)
    expect(await res.text()).toBe('{"error":"nao-encontrado"}')
  }
  expect((await upload('not-a-uuid', ROOT, 'attachment', PDF)).status).toBe(404)
  expect(await fileCount(p)).toBe(0)
})

db.test('unauthenticated upload and GET -> 401', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  const res = await handler()(new Request(`${ORIGIN}/wiki/api/pages/${p}/files`, { method: 'POST' }))
  expect(res.status).toBe(401)
})

db.test('attachment with PNG bytes stays attachment, served as octet-stream attachment with filename*', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  const b = (await (await upload(p, ROOT, 'attachment', PNG, 'Relatório do João (1).png', 'image/png')).json()) as R
  const [row] = await db.sql()`SELECT role, detected_type FROM kb_files WHERE id = ${b.id}`
  expect(row.role).toBe('attachment')
  expect(row.detected_type).toBe('image/png')
  const res = await req('GET', b.url, FIN_READ)
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toBe('application/octet-stream')
  expect(res.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''Relat%C3%B3rio%20do%20Jo%C3%A3o%20%281%29.png")
  expect(res.headers.get('content-length')).toBe(String(PNG.length))
  expect(res.headers.get('cache-control')).toBe('private, no-store')
  expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG)
})

db.test('GET image: inline with detected type and security headers', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  const b = (await (await upload(p, ROOT, 'image', WEBP, 'x.webp')).json()) as R
  const res = await req('GET', b.url, FIN_READ)
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toBe('image/webp')
  expect(res.headers.get('content-disposition')).toBe('inline')
  const h = expectSecurityHeaders(res)
  expect(h.cache).toBe('private, no-store')
  expect(h.nosniff).toBe('nosniff')
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(WEBP)
})

db.test('GET by a reader of another space, unknown id, bad id -> 404 with zero bytes', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  const b = (await (await upload(p, ROOT, 'attachment', PDF, 'secret.pdf')).json()) as R
  for (const path of [b.url, '/wiki/api/files/00000000-0000-4000-8000-000000000000', '/wiki/api/files/xyz']) {
    const res = await req('GET', path, ALMOX)
    expect(res.status).toBe(404)
    const text = await res.text()
    expect(text).toBe('{"error":"nao-encontrado"}')
    expect(text).not.toContain('PDF')
  }
})

db.test('hostile original name is sanitized and header has no CR/LF', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  const b = (await (await upload(p, ROOT, 'attachment', PDF, '../../etc/passwd\r\n')).json()) as R
  expect(b.originalName).toBe('passwd')
  const [row] = await db.sql()`SELECT original_name FROM kb_files WHERE id = ${b.id}`
  expect(row.original_name).toBe('passwd')
  const res = await req('GET', b.url, ROOT)
  expect(res.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''passwd")
})

db.test('page lists attachments in creation order, never image rows nor bytes', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  await upload(p, ROOT, 'attachment', PDF, 'um.pdf')
  await upload(p, ROOT, 'image', PNG, 'img.png')
  await upload(p, ROOT, 'attachment', PDF, 'dois.pdf')
  const body = (await (await req('GET', `/wiki/api/pages/${p}`, FIN_READ)).json()) as R
  expect(body.attachments.map((a: R) => a.originalName)).toEqual(['um.pdf', 'dois.pdf'])
  expect(JSON.stringify(body)).not.toContain('data')
})

db.test('DELETE file: 204, other page via this page id -> 404, reader -> 404', async () => {
  await reset()
  const p1 = await mkPage('financeiro', 'P1')
  const p2 = await mkPage('financeiro', 'P2')
  const f1 = (await (await upload(p1, ROOT, 'attachment', PDF)).json()) as R
  const f2 = (await (await upload(p2, ROOT, 'attachment', PDF)).json()) as R
  expect((await req('DELETE', `/wiki/api/pages/${p1}/files/${f2.id}`, ROOT)).status).toBe(404)
  expect(await fileCount(p2)).toBe(1)
  expect((await req('DELETE', `/wiki/api/pages/${p1}/files/${f1.id}`, FIN_READ)).status).toBe(404)
  expect(await fileCount(p1)).toBe(1)
  const ok = await req('DELETE', `/wiki/api/pages/${p1}/files/${f1.id}`, ROOT)
  expect(ok.status).toBe(204)
  expect(await ok.text()).toBe('')
  expect(await fileCount(p1)).toBe(0)
  expect((await req('GET', f1.url, ROOT)).status).toBe(404)
})

const patchBody = (p: string, body: string) => req('PATCH', `/wiki/api/pages/${p}`, ROOT, { body: { body } })

db.test('orphan cleanup: image never referenced is deleted on the next body PATCH, attachment is kept', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  const img = (await (await upload(p, ROOT, 'image', PNG)).json()) as R
  const att = (await (await upload(p, ROOT, 'attachment', PNG)).json()) as R
  expect((await patchBody(p, '<p>novo</p>')).status).toBe(200)
  expect(await db.sql()`SELECT 1 FROM kb_files WHERE id = ${img.id}`).toHaveLength(0)
  expect(await db.sql()`SELECT 1 FROM kb_files WHERE id = ${att.id}`).toHaveLength(1)
})

db.test('orphan cleanup also runs when the supplied body is identical', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P', '<p>x</p>')
  const img = (await (await upload(p, ROOT, 'image', PNG)).json()) as R
  expect((await patchBody(p, '<p>x</p>')).status).toBe(200)
  expect(await db.sql()`SELECT 1 FROM kb_files WHERE id = ${img.id}`).toHaveLength(0)
})

db.test('title-only PATCH does not clean images', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  const img = (await (await upload(p, ROOT, 'image', PNG)).json()) as R
  expect((await req('PATCH', `/wiki/api/pages/${p}`, ROOT, { body: { title: 'Q' } })).status).toBe(200)
  expect(await db.sql()`SELECT 1 FROM kb_files WHERE id = ${img.id}`).toHaveLength(1)
})

db.test('image in body kept by revision after removal; restore serves it again', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  const img = (await (await upload(p, ROOT, 'image', PNG)).json()) as R
  expect((await patchBody(p, imgTag(img.id))).status).toBe(200)
  expect((await patchBody(p, '<p>sem imagem</p>')).status).toBe(200)
  expect(await db.sql()`SELECT 1 FROM kb_files WHERE id = ${img.id}`).toHaveLength(1)
  const { revisions } = (await (await req('GET', `/wiki/api/pages/${p}/revisions`, ROOT)).json()) as R
  const withImg = await db.sql()`SELECT id FROM kb_revisions WHERE node_id = ${p} AND position(${img.id} in body_html) > 0`
  expect(revisions.length).toBe(2)
  const restored = await req('POST', `/wiki/api/pages/${p}/revisions/${withImg[0].id}/restore`, ROOT)
  expect(restored.status).toBe(200)
  expect(((await restored.json()) as R).bodyHtml).toContain(img.id)
  expect((await req('GET', img.url, FIN_READ)).status).toBe(200)
})

db.test('restore cleans images referenced by neither the restored body nor any revision', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  expect((await patchBody(p, '<p>v2</p>')).status).toBe(200)
  const img = (await (await upload(p, ROOT, 'image', PNG)).json()) as R
  const [rev] = await db.sql()`SELECT id FROM kb_revisions WHERE node_id = ${p}`
  expect((await req('POST', `/wiki/api/pages/${p}/revisions/${rev.id}/restore`, ROOT)).status).toBe(200)
  expect(await db.sql()`SELECT 1 FROM kb_files WHERE id = ${img.id}`).toHaveLength(0)
})

db.test('cleanup SQL works with 0, 1 and several image ids in the body', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  const ids: string[] = []
  for (let i = 0; i < 4; i++) ids.push(((await (await upload(p, ROOT, 'image', PNG)).json()) as R).id)
  expect((await patchBody(p, ids.slice(0, 3).map(imgTag).join(''))).status).toBe(200)
  expect(await fileCount(p)).toBe(3) // 4th was orphan
  expect((await patchBody(p, imgTag(ids[1]!) + imgTag(ids[1]!))).status).toBe(200)
  // ids 0 and 2 stay: the previous revision still cites them
  expect(await fileCount(p)).toBe(3)
  expect((await patchBody(p, '<p>zero</p>')).status).toBe(200)
  expect(await fileCount(p)).toBe(3) // still cited by revisions
  const [{ c }] = await db.sql()`SELECT count(*)::int AS c FROM kb_revisions WHERE node_id = ${p}`
  expect(c).toBe(3)
})

db.test('deleting the page cascades files', async () => {
  await reset()
  const p = await mkPage('financeiro', 'P')
  await upload(p, ROOT, 'attachment', PDF)
  expect((await req('DELETE', `/wiki/api/pages/${p}`, ROOT)).status).toBe(204)
  expect((await db.sql()`SELECT count(*)::int AS c FROM kb_files`)[0].c).toBe(0)
})
