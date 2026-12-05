import { expect } from 'bun:test'
import { applySchema } from './schema'
import { useTestDatabase } from './test-db'

const db = useTestDatabase()

async function space(key: string): Promise<string> {
  const [row] = await db
    .sql()`INSERT INTO kb_spaces (key, name, color) VALUES (${key}, ${key}, '#0f766e') RETURNING id`
  return row.id
}

async function node(
  spaceId: string,
  parentId: string | null,
  slug: string,
  opts: { kind?: string; pageType?: string | null; body?: string | null; title?: string } = {},
): Promise<string> {
  const kind = opts.kind ?? 'page'
  const pageType = opts.pageType === undefined ? (kind === 'page' ? 'tutorial' : null) : opts.pageType
  const body = opts.body === undefined ? (kind === 'page' ? '<p>x</p>' : null) : opts.body
  const [row] = await db.sql()`
    INSERT INTO kb_nodes (space_id, parent_id, kind, title, slug, page_type, body_html, updated_by_sub, updated_by_name)
    VALUES (${spaceId}, ${parentId}, ${kind}, ${opts.title ?? slug}, ${slug}, ${pageType}, ${body}, 's', 'Nome')
    RETURNING id`
  return row.id
}

db.test('applySchema is idempotent and seeds Home once', async () => {
  await applySchema(db.sql())
  await applySchema(db.sql())
  const rows = await db.sql()`SELECT name, color, description FROM kb_spaces WHERE key = 'home'`
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ name: 'Home', color: '#1d4ed8', description: '' })
})

db.test('same slug at the root of one space conflicts', async () => {
  const s = await space('raiz')
  await node(s, null, 'foo')
  await expect(node(s, null, 'foo')).rejects.toThrow()
})

db.test('same slug under different parents is allowed', async () => {
  const s = await space('pais')
  const a = await node(s, null, 'a', { kind: 'folder' })
  const b = await node(s, null, 'b', { kind: 'folder' })
  await node(s, a, 'foo')
  await node(s, b, 'foo')
})

db.test('same slug at the root of different spaces is allowed', async () => {
  await node(await space('esp1'), null, 'foo')
  await node(await space('esp2'), null, 'foo')
})

db.test('folder with page_type or body is rejected, page without them too', async () => {
  const s = await space('checks')
  await expect(node(s, null, 'f', { kind: 'folder', pageType: 'tutorial' })).rejects.toThrow()
  await expect(node(s, null, 'f2', { kind: 'folder', body: '<p>x</p>' })).rejects.toThrow()
  await expect(node(s, null, 'p1', { pageType: null })).rejects.toThrow()
  await expect(node(s, null, 'p2', { body: null })).rejects.toThrow()
  await expect(node(s, null, 'p3', { pageType: 'outro' })).rejects.toThrow()
})

db.test('space color must be in the palette', async () => {
  const insert = async () => {
    await db.sql()`INSERT INTO kb_spaces (key, name, color) VALUES ('cor', 'Cor', '#ffffff')`
  }
  await expect(insert()).rejects.toThrow()
})

db.test('deleting a node cascades revisions and files', async () => {
  const s = await space('cascata')
  const id = await node(s, null, 'pg')
  await db.sql()`INSERT INTO kb_revisions (node_id, body_html, editor_sub, editor_name) VALUES (${id}, '<p>a</p>', 's', 'N')`
  await db.sql()`INSERT INTO kb_files (node_id, role, byte_size, original_name, detected_type, data)
    VALUES (${id}, 'attachment', 3, 'a.bin', 'application/octet-stream', ${Buffer.from([1, 2, 3])})`
  await db.sql()`DELETE FROM kb_nodes WHERE id = ${id}`
  const [r] = await db.sql()`SELECT count(*)::int AS n FROM kb_revisions WHERE node_id = ${id}`
  const [f] = await db.sql()`SELECT count(*)::int AS n FROM kb_files WHERE node_id = ${id}`
  expect(r.n).toBe(0)
  expect(f.n).toBe(0)
})

db.test('search_vector matches body text with tags stripped and the title', async () => {
  const s = await space('busca')
  const id = await node(s, null, 'busca-1', { title: 'Reunião mensal', body: '<p>fechamento</p>' })
  const byBody = await db.sql()`SELECT id FROM kb_nodes WHERE search_vector @@ websearch_to_tsquery('portuguese', 'fechamento')`
  expect(byBody.map((r: { id: string }) => r.id)).toContain(id)
  const byTitle = await db.sql()`SELECT id FROM kb_nodes WHERE search_vector @@ websearch_to_tsquery('portuguese', 'reunião')`
  expect(byTitle.map((r: { id: string }) => r.id)).toContain(id)
  const byTag = await db.sql()`SELECT id FROM kb_nodes WHERE search_vector @@ websearch_to_tsquery('portuguese', 'p')`
  expect(byTag).toHaveLength(0)
})
