import { getPostgres, usesPostgres } from './postgres'
import { getSqlite } from './sqlite'

export type SectorRow = {
  id: number
  name: string
  description: string | null
  active: boolean
}

export class SectorError extends Error {
  constructor(message: string) {
    super(message)
  }
}

function mapSector(row: Record<string, unknown>): SectorRow {
  const active = row.active
  return {
    id: Number(row.id),
    name: String(row.name),
    description: row.description == null ? null : String(row.description),
    active: active === true || active === 1 || active === '1',
  }
}

function usePostgres(): boolean {
  return usesPostgres()
}

export async function listSectors(includeInactive: boolean): Promise<SectorRow[]> {
  if (usePostgres()) {
    const sql = getPostgres()
    const rows = includeInactive
      ? await sql`
          SELECT id, name, description, active
          FROM sectors
          ORDER BY name ASC, id ASC
        `
      : await sql`
          SELECT id, name, description, active
          FROM sectors
          WHERE active = 1
          ORDER BY name ASC, id ASC
        `
    return ((Array.isArray(rows) ? rows : []) as Record<string, unknown>[]).map(mapSector)
  }

  const connection = getSqlite()
  const query = includeInactive
    ? 'SELECT id, name, description, active FROM sectors ORDER BY name COLLATE NOCASE ASC, id ASC'
    : 'SELECT id, name, description, active FROM sectors WHERE active = 1 ORDER BY name COLLATE NOCASE ASC, id ASC'
  return (connection.prepare(query).all() as Record<string, unknown>[]).map(mapSector)
}

export async function getSector(id: number): Promise<SectorRow | null> {
  if (usePostgres()) {
    const sql = getPostgres()
    const rows = await sql`
      SELECT id, name, description, active
      FROM sectors
      WHERE id = ${id}
    `
    const row = (Array.isArray(rows) ? rows[0] : rows) as Record<string, unknown> | undefined
    return row ? mapSector(row) : null
  }

  const row = getSqlite()
    .prepare('SELECT id, name, description, active FROM sectors WHERE id = ?')
    .get(id) as Record<string, unknown> | null
  return row ? mapSector(row) : null
}

async function nameTaken(name: string, exceptId?: number): Promise<boolean> {
  const needle = name.trim().toLowerCase()
  const sectors = await listSectors(true)
  return sectors.some(
    (sector) => sector.name.toLowerCase() === needle && sector.id !== exceptId,
  )
}

export async function saveSector(input: {
  id?: number
  name: string
  description: string | null
  active: boolean
}): Promise<SectorRow> {
  if (await nameTaken(input.name, input.id)) {
    throw new SectorError('Já existe um setor com este nome.')
  }
  const now = new Date().toISOString()
  const active = input.active ? 1 : 0

  if (input.id != null) {
    const current = await getSector(input.id)
    if (!current) throw new SectorError('Setor não encontrado.')
    if (usePostgres()) {
      const sql = getPostgres()
      const rows = await sql`
        UPDATE sectors
        SET name = ${input.name},
            description = ${input.description},
            active = ${active},
            updated_at = ${now}
        WHERE id = ${input.id}
        RETURNING id, name, description, active
      `
      const row = (Array.isArray(rows) ? rows[0] : rows) as Record<string, unknown>
      return mapSector(row)
    }
    getSqlite()
      .prepare(
        'UPDATE sectors SET name = ?, description = ?, active = ?, updated_at = ? WHERE id = ?',
      )
      .run(input.name, input.description, active, now, input.id)
    const updated = await getSector(input.id)
    if (!updated) throw new SectorError('Setor não encontrado.')
    return updated
  }

  if (usePostgres()) {
    const sql = getPostgres()
    const rows = await sql`
      INSERT INTO sectors (name, description, active, created_at, updated_at)
      VALUES (${input.name}, ${input.description}, ${active}, ${now}, ${now})
      RETURNING id, name, description, active
    `
    const row = (Array.isArray(rows) ? rows[0] : rows) as Record<string, unknown>
    return mapSector(row)
  }

  const result = getSqlite()
    .prepare(
      'INSERT INTO sectors (name, description, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(input.name, input.description, active, now, now)
  const created = await getSector(Number(result.lastInsertRowid))
  if (!created) throw new SectorError('Setor não encontrado.')
  return created
}

export async function deleteSector(id: number): Promise<void> {
  const current = await getSector(id)
  if (!current) throw new SectorError('Setor não encontrado.')

  const ticketCount = await ticketsInSector(id)
  if (ticketCount > 0) {
    throw new SectorError(
      'Não é possível excluir: há chamados neste setor. Inative o setor.',
    )
  }

  if (usePostgres()) {
    const sql = getPostgres()
    await sql`DELETE FROM sectors WHERE id = ${id}`
    return
  }
  getSqlite().prepare('DELETE FROM sectors WHERE id = ?').run(id)
}

async function ticketsInSector(id: number): Promise<number> {
  if (usePostgres()) {
    const sql = getPostgres()
    const rows = await sql`SELECT COUNT(*) AS c FROM tickets WHERE sector_id = ${id}`
    const row = (Array.isArray(rows) ? rows[0] : rows) as { c?: unknown } | undefined
    return Number(row?.c ?? 0)
  }
  const row = getSqlite()
    .prepare('SELECT COUNT(*) AS c FROM tickets WHERE sector_id = ?')
    .get(id) as { c: number }
  return Number(row.c)
}
