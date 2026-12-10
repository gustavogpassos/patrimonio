import { canEdit, canRead, isRoot } from '../access'
import { isValidSpaceKey } from '../slug'
import { badRequest, json, notFound, readJsonObject } from './respond'
import type { Ctx, Route } from './router'

const PALETTE = ['#1d4ed8', '#0f766e', '#b45309', '#be123c', '#6d28d9', '#3f6212', '#0e7490', '#44403c']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const collator = new Intl.Collator('pt-BR', { sensitivity: 'accent' })
const len = (s: string) => Array.from(s).length // DB char_length counts code points

type Space = { id: string; key: string; name: string; color: string; description: string }
const COLS = 'id, key, name, color, description'

const byName = (a: Space, b: Space) => collator.compare(a.name, b.name)
const adminView = (s: Space) => ({
  id: s.id,
  key: s.key,
  name: s.name,
  color: s.color,
  description: s.description,
  readGroup: s.key === 'home' ? 'wiki' : `wiki-${s.key}`,
  editGroup: s.key === 'home' ? 'wiki-geral-editar' : `wiki-${s.key}-editar`,
})

async function allSpaces(c: Ctx): Promise<Space[]> {
  return ((await c.sql.unsafe(`SELECT ${COLS} FROM kb_spaces`)) as Space[]).sort(byName)
}

const parseName = (v: unknown) => {
  if (typeof v !== 'string') throw badRequest('chave-invalida')
  const t = v.trim()
  if (t === '' || len(t) > 80) throw badRequest('titulo-vazio')
  return t
}
const parseColor = (v: unknown) => {
  if (typeof v !== 'string' || !PALETTE.includes(v)) throw badRequest('chave-invalida')
  return v
}
const parseDescription = (v: unknown) => {
  if (typeof v !== 'string') throw badRequest('chave-invalida')
  const t = v.trim()
  if (len(t) > 500) throw badRequest('chave-invalida')
  return t
}

// Management routes answer 404 (never 403) to anyone who is not root.
const adminOnly =
  (fn: (c: Ctx) => Response | Promise<Response>) =>
  (c: Ctx) =>
    isRoot(c.actor.groups) ? fn(c) : notFound()

// Space named by `:id` for the members routes: 404 if unknown, 400 for Home (it takes no members).
async function memberSpace(c: Ctx): Promise<{ id: string } | Response> {
  const id = c.params.id!
  if (!UUID.test(id)) return notFound()
  const [row] = (await c.sql`SELECT id, key FROM kb_spaces WHERE id = ${id}`) as { id: string; key: string }[]
  if (!row) return notFound()
  if (row.key === 'home') throw badRequest('home-sem-membros')
  return row
}

export const spacesRoutes: Route[] = [
  {
    method: 'GET',
    pattern: '/wiki/api/spaces',
    handler: async (c) => {
      const { groups } = c.actor
      const list = (await allSpaces(c)).filter((s) => canRead(groups, s.key))
      return json(list.map((s) => ({ ...s, canEdit: canEdit(groups, s.key) })))
    },
  },
  {
    method: 'GET',
    pattern: '/wiki/api/admin/spaces',
    handler: adminOnly(async (c) => json((await allSpaces(c)).map(adminView))),
  },
  {
    method: 'POST',
    pattern: '/wiki/api/admin/spaces',
    handler: adminOnly(async (c) => {
      const body = await readJsonObject(c.req, 'chave-invalida')
      const key = body.key
      if (typeof key !== 'string' || !isValidSpaceKey(key)) throw badRequest('chave-invalida')
      const name = parseName(body.name)
      const color = parseColor(body.color)
      const description = parseDescription(body.description)
      const rows = (await c.sql`
        INSERT INTO kb_spaces (key, name, color, description)
        VALUES (${key}, ${name}, ${color}, ${description})
        ON CONFLICT (key) DO NOTHING
        RETURNING id, key, name, color, description`) as Space[]
      if (rows.length === 0) throw badRequest('chave-repetida')
      return json(adminView(rows[0]!), 201)
    }),
  },
  {
    method: 'PATCH',
    pattern: '/wiki/api/admin/spaces/:id',
    handler: adminOnly(async (c) => {
      const id = c.params.id!
      if (!UUID.test(id)) return notFound()
      const [cur] = (await c.sql`SELECT id, key, name, color, description FROM kb_spaces WHERE id = ${id}`) as Space[]
      if (!cur) return notFound()
      const body = await readJsonObject(c.req, 'chave-invalida')
      if ('key' in body) throw badRequest('chave-invalida')
      if ('name' in body && cur.key === 'home') throw badRequest('chave-invalida')
      const name = 'name' in body ? parseName(body.name) : cur.name
      const color = 'color' in body ? parseColor(body.color) : cur.color
      const description = 'description' in body ? parseDescription(body.description) : cur.description
      const [row] = (await c.sql`
        UPDATE kb_spaces SET name = ${name}, color = ${color}, description = ${description}
        WHERE id = ${id}
        RETURNING id, key, name, color, description`) as Space[]
      return json(adminView(row!))
    }),
  },
  {
    method: 'GET',
    pattern: '/wiki/api/admin/users',
    handler: adminOnly(async (c) => json((await c.directory()).filter((u) => u.active).map(({ id, login, name }) => ({ id, login, name })))),
  },
  {
    method: 'GET',
    pattern: '/wiki/api/admin/spaces/:id/members',
    handler: adminOnly(async (c) => {
      const space = await memberSpace(c)
      if (space instanceof Response) return space
      const rows = (await c.sql`SELECT user_id, can_edit FROM kb_space_members WHERE space_id = ${space.id}`) as {
        user_id: string
        can_edit: boolean
      }[]
      const dir = new Map((await c.directory()).map((u) => [u.id, u]))
      const list = rows.map((r) => ({
        userId: r.user_id,
        login: dir.get(r.user_id)?.login ?? '',
        name: dir.get(r.user_id)?.name ?? '(usuário removido)',
        canEdit: r.can_edit,
      }))
      return json(list.sort((a, b) => collator.compare(a.name, b.name)))
    }),
  },
  {
    method: 'PUT',
    pattern: '/wiki/api/admin/spaces/:id/members/:userId',
    handler: adminOnly(async (c) => {
      const space = await memberSpace(c)
      if (space instanceof Response) return space
      const body = await readJsonObject(c.req, 'chave-invalida')
      if (typeof body.canEdit !== 'boolean') throw badRequest('chave-invalida')
      const userId = c.params.userId!
      if (!(await c.directory()).some((u) => u.id === userId && u.active)) throw badRequest('usuario-invalido')
      await c.sql`
        INSERT INTO kb_space_members (space_id, user_id, can_edit) VALUES (${space.id}, ${userId}, ${body.canEdit})
        ON CONFLICT (space_id, user_id) DO UPDATE SET can_edit = EXCLUDED.can_edit`
      return new Response(null, { status: 204 })
    }),
  },
  {
    method: 'DELETE',
    pattern: '/wiki/api/admin/spaces/:id/members/:userId',
    handler: adminOnly(async (c) => {
      const space = await memberSpace(c)
      if (space instanceof Response) return space
      await c.sql`DELETE FROM kb_space_members WHERE space_id = ${space.id} AND user_id = ${c.params.userId!}`
      return new Response(null, { status: 204 })
    }),
  },
]
