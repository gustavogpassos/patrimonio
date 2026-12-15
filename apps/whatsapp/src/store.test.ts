import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { postgresStore, type Store } from './store'

const url = process.env.TEST_DATABASE_URL
let sql: SQL
let store: Store
const T = new Date('2026-12-15T12:00:00Z')
const phone = `t${Date.now()}`

beforeAll(async () => {
  if (!url) return
  sql = new SQL(url)
  store = await postgresStore(sql)
})
afterAll(async () => {
  if (url) await sql.close()
})

test.skipIf(!url)('open/latest returns the most recent per phone, data round-trips as JSON', async () => {
  await store.open(phone, 'Ana', T, { step: 'menu' })
  const second = await store.open(phone, 'Ana', T, { step: 'setor', sectors: [{ id: 1, name: 'TI' }] })
  await store.open(`${phone}x`, 'Bia', T, { step: 'menu' })
  const latest = await store.latest(phone)
  expect(latest).toMatchObject({ id: second.id, state: 'em_fluxo', contactName: 'Ana', ticketId: null, closeReason: null })
  expect(latest!.data).toEqual({ step: 'setor', sectors: [{ id: 1, name: 'TI' }] })
  expect(latest!.lastMessageAt).toEqual(T)
  expect(await store.latest('nobody')).toBeNull()
})

test.skipIf(!url)('update patches only given fields; close sets state and reason', async () => {
  const c = await store.open(`${phone}u`, 'Ana', T, { step: 'menu' })
  const later = new Date(T.getTime() + 60000)
  await store.update(c.id, { state: 'aguardando_atendimento', ticketId: 9, lastMessageAt: later })
  expect(await store.latest(`${phone}u`)).toMatchObject({ state: 'aguardando_atendimento', ticketId: 9, lastMessageAt: later, data: { step: 'menu' } })
  await store.close(c.id, 'atendente', later)
  expect(await store.latest(`${phone}u`)).toMatchObject({ state: 'encerrada', closeReason: 'atendente', ticketId: 9 })
})

test.skipIf(!url)('record returns false for a repeated message id; isBotMessage', async () => {
  const c = await store.open(`${phone}r`, 'Ana', T, { step: 'menu' })
  const m = { conversationId: c.id, direction: 'bot' as const, messageId: `${phone}-1`, kind: 'texto' as const, body: 'oi', sentAt: T }
  expect(await store.record(m)).toBe(true)
  expect(await store.record(m)).toBe(false)
  expect(await store.isBotMessage(m.messageId)).toBe(true)
  expect(await store.isBotMessage('unknown')).toBe(false)
})

test.skipIf(!url)('link attaches a message to a conversation; unrecord lets it be recorded again', async () => {
  const c = await store.open(`${phone}l`, 'Ana', T, { step: 'menu' })
  const m = { conversationId: null, direction: 'in' as const, messageId: `${phone}-l`, kind: 'texto' as const, body: 'oi', sentAt: T }
  expect(await store.record(m)).toBe(true)
  await store.link(m.messageId, c.id)
  const rows = await sql`SELECT conversation_id FROM messages WHERE whatsapp_message_id = ${m.messageId}`
  expect(rows[0].conversation_id).toBe(c.id)
  await store.unrecord(m.messageId)
  expect(await store.record(m)).toBe(true)
})
