import type { Database } from 'bun:sqlite'
import type { MaintenanceFields, MaintenanceType } from '@/lib/maintenance-fields'
import { listAttachmentMeta, type AttachmentMeta } from './attachments'
import { getPostgres, usesPostgres } from './postgres'
import { getSqlite } from './sqlite'

const TICKET_COLUMNS =
  'id, title, description, state, priority, assignee, author, author_name, created_at, asset_tag, maintenance_type, opened_on, problem, cost_cents, service_provider, sector, sector_id'

export const TICKET_STATES = [
  'aberto',
  'em_andamento',
  'resolvido',
  'cancelado',
] as const

export const TICKET_PRIORITIES = ['baixa', 'media', 'alta'] as const

export type TicketState = (typeof TICKET_STATES)[number]
export type TicketPriority = (typeof TICKET_PRIORITIES)[number]

export type CommentRow = {
  id: number
  ticket_id: number
  author: string
  authorName: string | null
  body: string
  created_at: string
  visibleToAuthor: boolean
}

export type TicketRow = {
  id: number
  title: string
  description: string
  state: TicketState
  priority: TicketPriority
  assignee: string | null
  author: string
  authorName: string | null
  created_at: string
  asset_tag: string | null
  maintenance_type: MaintenanceType | null
  opened_on: string | null
  problem: string | null
  cost_cents: number | null
  service_provider: string | null
  sector: string | null
  sector_id: number | null
}

export type TicketWithComments = TicketRow & {
  comments: CommentRow[]
  attachments: AttachmentMeta[]
}

function usePostgres(): boolean {
  return usesPostgres()
}

function mapTicket(row: Record<string, unknown>): TicketRow {
  return {
    id: Number(row.id),
    title: String(row.title),
    description: String(row.description),
    state: String(row.state) as TicketState,
    priority: String(row.priority) as TicketPriority,
    assignee: row.assignee == null ? null : String(row.assignee),
    author: String(row.author),
    authorName: row.author_name == null ? null : String(row.author_name),
    created_at: String(row.created_at),
    asset_tag: row.asset_tag == null ? null : String(row.asset_tag),
    maintenance_type:
      row.maintenance_type == null
        ? null
        : (String(row.maintenance_type) as MaintenanceType),
    opened_on: row.opened_on == null ? null : String(row.opened_on),
    problem: row.problem == null ? null : String(row.problem),
    cost_cents: row.cost_cents == null ? null : Number(row.cost_cents),
    service_provider:
      row.service_provider == null ? null : String(row.service_provider),
    sector: row.sector == null ? null : String(row.sector),
    sector_id: row.sector_id == null ? null : Number(row.sector_id),
  }
}

function mapComment(row: Record<string, unknown>): CommentRow {
  return {
    id: Number(row.id),
    ticket_id: Number(row.ticket_id),
    author: String(row.author),
    authorName: row.author_name == null ? null : String(row.author_name),
    body: String(row.body),
    created_at: String(row.created_at),
    visibleToAuthor: Boolean(row.visible_to_author),
  }
}

function commentsForTicketsSqlite(
  connection: Database,
  ticketIds: number[],
): Map<number, CommentRow[]> {
  const map = new Map<number, CommentRow[]>()
  if (ticketIds.length === 0) return map
  for (const id of ticketIds) {
    map.set(id, [])
  }
  const placeholders = ticketIds.map(() => '?').join(', ')
  const stmt = connection.prepare(
    `SELECT id, ticket_id, author, author_name, body, created_at, visible_to_author FROM comments WHERE ticket_id IN (${placeholders}) ORDER BY id ASC`,
  )
  const rows = stmt.all(...ticketIds) as Record<string, unknown>[]
  for (const row of rows) {
    const comment = mapComment(row)
    const list = map.get(comment.ticket_id) ?? []
    list.push(comment)
    map.set(comment.ticket_id, list)
  }
  return map
}

