import type { SQL } from 'bun'
import { canEdit, canRead } from '../access'
import { BodyTooLargeError, sanitizePageHtml } from '../sanitize'
import { slugify } from '../slug'
import { badRequest, HttpError, json, notFound, parseJsonObject, readJsonObject } from './respond'
import type { Ctx, Route } from './router'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PAGE_TYPES = ['procedimento', 'tutorial', 'referencia', 'comunicado']
const collator = new Intl.Collator('pt-BR', { sensitivity: 'accent' })
const len = (s: string) => Array.from(s).length // DB char_length counts code points
const NIL = '00000000-0000-0000-0000-000000000000'

type Node = {
  id: string
  space_id: string
  space_key: string
  parent_id: string | null
  kind: string
  title: string
  slug: string
  page_type: string | null
  body_html: string | null
  updated_by_sub: string
  updated_by_name: string
}

const nf = () => new HttpError('nao-encontrado', 404)
const uuid = (v: string) => {
  if (!UUID.test(v)) throw nf()
  return v
}
const treeNode = (n: { id: string; parent_id: string | null; kind: string; title: string; slug: string; page_type: string | null }) => ({
  id: n.id,
  parentId: n.parent_id,
  kind: n.kind,
  title: n.title,
  slug: n.slug,
  pageType: n.page_type,
})

// ---- input parsing (all wrong shapes map to titulo-vazio, per the closed code set)
function parseTitle(v: unknown): { title: string; slug: string } {
  if (typeof v !== 'string') throw badRequest('titulo-vazio')
  const title = v.trim()
  if (title === '' || len(title) > 200) throw badRequest('titulo-vazio')
  try {
    return { title, slug: slugify(title) }
  } catch {
    throw badRequest('titulo-vazio')
  }
}
function parsePageType(v: unknown): string {
  if (typeof v !== 'string' || !PAGE_TYPES.includes(v)) throw badRequest('tipo-invalido')
  return v
}
function parseBody(v: unknown): { html: string; imageIds: string[] } {
  if (typeof v !== 'string') throw badRequest('titulo-vazio')
  try {
    return sanitizePageHtml(v)
  } catch (e) {
    if (e instanceof BodyTooLargeError) throw badRequest('corpo-grande')
    throw e
  }
}
function parseParent(v: unknown): string | null {
  if (v === undefined || v === null) return null
  if (typeof v !== 'string') throw badRequest('titulo-vazio')
  return uuid(v)
}

// ---- db helpers
const isUniqueViolation = (e: unknown) => {
  const x = e as { code?: string; errno?: string } | null
  return x?.code === '23505' || x?.errno === '23505'
}
async function conflictSafe<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    throw isUniqueViolation(e) ? new HttpError('nome-repetido', 409) : e
  }
}

async function spaceByKey(sql: SQL, key: string) {
  const [s] = (await sql`SELECT id, key FROM kb_spaces WHERE key = ${key}`) as { id: string; key: string }[]
  return s
}

// Locks the node row; 404 if missing or the actor lacks the needed permission on its space.
async function lockNode(tx: SQL, c: Ctx, id: string, edit: boolean): Promise<Node> {
  uuid(id)
  const [n] = (await tx`
    SELECT n.id, n.space_id, s.key AS space_key, n.parent_id, n.kind, n.title, n.slug, n.page_type,
           n.body_html, n.updated_by_sub, n.updated_by_name
    FROM kb_nodes n JOIN kb_spaces s ON s.id = n.space_id
    WHERE n.id = ${id} FOR UPDATE OF n`) as Node[]
  const ok = n && (edit ? canEdit(c.actor.groups, n.space_key) : canRead(c.actor.groups, n.space_key))
  if (!ok) throw nf()
  return n
}

