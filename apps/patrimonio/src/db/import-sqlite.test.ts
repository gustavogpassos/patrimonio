import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { importDatabase } from './backup'
import { importSqlite } from './import-sqlite'
import { migrate } from './migrate'
import { closePostgres, openPostgres } from './postgres'

const databaseUrl = process.env.DATABASE_URL

async function resetPostgres(url: string) {
  const pg = await openPostgres(url)
  await pg`DELETE FROM maintenance`
  await pg`DELETE FROM transfers`
  await pg`DELETE FROM equipment`
  await pg`DELETE FROM sectors`
  await pg`DELETE FROM categories`
  return pg
}

async function reseedCategories(url: string) {
  const pg = await openPostgres(url)
  await pg`
    INSERT INTO categories (name, description, active, regular_maintenance, created_at, updated_at) VALUES
      ('Computador', 'Desktop de mesa', 1, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00'),
      ('Notebook', NULL, 1, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00'),
      ('Monitor', NULL, 1, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00'),
      ('Roteador', NULL, 1, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00'),
      ('Switch', NULL, 1, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00'),
      ('Impressora', NULL, 1, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00'),
      ('Nobreak', NULL, 1, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00'),
      ('Periférico', 'Teclado, mouse, webcam, headset e similares', 1, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00'),
      ('Outro', 'Demais equipamentos de informática', 1, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00')
  `
}