function commentsForTicketSqlite(
  connection: Database,
  ticketId: number,
): CommentRow[] {
  const stmt = connection.prepare(
    'SELECT id, ticket_id, author, author_name, body, created_at, visible_to_author FROM comments WHERE ticket_id = ? ORDER BY id ASC',
  )
  return (stmt.all(ticketId) as Record<string, unknown>[]).map(mapComment)
}

export async function createTicket(
  input: {
    title: string
    description: string
    priority: TicketPriority
    author: string
    authorName: string
    state?: TicketState
    sector: string
    sectorId: number
  } & MaintenanceFields,
): Promise<TicketWithComments> {
  const createdAt = new Date().toISOString()
  const state: TicketState = input.state === 'resolvido' ? 'resolvido' : 'aberto'
  if (usePostgres()) {
    const sql = getPostgres()
    const rows = await sql`
      INSERT INTO tickets (
        title, description, state, priority, assignee, author, author_name, created_at,
        asset_tag, maintenance_type, opened_on, problem, cost_cents, service_provider, sector, sector_id
      )
      VALUES (
        ${input.title}, ${input.description}, ${state}, ${input.priority}, NULL, ${input.author}, ${input.authorName}, ${createdAt},
        ${input.assetTag}, ${input.maintenanceType}, ${input.openedOn}, ${input.problem}, ${input.costCents}, ${input.serviceProvider}, ${input.sector}, ${input.sectorId}
      )
      RETURNING id, title, description, state, priority, assignee, author, author_name, created_at,
        asset_tag, maintenance_type, opened_on, problem, cost_cents, service_provider, sector, sector_id
    `
    const row = Array.isArray(rows) ? rows[0] : rows
    const ticket = mapTicket(row as Record<string, unknown>)
    return { ...ticket, comments: [], attachments: [] }
  }

  const connection = getSqlite()
  const stmt = connection.prepare(`
    INSERT INTO tickets (
      title, description, state, priority, assignee, author, author_name, created_at,
      asset_tag, maintenance_type, opened_on, problem, cost_cents, service_provider, sector, sector_id
    )
    VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const result = stmt.run(
    input.title,
    input.description,
    state,
    input.priority,
    input.author,
    input.authorName,
    createdAt,
    input.assetTag,
    input.maintenanceType,
    input.openedOn,
    input.problem,
    input.costCents,
    input.serviceProvider,
    input.sector,
    input.sectorId,
  )
  const id = Number(result.lastInsertRowid)
  const ticket = connection
    .prepare(`SELECT ${TICKET_COLUMNS} FROM tickets WHERE id = ?`)
    .get(id) as Record<string, unknown>
  return { ...mapTicket(ticket), comments: [], attachments: [] }
}

export async function listTickets(
  authorFilter?: string,
): Promise<TicketWithComments[]> {
  if (usePostgres()) {
    const sql = getPostgres()
    const rows = authorFilter
      ? await sql`
          SELECT id, title, description, state, priority, assignee, author, author_name, created_at, asset_tag, maintenance_type, opened_on, problem, cost_cents, service_provider, sector, sector_id
          FROM tickets
          WHERE author = ${authorFilter}
          ORDER BY id ASC
        `
      : await sql`
          SELECT id, title, description, state, priority, assignee, author, author_name, created_at, asset_tag, maintenance_type, opened_on, problem, cost_cents, service_provider, sector, sector_id
          FROM tickets
          ORDER BY id ASC
        `
    const ticketRows = (Array.isArray(rows) ? rows : []) as Record<
      string,
      unknown
    >[]
    const tickets = ticketRows.map(mapTicket)
    const idSet = new Set(tickets.map((t) => t.id))
    const commentsByTicket = new Map<number, CommentRow[]>()
    for (const id of idSet) commentsByTicket.set(id, [])
    if (idSet.size > 0) {
      const commentRows = await sql`
        SELECT id, ticket_id, author, author_name, body, created_at, visible_to_author
        FROM comments
        ORDER BY id ASC
      `
      for (const row of (Array.isArray(commentRows) ? commentRows : []) as Record<
        string,
        unknown
      >[]) {
        const comment = mapComment(row)
        if (!idSet.has(comment.ticket_id)) continue
        const list = commentsByTicket.get(comment.ticket_id) ?? []
        list.push(comment)
        commentsByTicket.set(comment.ticket_id, list)
      }
    }
    const attachments = await listAttachmentMeta(tickets.map((t) => t.id))
    return tickets.map((ticket) => ({
      ...ticket,
      comments: commentsByTicket.get(ticket.id) ?? [],
      attachments: attachments.get(ticket.id) ?? [],
    }))
  }

  const connection = getSqlite()
  const rows = authorFilter
    ? (connection
        .prepare(
          'SELECT id, title, description, state, priority, assignee, author, author_name, created_at, asset_tag, maintenance_type, opened_on, problem, cost_cents, service_provider, sector, sector_id FROM tickets WHERE author = ? ORDER BY id ASC',
        )
        .all(authorFilter) as Record<string, unknown>[])
    : (connection
        .prepare(
          'SELECT id, title, description, state, priority, assignee, author, author_name, created_at, asset_tag, maintenance_type, opened_on, problem, cost_cents, service_provider, sector, sector_id FROM tickets ORDER BY id ASC',
        )
        .all() as Record<string, unknown>[])
  const tickets = rows.map(mapTicket)
  const commentsMap = commentsForTicketsSqlite(
    connection,
    tickets.map((t) => t.id),
  )
  const attachments = await listAttachmentMeta(tickets.map((t) => t.id))
  return tickets.map((ticket) => ({
    ...ticket,
    comments: commentsMap.get(ticket.id) ?? [],
    attachments: attachments.get(ticket.id) ?? [],
  }))
}

export async function getTicketById(id: number): Promise<TicketRow | null> {
  if (usePostgres()) {
    const sql = getPostgres()
    const rows = await sql`
      SELECT id, title, description, state, priority, assignee, author, author_name, created_at, asset_tag, maintenance_type, opened_on, problem, cost_cents, service_provider, sector, sector_id
      FROM tickets
      WHERE id = ${id}
    `
    const row = Array.isArray(rows) ? rows[0] : rows
    if (!row) return null
    return mapTicket(row as Record<string, unknown>)
  }

  const connection = getSqlite()
  const row = connection
    .prepare(
      'SELECT id, title, description, state, priority, assignee, author, author_name, created_at, asset_tag, maintenance_type, opened_on, problem, cost_cents, service_provider, sector, sector_id FROM tickets WHERE id = ?',
    )
    .get(id) as Record<string, unknown> | null
  if (!row) return null
  return mapTicket(row)
}

export async function updateTicket(
  id: number,
  patch: { state?: TicketState; assignee?: string | null },
): Promise<TicketWithComments | null> {
  const existing = await getTicketById(id)
  if (!existing) return null

  const state = patch.state ?? existing.state
  const assignee =
    patch.assignee !== undefined ? patch.assignee : existing.assignee

  if (usePostgres()) {
    const sql = getPostgres()
    await sql`
      UPDATE tickets
      SET state = ${state}, assignee = ${assignee},
        state_changed_at = CASE WHEN state != ${state} THEN ${new Date().toISOString()}::text ELSE state_changed_at END
      WHERE id = ${id}
    `
    const updated = await getTicketById(id)
    if (!updated) return null
    const commentRows = await sql`
      SELECT id, ticket_id, author, author_name, body, created_at, visible_to_author
      FROM comments
      WHERE ticket_id = ${id}
      ORDER BY id ASC
    `
    const comments = (
      Array.isArray(commentRows) ? commentRows : []
    ).map((row) => mapComment(row as Record<string, unknown>))
    const attachments = (await listAttachmentMeta([id])).get(id) ?? []
    return { ...updated, comments, attachments }
  }

  const connection = getSqlite()
  connection
    .prepare(
      'UPDATE tickets SET state = ?, assignee = ?, state_changed_at = CASE WHEN state != ? THEN ? ELSE state_changed_at END WHERE id = ?',
    )
    .run(state, assignee, state, new Date().toISOString(), id)
  const updated = await getTicketById(id)
  if (!updated) return null
  return {
    ...updated,
    comments: commentsForTicketSqlite(connection, id),
    attachments: (await listAttachmentMeta([id])).get(id) ?? [],
  }
}

export async function addComment(
  ticketId: number,
  author: string,
  authorName: string,
  body: string,
  visibleToAuthor = false,
): Promise<CommentRow | null> {
  if (!(await getTicketById(ticketId))) return null
  const createdAt = new Date().toISOString()

  if (usePostgres()) {
    const sql = getPostgres()
    const rows = await sql`
      INSERT INTO comments (ticket_id, author, author_name, body, created_at, visible_to_author)
      VALUES (${ticketId}, ${author}, ${authorName}, ${body}, ${createdAt}, ${visibleToAuthor})
      RETURNING id, ticket_id, author, author_name, body, created_at, visible_to_author
    `
    const row = Array.isArray(rows) ? rows[0] : rows
    return mapComment(row as Record<string, unknown>)
  }

  const connection = getSqlite()
  const result = connection
    .prepare(
      'INSERT INTO comments (ticket_id, author, author_name, body, created_at, visible_to_author) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(ticketId, author, authorName, body, createdAt, visibleToAuthor ? 1 : 0)
  const id = Number(result.lastInsertRowid)
  const row = connection
    .prepare(
      'SELECT id, ticket_id, author, author_name, body, created_at, visible_to_author FROM comments WHERE id = ?',
    )
    .get(id) as Record<string, unknown>
  return mapComment(row)
}

const CLOSED_WINDOW_MS = 7 * 86_400_000

export async function listRecentTicketsByAuthor(
  author: string,
  now: Date,
): Promise<{ id: number; title: string; state: TicketState; created_at: string }[]> {
  const cutoff = new Date(now.getTime() - CLOSED_WINDOW_MS).toISOString()
  const rows = usePostgres()
    ? await getPostgres()`
        SELECT id, title, state, created_at FROM tickets
        WHERE author = ${author}
          AND (state IN ('aberto', 'em_andamento') OR COALESCE(state_changed_at, created_at) >= ${cutoff})
        ORDER BY id DESC LIMIT 5`
    : getSqlite()
        .prepare(
          `SELECT id, title, state, created_at FROM tickets
           WHERE author = ?
             AND (state IN ('aberto', 'em_andamento') OR COALESCE(state_changed_at, created_at) >= ?)
           ORDER BY id DESC LIMIT 5`,
        )
        .all(author, cutoff)
  return (Array.from(rows) as Record<string, unknown>[]).map((r) => ({
    id: Number(r.id),
    title: String(r.title),
    state: String(r.state) as TicketState,
    created_at: String(r.created_at),
  }))
}

export async function getTicketForAuthor(
  id: number,
  author: string,
): Promise<{
  id: number
  title: string
  state: TicketState
  sector: string | null
  created_at: string
  comments: { body: string; created_at: string }[]
} | null> {
  const ticket = await getTicketById(id)
  if (!ticket || ticket.author !== author) return null
  const rows = usePostgres()
    ? await getPostgres()`
        SELECT body, created_at FROM comments
        WHERE ticket_id = ${id} AND visible_to_author ORDER BY id DESC LIMIT 3`
    : getSqlite()
        .prepare(
          'SELECT body, created_at FROM comments WHERE ticket_id = ? AND visible_to_author = 1 ORDER BY id DESC LIMIT 3',
        )
        .all(id)
  const comments = (Array.from(rows) as Record<string, unknown>[])
    .map((r) => ({ body: String(r.body), created_at: String(r.created_at) }))
    .reverse()
  return {
    id: ticket.id,
    title: ticket.title,
    state: ticket.state,
    sector: ticket.sector,
    created_at: ticket.created_at,
    comments,
  }
}
