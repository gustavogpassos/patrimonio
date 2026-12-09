import { SQL } from 'bun'
import { afterAll, beforeAll, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { applySchema } from './schema'

const ADMIN_URL = process.env.AUTH_TEST_DATABASE_URL

// Usage: const db = useTestDatabase(); db.test('name', async () => { await db.sql()`...` })
// One fresh database per test file; dropped in afterAll. Never falls back to DATABASE_URL.
export function useTestDatabase() {
  let admin: SQL | undefined
  let client: SQL | undefined
  const name = `auth_test_${randomBytes(6).toString('hex')}`

  if (ADMIN_URL) {
    beforeAll(async () => {
      admin = new SQL(ADMIN_URL)
      await admin.unsafe(`CREATE DATABASE ${name}`)
      const url = new URL(ADMIN_URL)
      url.pathname = `/${name}`
      client = new SQL(url.toString())
      await applySchema(client)
    })
    afterAll(async () => {
      await client?.close()
      await admin?.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
      await admin?.close()
    })
  }

  return {
    skip: !ADMIN_URL,
    sql: (): SQL => client!,
    test: ((title: string, fn: () => unknown) =>
      ADMIN_URL
        ? test(title, fn as () => void)
        : test.skip(`Postgres ausente: defina AUTH_TEST_DATABASE_URL (${title})`, () => {})) as typeof test,
  }
}
