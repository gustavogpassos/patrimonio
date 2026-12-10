import { expect } from 'bun:test'
import { useTestDatabase } from './db/test-db'
import { memberGroups } from './members'

const db = useTestDatabase()

db.test('memberGroups maps read and edit memberships', async () => {
  const sql = db.sql()
  await sql`DELETE FROM kb_spaces WHERE key <> 'home'`
  const [fin] = await sql`INSERT INTO kb_spaces (key, name, color) VALUES ('financeiro', 'Fin', '#1d4ed8') RETURNING id`
  const [ti] = await sql`INSERT INTO kb_spaces (key, name, color) VALUES ('ti', 'TI', '#1d4ed8') RETURNING id`
  await sql`INSERT INTO kb_space_members (space_id, user_id, can_edit) VALUES (${fin.id}, 'u1', false), (${ti.id}, 'u1', true), (${ti.id}, 'u2', false)`
  expect(await memberGroups(sql, 'u1')).toEqual(['wiki-financeiro', 'wiki-ti', 'wiki-ti-editar'])
  expect(await memberGroups(sql, 'nobody')).toEqual([])
  await sql`DELETE FROM kb_spaces WHERE key = 'ti'`
  expect(await memberGroups(sql, 'u1')).toEqual(['wiki-financeiro'])
  await sql`DELETE FROM kb_spaces WHERE key <> 'home'`
})
