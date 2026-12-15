import { getPostgres, usesPostgres } from './postgres'
import { getSqlite } from './sqlite'

export const ATTACHMENT_TYPES = ['image/jpeg', 'image/png', 'image/webp']
export const ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024
export const ATTACHMENT_MAX_PER_TICKET = 5

export type AttachmentMeta = {
  id: number
  filename: string | null
  content_type: string
  size: number
}

export async function addAttachment(input: {
  ticketId: number
  filename: string | null
  contentType: string
  data: Uint8Array
}): Promise<{ id: number }> {
  const createdAt = new Date().toISOString()
  if (usesPostgres()) {
    const rows = await getPostgres()`
      INSERT INTO attachments (ticket_id, filename, content_type, size, data, created_at)
      VALUES (${input.ticketId}, ${input.filename}, ${input.contentType}, ${input.data.byteLength}, ${input.data}, ${createdAt})
      RETURNING id`
    return { id: Number((rows[0] as Record<string, unknown>).id) }
  }
  const result = getSqlite()
    .prepare(
      'INSERT INTO attachments (ticket_id, filename, content_type, size, data, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(input.ticketId, input.filename, input.contentType, input.data.byteLength, input.data, createdAt)
  return { id: Number(result.lastInsertRowid) }
}

export async function countAttachments(ticketId: number): Promise<number> {
  const rows = usesPostgres()
    ? await getPostgres()`SELECT COUNT(*) AS n FROM attachments WHERE ticket_id = ${ticketId}`
    : getSqlite().prepare('SELECT COUNT(*) AS n FROM attachments WHERE ticket_id = ?').all(ticketId)
  return Number((rows[0] as Record<string, unknown>).n)
}

export async function getAttachment(
  ticketId: number,
  id: number,
): Promise<{ contentType: string; data: Uint8Array } | null> {
  const rows = usesPostgres()
    ? await getPostgres()`SELECT content_type, data FROM attachments WHERE id = ${id} AND ticket_id = ${ticketId}`
    : getSqlite()
        .prepare('SELECT content_type, data FROM attachments WHERE id = ? AND ticket_id = ?')
        .all(id, ticketId)
  const row = rows[0] as Record<string, unknown> | undefined
  if (!row) return null
  return { contentType: String(row.content_type), data: new Uint8Array(row.data as ArrayBuffer) }
}

export async function listAttachmentMeta(
  ticketIds: number[],
): Promise<Map<number, AttachmentMeta[]>> {
  const map = new Map<number, AttachmentMeta[]>(ticketIds.map((id) => [id, []]))
  if (ticketIds.length === 0) return map
  const rows = (
    usesPostgres()
      ? await getPostgres()`
          SELECT id, ticket_id, filename, content_type, size FROM attachments
          WHERE ticket_id IN ${getPostgres()(ticketIds)} ORDER BY id ASC`
      : getSqlite()
          .prepare(
            `SELECT id, ticket_id, filename, content_type, size FROM attachments
             WHERE ticket_id IN (${ticketIds.map(() => '?').join(', ')}) ORDER BY id ASC`,
          )
          .all(...ticketIds)
  ) as Record<string, unknown>[]
  for (const r of rows) {
    map.get(Number(r.ticket_id))?.push({
      id: Number(r.id),
      filename: r.filename == null ? null : String(r.filename),
      content_type: String(r.content_type),
      size: Number(r.size),
    })
  }
  return map
}
