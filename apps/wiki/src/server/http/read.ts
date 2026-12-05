import type { SQL } from 'bun'
import { canRead, isRoot } from '../access'
import { resolvePath, type Lookup } from '../resolve-path'
import { json } from './respond'
import type { Route } from './router'

const MISSING_HOME = { kind: 'missing', redirect: '/wiki/home' }

// Parameterized lookup: walks slugs from the space root (parent_id null).
function lookupFor(sql: SQL): Lookup {
  return {
    async space(key) {
      const [row] = await sql`SELECT key FROM kb_spaces WHERE key = ${key}`
      return row ? { key: row.key as string } : null
    },
    async child(key, parentSlugPath, slug) {
      const [space] = await sql`SELECT id FROM kb_spaces WHERE key = ${key}`
      if (!space) return null
      let parent: string | null = null
      const path = [...parentSlugPath, slug]
      for (const [i, s] of path.entries()) {
        const [row]: { id: string; kind: 'page' | 'folder' }[] = await sql`
          SELECT id, kind FROM kb_nodes
          WHERE space_id = ${space.id} AND parent_id IS NOT DISTINCT FROM ${parent} AND slug = ${s}`
        if (!row) return null
        parent = row.id
        if (i === path.length - 1) return { kind: row.kind, id: row.id }
      }
      return null
    },
  }
}

export const readRoutes: Route[] = [
  {
    method: 'GET',
    pattern: '/wiki/api/resolve',
    handler: async (c) => {
      const path = c.url.searchParams.get('path') ?? ''
      if (path.includes('%')) return json(MISSING_HOME)
      return json(await resolvePath(path, c.actor.groups, lookupFor(c.sql)))
    },
  },
  {
    method: 'GET',
    pattern: '/wiki/api/search',
    handler: async (c) => {
      const q = (c.url.searchParams.get('q') ?? '').trim()
      const n = Array.from(q).length
      if (n < 2 || n > 200) return json({ results: [] })
      try {
        const { groups } = c.actor
        // root: every space; otherwise only the keys the actor can read (filter lives in the WHERE clause)
        const keys = ((await c.sql`SELECT key FROM kb_spaces`) as { key: string }[])
          .map((r) => r.key)
          .filter((k) => isRoot(groups) || canRead(groups, k))
        const rows = (await c.sql`
          SELECT n.id, n.title, s.key, s.name
          FROM kb_nodes n JOIN kb_spaces s ON s.id = n.space_id
          WHERE n.kind = 'page'
            AND s.key = ANY(${c.sql.array(keys, 'TEXT')})
            AND n.search_vector @@ websearch_to_tsquery('portuguese', ${q})
          ORDER BY ts_rank(n.search_vector, websearch_to_tsquery('portuguese', ${q})) DESC, n.title
          LIMIT 20`) as { id: string; title: string; key: string; name: string }[]
        return json({ results: rows.map((r) => ({ pageId: r.id, title: r.title, spaceKey: r.key, spaceName: r.name })) })
      } catch {
        console.error('search-error') // never log q
        return json({ results: [] })
      }
    },
  },
]
