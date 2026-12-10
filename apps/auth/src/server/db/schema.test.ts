import { expect } from 'bun:test'
import { applySchema } from './schema'
import { useTestDatabase } from './test-db'

const db = useTestDatabase()

db.test('applySchema twice keeps one row per seeded setor', async () => {
  await applySchema(db.sql())
  const rows = await db.sql()`SELECT key FROM setores ORDER BY key`
  expect(rows.map((r: { key: string }) => r.key)).toEqual(['almoxarifado', 'financeiro', 'ti'])
})

db.test('setores rejects reserved and malformed keys', async () => {
  for (const key of ['geral', 'home', 'Ti', '1x', 'a'])
    // The async wrapper makes a real promise: a bare Bun SQL query is a lazy thenable and `.rejects` hangs on it.
    await expect((async () => await db.sql()`INSERT INTO setores (key, name) VALUES (${key}, 'x')`)()).rejects.toThrow()
})
