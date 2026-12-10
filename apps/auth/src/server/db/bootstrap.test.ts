import { expect } from 'bun:test'
import { bootstrapAdmin } from './bootstrap'
import { useTestDatabase } from './test-db'

const db = useTestDatabase()

db.test('skips when password is missing or empty', async () => {
  expect(await bootstrapAdmin(db.sql(), undefined)).toBe('skipped')
  expect(await bootstrapAdmin(db.sql(), '')).toBe('skipped')
  expect(await db.sql()`SELECT 1 FROM users`).toHaveLength(0)
})

db.test('creates admin when users is empty', async () => {
  expect(await bootstrapAdmin(db.sql(), 'segredo123')).toBe('created')
  const [u] = await db.sql()`SELECT login, setor_key, papel, is_admin, must_change_password FROM users`
  expect(u).toEqual({ login: 'admin', setor_key: 'ti', papel: 'editor', is_admin: true, must_change_password: false })
  expect(await Bun.password.verify('segredo123', (await db.sql()`SELECT password_hash FROM users`)[0].password_hash)).toBe(true)
})

db.test('skips when a user exists', async () => {
  expect(await bootstrapAdmin(db.sql(), 'outra-senha')).toBe('skipped')
})