if (!databaseUrl) {
  test.skip('Postgres ausente: defina DATABASE_URL', () => {})
} else {
  const dir = join(process.cwd(), 'data', 'import-sqlite-test')
  let lockClient: SQL | null = null
  let reserved: Awaited<ReturnType<SQL['reserve']>> | null = null

  beforeAll(async () => {
    lockClient = new SQL(databaseUrl)
    reserved = await lockClient.reserve()
    await reserved.unsafe('SELECT pg_advisory_lock(871234)')
  }, 30_000)

  afterAll(async () => {
    try {
      await resetPostgres(databaseUrl)
      await reseedCategories(databaseUrl)
      await closePostgres()
    } finally {
      if (reserved) {
        await reserved.unsafe('SELECT pg_advisory_unlock(871234)')
        await reserved.release()
      }
      if (lockClient) await lockClient.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)

  describe('importSqlite', () => {
    test('importa o sqlite uma vez e recusa a segunda', async () => {
      mkdirSync(dir, { recursive: true })
      const path = join(dir, `t-${Date.now()}.db`)

      const writer = new Database(path, { create: true })
      migrate(writer)
      writer.exec('DELETE FROM categories')
      writer
        .query(
          `INSERT INTO categories (id, name, description, active, regular_maintenance, maintenance_interval_days, created_at, updated_at)
           VALUES (4, 'Cadeira', NULL, 1, 0, NULL, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`,
        )
        .run()
      writer
        .query(
          `INSERT INTO sectors (id, name, description, active, created_at, updated_at)
           VALUES (2, 'Almoxarifado', NULL, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`,
        )
        .run()
      writer
        .query(
          `INSERT INTO equipment (
            id, asset_tag, name, description, category_id, sector_id, location, brand, model,
            serial_number, status, acquired_on, acquisition_value_cents, supplier, invoice,
            warranty_until, notes, write_off_reason, written_off_on, created_at, updated_at
          ) VALUES (
            7, 'ALM-1', 'Cadeira', NULL, 4, 2, NULL, NULL, NULL,
            NULL, 'in_stock', NULL, NULL, NULL, NULL,
            NULL, NULL, NULL, NULL, '2026-01-01 00:00:00', '2026-01-01 00:00:00'
          )`,
        )
        .run()
      writer.close()

      const pg = await resetPostgres(databaseUrl)

      const first = await importSqlite(path, databaseUrl)
      expect(first).toEqual({
        categories: 1,
        sectors: 1,
        equipment: 1,
        movements: 0,
        maintenance: 0,
      })

      const eqRows = await pg`SELECT id FROM equipment WHERE id = 7`
      const catRows = await pg`SELECT id FROM categories WHERE id = 4`
      const secRows = await pg`SELECT id FROM sectors WHERE id = 2`
      expect(Number((eqRows as Array<{ id: unknown }>)[0]?.id)).toBe(7)
      expect(Number((catRows as Array<{ id: unknown }>)[0]?.id)).toBe(4)
      expect(Number((secRows as Array<{ id: unknown }>)[0]?.id)).toBe(2)

      expect(existsSync(path)).toBe(true)

      const backupDir = join(dirname(path), 'backups')
      const backups = readdirSync(backupDir).filter((f) =>
        /^patrimonio-\d+\.db$/.test(f),
      )
      expect(backups.length).toBe(1)

      await expect(importSqlite(path, databaseUrl)).rejects.toThrow(
        'O Postgres já tem equipamento.',
      )

      const countAfter = await pg`SELECT count(*)::int AS c FROM equipment`
      expect((countAfter as Array<{ c: number }>)[0]?.c).toBe(1)

      const backupsAfter = readdirSync(backupDir).filter((f) =>
        /^patrimonio-\d+\.db$/.test(f),
      )
      expect(backupsAfter.length).toBe(1)
    })

    test('aplica as migrações pendentes de um sqlite antigo antes de importar', async () => {
      const path = makeOldSqlite(5, 'Recepção')

      const pg = await resetPostgres(databaseUrl)
      const counts = await importSqlite(path, databaseUrl)
      expect(counts.sectors).toBe(1)

      const rows = await pg`SELECT name FROM sectors WHERE id = 5`
      expect((rows as Array<{ name: string }>)[0]?.name).toBe('Recepção')
    })
  })

  describe('restaurar pela interface (importDatabase) no Postgres', () => {
    test('um .db da instalação avulsa substitui os dados atuais', async () => {
      const pg = await resetPostgres(databaseUrl)
      await pg`INSERT INTO sectors (id, name, active, created_at, updated_at) VALUES (1, 'Antigo', 1, '2026-01-01', '2026-01-01')`

      await importDatabase(readFileSync(makeOldSqlite(8, 'Sala 8')))

      const rows = await pg`SELECT id, name FROM sectors ORDER BY id`
      expect(rows.map((r: { id: unknown; name: string }) => [Number(r.id), r.name])).toEqual([[8, 'Sala 8']])
    })

    test('recusa um SQLite que não é do patrimônio e não apaga nada', async () => {
      const pg = await resetPostgres(databaseUrl)
      await pg`INSERT INTO sectors (id, name, active, created_at, updated_at) VALUES (1, 'Fica', 1, '2026-01-01', '2026-01-01')`
      mkdirSync(dir, { recursive: true })
      const path = join(dir, `other-${Date.now()}.db`)
      const other = new Database(path, { create: true })
      other.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY)')
      other.close()

      await expect(importDatabase(readFileSync(path))).rejects.toThrow('Arquivo não é um banco do Patrimônio.')
      const rows = await pg`SELECT name FROM sectors`
      expect(rows.map((r: { name: string }) => r.name)).toEqual(['Fica'])
    })
  })
}

// A database as the standalone install left it before the English schema: migrations 1 and 2 only.
function makeOldSqlite(sectorId: number, sectorName: string): string {
  const dir = join(process.cwd(), 'data', 'import-sqlite-test')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `old-${sectorId}-${Date.now()}.db`)
  const migrations = join(import.meta.dir, 'migrations')
  const old = new Database(path, { create: true })
  old.exec(
    'CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, description TEXT NOT NULL, applied_at TEXT NOT NULL)',
  )
  for (const [version, file] of [
    [1, '001_init.sql'],
    [2, '002_manutencao_regular.sql'],
  ] as const) {
    old.exec(readFileSync(join(migrations, file), 'utf8'))
    old.query(`INSERT INTO schema_migrations VALUES (?, 'old', '2026-01-01 00:00:00')`).run(version)
  }
  old
    .query(
      `INSERT INTO setores (id, nome, descricao, ativo, created_at, updated_at)
       VALUES (?, ?, NULL, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`,
    )
    .run(sectorId, sectorName)
  old.close()
  return path
}