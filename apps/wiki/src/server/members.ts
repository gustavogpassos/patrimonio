import type { SQL } from 'bun'

// Synthetic groups for a user's per-space memberships; access.ts treats them like sector groups.
export async function memberGroups(sql: SQL, userId: string): Promise<string[]> {
  const rows = (await sql`
    SELECT s.key, m.can_edit FROM kb_space_members m JOIN kb_spaces s ON s.id = m.space_id
    WHERE m.user_id = ${userId} ORDER BY s.key`) as { key: string; can_edit: boolean }[]
  return rows.flatMap((r) => (r.can_edit ? [`wiki-${r.key}`, `wiki-${r.key}-editar`] : [`wiki-${r.key}`]))
}
