import { expect, test } from 'bun:test'
import type { Chamados } from './chamados'
import type { Evolution } from './evolution/client'
import type { InboundEvent } from './evolution/parse'
import { handleInbound, handleNotice, type Deps } from './handle'
import { memoryStore } from './test/memory-store'
import * as m from './messages'

const sectors = [{ id: 1, name: 'TI' }, { id: 2, name: 'Financeiro' }]
const T0 = Date.parse('2026-12-15T12:00:00Z')

function setup(failSends = 0) {
  const store = memoryStore()
  const sent: { phone: string; text: string }[] = []
  let ids = 0
  const evolution: Evolution = {
    ensureInstance: async () => {},
    connection: async () => ({ state: 'conectado', qr: null }),
    logout: async () => {},
    sendText: async (phone, text) => {
      if (failSends > 0 && failSends-- > 0) throw new Error('evolution down')
      return (sent.push({ phone, text }), `B${++ids}`)
    },
    downloadMedia: async () => ({ contentType: 'image/jpeg', data: new Uint8Array([1]) }),
  }
  const chamados: Chamados = {
    sectors: async () => sectors,
    createTicket: async () => ({ id: 42 }),
    attach: async () => {},
    listTickets: async () => [],
    ticket: async () => {
      throw new Error('unused')
    },
  }
  const deps: Deps = { store, evolution, chamados }
  let n = 0
  const msg = (phone: string, text: string | null, o: Partial<InboundEvent> = {}): InboundEvent => ({
    phone,
    contactName: 'Maria',
    fromMe: false,
    messageId: `M${++n}`,
    kind: 'texto',
    text,
    sentAt: new Date(T0 + n * 1000),
    ...o,
  })
  return { store, sent, deps, msg }
}

test('redelivery of the same message gets one answer', async () => {
  const { deps, sent, msg } = setup()
  const e = msg('551', 'oi')
  await handleInbound(e, deps)
  await handleInbound(e, deps)
  expect(sent.map((s) => s.text)).toEqual([m.menuText('Maria')])
})

test('bot message coming back as fromMe does not become attendant', async () => {
  const { deps, store, sent, msg } = setup()
  await handleInbound(msg('551', 'oi'), deps)
  await handleInbound(msg('551', '3'), deps)
  expect(sent.at(-1)!.text).toBe(m.AGUARDE_ATENDENTE)
  await handleInbound(msg('551', m.AGUARDE_ATENDENTE, { fromMe: true, messageId: 'B2' }), deps)
  expect(store.conversations[0]!.state).toBe('aguardando_atendimento')
})

test('attendant reply moves to em_atendimento; closing phrase closes with atendente', async () => {
  const { deps, store, msg } = setup()
  await handleInbound(msg('551', 'oi'), deps)
  await handleInbound(msg('551', '3'), deps)
  await handleInbound(msg('551', 'Já vou ver', { fromMe: true, messageId: 'H1' }), deps)
  expect(store.conversations[0]!.state).toBe('em_atendimento')
  await handleInbound(msg('551', 'Atendimento encerrado', { fromMe: true, messageId: 'H2' }), deps)
  expect(store.conversations[0]).toMatchObject({ state: 'encerrada', closeReason: 'atendente' })
})

test('in human attention the bot stays silent', async () => {
  const { deps, sent, msg } = setup()
  await handleInbound(msg('551', 'oi'), deps)
  await handleInbound(msg('551', '3'), deps)
  await handleInbound(msg('551', 'ola', { fromMe: true, messageId: 'H1' }), deps)
  const before = sent.length
  await handleInbound(msg('551', 'obrigado'), deps)
  expect(sent).toHaveLength(before)
})

test('invalid option: "Opção inválida." then menu, old conversation closed', async () => {
  const { deps, store, sent, msg } = setup()
  await handleInbound(msg('551', 'oi'), deps)
  sent.length = 0
  await handleInbound(msg('551', '9'), deps)
  expect(sent.map((s) => s.text)).toEqual([m.OPCAO_INVALIDA, m.menuText('Maria')])
  expect(store.conversations).toHaveLength(2)
  expect(store.conversations[0]!.closeReason).toBe('opcao_invalida')
  expect(store.conversations[1]!.state).toBe('em_fluxo')
})

test('two numbers interleaved do not mix flows', async () => {
  const { deps, store, msg } = setup()
  await Promise.all([handleInbound(msg('A', 'oi'), deps), handleInbound(msg('B', 'oi'), deps)])
  await Promise.all([handleInbound(msg('A', '1'), deps), handleInbound(msg('B', '1'), deps)])
  await Promise.all([handleInbound(msg('A', '2'), deps), handleInbound(msg('B', '1'), deps)])
  expect((await store.latest('A'))!.data.sectorId).toBe(2)
  expect((await store.latest('B'))!.data.sectorId).toBe(1)
})