// Drops image rows that neither the new body nor any stored revision references. Attachments are never touched.
// Must run after the old body was inserted into kb_revisions.
async function deleteOrphanImages(tx: SQL, nodeId: string, keepIds: string[]) {
  const keep = `{${keepIds.join(',')}}` // ids come from the sanitizer's uuid regex
  await tx`
    DELETE FROM kb_files f
    WHERE f.node_id = ${nodeId} AND f.role = 'image'
      AND NOT (f.id = ANY(${keep}::uuid[]))
      AND NOT EXISTS (
        SELECT 1 FROM kb_revisions r
        WHERE r.node_id = f.node_id AND position('/wiki/api/files/' || f.id::text in r.body_html) > 0)`
}

async function assertFolder(sql: SQL, parentId: string | null, spaceId: string) {
  if (parentId === null) return
  const [p] = await sql`SELECT 1 FROM kb_nodes WHERE id = ${parentId} AND space_id = ${spaceId} AND kind = 'folder'`
  if (!p) throw nf()
}

async function assertNoSibling(sql: SQL, spaceId: string, parentId: string | null, slug: string, selfId: string | null) {
  const [x] = await sql`
    SELECT 1 FROM kb_nodes
    WHERE space_id = ${spaceId} AND coalesce(parent_id, ${NIL}::uuid) = ${parentId ?? NIL}::uuid
      AND slug = ${slug} AND id IS DISTINCT FROM ${selfId}::uuid`
  if (x) throw new HttpError('nome-repetido', 409)
}

async function pageView(sql: SQL, id: string) {
  const [p] = (await sql`
    SELECT n.id, n.space_id, n.parent_id, n.title, n.slug, n.page_type, n.body_html, n.created_at, n.updated_at,
           n.updated_by_name, s.key, s.name AS space_name, s.color
    FROM kb_nodes n JOIN kb_spaces s ON s.id = n.space_id
    WHERE n.id = ${id}`) as Record<string, any>[]
  if (!p) throw nf()
  const ancestors = p.parent_id
    ? ((await sql`
        WITH RECURSIVE a AS (
          SELECT id, parent_id, slug, 0 AS d FROM kb_nodes WHERE id = ${p.parent_id}
          UNION ALL
          SELECT n.id, n.parent_id, n.slug, a.d + 1 FROM kb_nodes n JOIN a ON n.id = a.parent_id)
        SELECT slug FROM a ORDER BY d DESC`) as { slug: string }[]).map((r) => r.slug)
    : []
  const files = (await sql`
    SELECT id, original_name, byte_size FROM kb_files
    WHERE node_id = ${id} AND role = 'attachment' ORDER BY created_at ASC`) as Record<string, any>[]
  return {
    id: p.id,
    spaceId: p.space_id,
    spaceKey: p.key,
    spaceName: p.space_name,
    spaceColor: p.color,
    parentId: p.parent_id,
    title: p.title,
    slug: p.slug,
    pageType: p.page_type,
    bodyHtml: p.body_html,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    updatedByName: p.updated_by_name,
    path: '/' + ['wiki', p.key, ...ancestors, p.slug].join('/'),
    attachments: files.map((f) => ({ id: f.id, originalName: f.original_name, byteSize: f.byte_size })),
  }
}

const requirePage = (n: Node) => {
  if (n.kind !== 'page') throw nf()
  return n
}

