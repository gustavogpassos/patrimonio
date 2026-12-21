import type { SQL } from 'bun'
import type { MessageKind } from './evolution/parse'
import type { FlowData } from './conversation/flows'
import type { CloseReason, ConversationState } from './conversation/rules'

export type Conversation = {
  id: number
  phone: string
  contactName: string
  state: ConversationState
  data: FlowData
  ticketId: number | null
  closeReason: CloseReason | null
  lastMessageAt: Date
}
export type Store = {
  latest(phone: string): Promise<Conversation | null>
  open(phone: string, contactName: string, at: Date, data: FlowData): Promise<Conversation>
  update(
    id: number,
    patch: Partial<Pick<Conversation, 'state' | 'data' | 'ticketId'>> & { lastMessageAt?: Date },
  ): Promise<void>
  close(id: number, reason: CloseReason, at: Date): Promise<void>
  // false when whatsapp_message_id already exists (Evolution redelivery)
  record(m: {
    conversationId: number | null
    direction: 'in' | 'bot' | 'atendente'
    messageId: string
    kind: MessageKind
    body: string | null
    sentAt: Date
  }): Promise<boolean>
  isBotMessage(messageId: string): Promise<boolean>
  // attaches an already recorded message to a conversation
  link(messageId: string, conversationId: number): Promise<void>
  // forgets a recorded message so Evolution's redelivery is handled again
  unrecord(messageId: string): Promise<void>
}

type Row = {
  id: number
  phone: string
  contact_name: string
  state: ConversationState
  data: FlowData | string
  ticket_id: number | null
  close_reason: CloseReason | null
  last_message_at: Date
}

const toConversation = (r: Row): Conversation => ({
  id: r.id,
  phone: r.phone,
  contactName: r.contact_name,
  state: r.state,
  data: typeof r.data === 'string' ? JSON.parse(r.data) : r.data,
  ticketId: r.ticket_id,
  closeReason: r.close_reason,
  lastMessageAt: new Date(r.last_message_at),
})

export async function postgresStore(sql: SQL): Promise<Store> {
  await sql`
    CREATE TABLE IF NOT EXISTS conversations (
      id SERIAL PRIMARY KEY,
      phone TEXT NOT NULL,
      contact_name TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL,
      data JSONB NOT NULL DEFAULT '{}',
      ticket_id INTEGER,
      close_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_message_at TIMESTAMPTZ NOT NULL,
      closed_at TIMESTAMPTZ
    )`
  await sql`CREATE INDEX IF NOT EXISTS conversations_phone_idx ON conversations (phone, id DESC)`
  await sql`
    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      conversation_id INTEGER REFERENCES conversations(id),
      direction TEXT NOT NULL,
      whatsapp_message_id TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL,
      body TEXT,
      sent_at TIMESTAMPTZ NOT NULL
    )`

  return {
    async latest(phone) {
      const rows: Row[] = await sql`SELECT * FROM conversations WHERE phone = ${phone} ORDER BY id DESC LIMIT 1`
      return rows[0] ? toConversation(rows[0]) : null
    },
    async open(phone, contactName, at, data) {
      const rows: Row[] = await sql`
        INSERT INTO conversations (phone, contact_name, state, data, last_message_at)
        VALUES (${phone}, ${contactName}, 'em_fluxo', ${JSON.stringify(data)}::jsonb, ${at})
        RETURNING *`
      return toConversation(rows[0]!)
    },
    async update(id, patch) {
      await sql`
        UPDATE conversations SET
          state = COALESCE(${patch.state ?? null}, state),
          data = COALESCE(${patch.data ? JSON.stringify(patch.data) : null}::jsonb, data),
          ticket_id = COALESCE(${patch.ticketId ?? null}, ticket_id),
          last_message_at = COALESCE(${patch.lastMessageAt ?? null}, last_message_at)
        WHERE id = ${id}`
    },
    async close(id, reason, at) {
      await sql`
        UPDATE conversations SET state = 'encerrada', close_reason = ${reason}, closed_at = now(),
          last_message_at = GREATEST(last_message_at, ${at})
        WHERE id = ${id}`
    },
    async record(m) {
      const rows = await sql`
        INSERT INTO messages (conversation_id, direction, whatsapp_message_id, kind, body, sent_at)
        VALUES (${m.conversationId}, ${m.direction}, ${m.messageId}, ${m.kind}, ${m.body}, ${m.sentAt})
        ON CONFLICT (whatsapp_message_id) DO NOTHING
        RETURNING id`
      return rows.length > 0
    },
    async isBotMessage(messageId) {
      const rows = await sql`SELECT 1 FROM messages WHERE whatsapp_message_id = ${messageId} AND direction = 'bot'`
      return rows.length > 0
    },
    async link(messageId, conversationId) {
      await sql`UPDATE messages SET conversation_id = ${conversationId} WHERE whatsapp_message_id = ${messageId}`
    },
    async unrecord(messageId) {
      await sql`DELETE FROM messages WHERE whatsapp_message_id = ${messageId}`
    },
  }
}