test('two quick messages from one number open one conversation', async () => {
  const { deps, store, msg } = setup()
  await Promise.all([handleInbound(msg('A', 'oi'), deps), handleInbound(msg('A', '1'), deps)])
  expect(store.conversations.filter((c) => c.phone === 'A')).toHaveLength(1)
})

test('attendant message to a number in em_fluxo is recorded and opens nothing', async () => {
  const { deps, store, msg } = setup()
  await handleInbound(msg('551', 'oi'), deps)
  await handleInbound(msg('551', 'psiu', { fromMe: true, messageId: 'H1' }), deps)
  await handleInbound(msg('552', 'psiu', { fromMe: true, messageId: 'H2' }), deps)
  expect(store.conversations).toHaveLength(1)
  expect(store.conversations[0]!.state).toBe('em_fluxo')
  expect(store.messages.filter((x) => x.direction === 'atendente')).toHaveLength(2)
})

const notice = { phone: '551', ticketId: 7, title: 'Impressora', state: 'resolvido', comment: 'troquei o toner' }

test('notice goes to the number and is recorded in its open conversation', async () => {
  const { deps, store, sent, msg } = setup()
  await handleInbound(msg('551', 'oi'), deps)
  sent.length = 0
  await handleNotice(notice, deps)
  const text = m.avisoText({ id: 7, title: 'Impressora', state: 'resolvido', comment: 'troquei o toner' })
  expect(sent).toEqual([{ phone: '551', text }])
  expect(store.messages.at(-1)).toMatchObject({ direction: 'bot', conversationId: 1, body: text })
})

test('notice without an open conversation opens nothing', async () => {
  const { deps, store, sent, msg } = setup()
  await handleInbound(msg('551', 'oi'), deps)
  await handleInbound(msg('551', '2'), deps) // no tickets -> closed with consulta
  expect(store.conversations[0]!.state).toBe('encerrada')
  sent.length = 0
  await handleNotice(notice, deps)
  expect(sent).toHaveLength(1)
  expect(store.conversations).toHaveLength(1)
  expect(store.messages.at(-1)!.conversationId).toBeNull()
})

test('opening message belongs to the conversation it opened', async () => {
  const { deps, store, msg } = setup()
  const e = msg('551', 'oi')
  await handleInbound(e, deps)
  expect(store.messages.find((x) => x.messageId === e.messageId)!.conversationId).toBe(1)
})

test('failed menu send: dead conversation is closed with falha', async () => {
  const { deps, store, sent, msg } = setup(1)
  await expect(handleInbound(msg('551', 'oi'), deps)).rejects.toThrow('evolution down')
  expect(store.conversations[0]).toMatchObject({ state: 'encerrada', closeReason: 'falha' })
  expect(sent.map((s) => s.text)).toEqual([m.FALHA_CHAMADOS])
})

test('flow failure before persisting: person gets the failure reply and the conversation ends with falha', async () => {
  const { deps, store, sent, msg } = setup()
  await handleInbound(msg('551', 'oi'), deps)
  deps.chamados.sectors = async () => {
    throw new Error('boom')
  }
  await expect(handleInbound(msg('551', '1'), deps)).rejects.toThrow('boom')
  expect(sent.at(-1)!.text).toBe(m.FALHA_CHAMADOS)
  expect(store.conversations[0]).toMatchObject({ state: 'encerrada', closeReason: 'falha' })
})

test('failure reply that also fails does not mask the original error', async () => {
  const { deps, store, msg } = setup()
  await handleInbound(msg('551', 'oi'), deps)
  deps.chamados.sectors = async () => {
    throw new Error('boom')
  }
  deps.evolution.sendText = async () => {
    throw new Error('down')
  }
  await expect(handleInbound(msg('551', '1'), deps)).rejects.toThrow('boom')
  expect(store.conversations[0]).toMatchObject({ state: 'encerrada', closeReason: 'falha' })
})

test('state is persisted before replies are sent: failed send does not allow a second ticket', async () => {
  const { deps, store, msg } = setup()
  let created = 0
  deps.chamados.createTicket = async () => ({ id: ++created })
  await handleInbound(msg('551', 'oi'), deps)
  await handleInbound(msg('551', '1'), deps)
  await handleInbound(msg('551', '1'), deps)
  await handleInbound(msg('551', 'impressora'), deps)
  const failing = { ...deps, evolution: { ...deps.evolution, sendText: async () => { throw new Error('down') } } }
  const e = msg('551', '1')
  await expect(handleInbound(e, failing)).rejects.toThrow('down')
  expect(store.conversations[0]).toMatchObject({ state: 'encerrada', closeReason: 'protocolo', ticketId: 1 })
  await handleInbound(e, deps) // same message again: deduped
  expect(created).toBe(1)
})

test('event without message id is ignored', async () => {
  const { deps, store, msg } = setup()
  await handleInbound(msg('551', 'oi', { messageId: '' }), deps)
  expect(store.conversations).toHaveLength(0)
})