export const nodesRoutes: Route[] = [
  {
    method: 'GET',
    pattern: '/wiki/api/spaces/:key/tree',
    handler: async (c) => {
      const space = await spaceByKey(c.sql, c.params.key!)
      if (!space || !canRead(c.actor.groups, space.key)) return notFound()
      const rows = (await c.sql`
        SELECT id, parent_id, kind, title, slug, page_type FROM kb_nodes WHERE space_id = ${space.id}`) as Node[]
      rows.sort((a, b) => collator.compare(a.title, b.title))
      return json({ nodes: rows.map(treeNode) })
    },
  },
  {
    method: 'POST',
    pattern: '/wiki/api/spaces/:key/nodes',
    handler: async (c) => {
      const space = await spaceByKey(c.sql, c.params.key!)
      if (!space || !canEdit(c.actor.groups, space.key)) return notFound()
      const b = await readJsonObject(c.req, 'titulo-vazio')
      if (b.kind !== 'page' && b.kind !== 'folder') throw badRequest('tipo-invalido')
      const { title, slug } = parseTitle(b.title)
      const pageType = b.kind === 'page' ? parsePageType(b.pageType) : null
      const html = b.kind === 'page' ? parseBody(b.body ?? '').html : null
      const parentId = parseParent(b.parentId)
      const { id: sub, name } = c.actor
      const id = await conflictSafe(() =>
        c.sql.begin(async (tx) => {
          await assertFolder(tx, parentId, space.id)
          await assertNoSibling(tx, space.id, parentId, slug, null)
          const [row] = await tx`
            INSERT INTO kb_nodes (space_id, parent_id, kind, title, slug, page_type, body_html, updated_by_sub, updated_by_name)
            VALUES (${space.id}, ${parentId}, ${b.kind}, ${title}, ${slug}, ${pageType}, ${html}, ${sub}, ${name})
            RETURNING id`
          return row.id as string
        }),
      )
      if (b.kind === 'page') return json(await pageView(c.sql, id), 201)
      return json({ id, parentId, kind: 'folder', title, slug, pageType: null }, 201)
    },
  },
  {
    method: 'GET',
    pattern: '/wiki/api/pages/:id',
    handler: async (c) => {
      const id = uuid(c.params.id!)
      const [n] = (await c.sql`
        SELECT s.key AS space_key FROM kb_nodes n JOIN kb_spaces s ON s.id = n.space_id
        WHERE n.id = ${id} AND n.kind = 'page'`) as { space_key: string }[]
      if (!n || !canRead(c.actor.groups, n.space_key)) return notFound()
      return json(await pageView(c.sql, id))
    },
  },
  {
    method: 'PATCH',
    pattern: '/wiki/api/pages/:id',
    handler: async (c) => {
      const { id: sub, name } = c.actor
      const raw = await c.req.text() // read before the row lock so a slow client cannot hold it
      await c.sql.begin(async (tx) => {
        const n = requirePage(await lockNode(tx, c, c.params.id!, true))
        const b = parseJsonObject(raw, 'titulo-vazio')
        const t = 'title' in b ? parseTitle(b.title) : null
        const title = t?.title ?? n.title
        if (t) await assertNoSibling(tx, n.space_id, n.parent_id, t.slug, n.id)
        const pageType = 'pageType' in b ? parsePageType(b.pageType) : n.page_type
        const parsed = 'body' in b ? parseBody(b.body) : null
        const html = parsed ? parsed.html : n.body_html
        const bodyChanged = html !== n.body_html
        if (bodyChanged) {
          await tx`
            INSERT INTO kb_revisions (node_id, body_html, editor_sub, editor_name)
            VALUES (${n.id}, ${n.body_html}, ${n.updated_by_sub}, ${n.updated_by_name})`
        }
        if (parsed) await deleteOrphanImages(tx, n.id, parsed.imageIds)
        if (!bodyChanged && title === n.title && pageType === n.page_type) return
        await tx`
          UPDATE kb_nodes SET title = ${title}, page_type = ${pageType}, body_html = ${html},
            updated_at = now(), updated_by_sub = ${sub}, updated_by_name = ${name}
          WHERE id = ${n.id}`
      })
      return json(await pageView(c.sql, c.params.id!))
    },
  },
  {
    method: 'DELETE',
    pattern: '/wiki/api/pages/:id',
    handler: async (c) => {
      await c.sql.begin(async (tx) => {
        const n = requirePage(await lockNode(tx, c, c.params.id!, true))
        await tx`DELETE FROM kb_nodes WHERE id = ${n.id}`
      })
      return new Response(null, { status: 204 })
    },
  },
  {
    method: 'POST',
    pattern: '/wiki/api/pages/:id/move',
    handler: async (c) => {
      const raw = await c.req.text()
      await conflictSafe(() =>
        c.sql.begin(async (tx) => {
          const n = await lockNode(tx, c, c.params.id!, true)
          if (n.kind === 'folder') throw badRequest('pasta-nao-move')
          const b = parseJsonObject(raw, 'titulo-vazio')
          if (typeof b.spaceId !== 'string') throw badRequest('titulo-vazio')
          const spaceId = uuid(b.spaceId)
          const parentId = parseParent(b.parentId)
          const [dest] = (await tx`SELECT id, key FROM kb_spaces WHERE id = ${spaceId}`) as { id: string; key: string }[]
          if (!dest || !canEdit(c.actor.groups, dest.key)) throw nf()
          await assertFolder(tx, parentId, dest.id)
          await assertNoSibling(tx, dest.id, parentId, n.slug, n.id)
          await tx`UPDATE kb_nodes SET space_id = ${dest.id}, parent_id = ${parentId} WHERE id = ${n.id}`
        }),
      )
      return json(await pageView(c.sql, c.params.id!))
    },
  },
  {
    method: 'GET',
    pattern: '/wiki/api/pages/:id/revisions',
    handler: async (c) => {
      const id = uuid(c.params.id!)
      const [n] = (await c.sql`
        SELECT s.key AS space_key FROM kb_nodes n JOIN kb_spaces s ON s.id = n.space_id
        WHERE n.id = ${id} AND n.kind = 'page'`) as { space_key: string }[]
      if (!n || !canEdit(c.actor.groups, n.space_key)) return notFound()
      const rows = (await c.sql`
        SELECT id, created_at, editor_name FROM kb_revisions WHERE node_id = ${id} ORDER BY created_at DESC, id`) as Record<string, any>[]
      return json({ revisions: rows.map((r) => ({ id: r.id, createdAt: r.created_at, editorName: r.editor_name })) })
    },
  },
  {
    method: 'POST',
    pattern: '/wiki/api/pages/:id/revisions/:revId/restore',
    handler: async (c) => {
      const { id: sub, name } = c.actor
      await c.sql.begin(async (tx) => {
        const n = requirePage(await lockNode(tx, c, c.params.id!, true))
        const [rev] = (await tx`
          SELECT body_html FROM kb_revisions WHERE id = ${uuid(c.params.revId!)} AND node_id = ${n.id}`) as { body_html: string }[]
        if (!rev) throw nf()
        const clean = sanitizePageHtml(rev.body_html)
        await tx`
          INSERT INTO kb_revisions (node_id, body_html, editor_sub, editor_name)
          VALUES (${n.id}, ${n.body_html}, ${n.updated_by_sub}, ${n.updated_by_name})`
        await tx`
          UPDATE kb_nodes SET body_html = ${clean.html}, updated_at = now(),
            updated_by_sub = ${sub}, updated_by_name = ${name}
          WHERE id = ${n.id}`
        await deleteOrphanImages(tx, n.id, clean.imageIds)
      })
      return json(await pageView(c.sql, c.params.id!))
    },
  },
  {
    method: 'PATCH',
    pattern: '/wiki/api/folders/:id',
    handler: async (c) => {
      const raw = await c.req.text()
      const row = await conflictSafe(() =>
        c.sql.begin(async (tx) => {
          const n = await lockNode(tx, c, c.params.id!, true)
          if (n.kind !== 'folder') throw nf()
          const b = parseJsonObject(raw, 'titulo-vazio')
          const { title, slug } = parseTitle(b.title)
          await assertNoSibling(tx, n.space_id, n.parent_id, slug, n.id)
          await tx`UPDATE kb_nodes SET title = ${title}, slug = ${slug} WHERE id = ${n.id}`
          return { ...n, title, slug }
        }),
      )
      return json(treeNode(row))
    },
  },
  {
    method: 'DELETE',
    pattern: '/wiki/api/folders/:id',
    handler: async (c) => {
      await c.sql.begin(async (tx) => {
        const n = await lockNode(tx, c, c.params.id!, true)
        if (n.kind !== 'folder') throw nf()
        const [child] = await tx`SELECT 1 FROM kb_nodes WHERE parent_id = ${n.id} LIMIT 1`
        if (child) throw new HttpError('pasta-com-conteudo', 409)
        await tx`DELETE FROM kb_nodes WHERE id = ${n.id}`
      })
      return new Response(null, { status: 204 })
    },
  },
]
