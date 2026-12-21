import { expect, test } from 'bun:test'
import { ChamadosError, type Chamados } from '../chamados'
import { startMenu, stepFlow, type FlowData, type FlowDeps, type FlowInput } from './flows'
import * as m from '../messages'

const sectors = [{ id: 3, name: 'Financeiro' }, { id: 1, name: 'TI' }]
const ticketRow = (id: number) => ({ id, title: `t${id}`, state: 'aberto', created_at: '2026-12-15T12:00:00Z' })
const detail = (id: number) => ({ ...ticketRow(id), sector: 'TI', comments: [{ body: 'ok', created_at: '2026-12-15T13:00:00Z' }] })

function setup(over: Partial<Chamados> = {}, failPhoto: string[] = []) {
  const calls = { created: [] as unknown[], attached: [] as number[] }
  const chamados: Chamados = {
    sectors: async () => sectors,
    createTicket: async (i) => (calls.created.push(i), { id: 42 }),
    attach: async (id) => void calls.attached.push(id),
    listTickets: async () => [],
    ticket: async (id) => detail(id),
    ...over,
  }
  const deps: FlowDeps = {
    chamados,
    downloadPhoto: async (id) => {
      if (failPhoto.includes(id)) throw new Error('download')
      return { contentType: 'image/jpeg', data: new Uint8Array([1]) }
    },
  }
  return { deps, calls }
}
const inp = (o: Partial<FlowInput>): FlowInput => ({ kind: 'texto', text: null, messageId: 'm', phone: '5511', contactName: 'Maria', ...o })
const txt = (text: string) => inp({ text })
const photo = (messageId: string, text: string | null = null) => inp({ kind: 'foto', text, messageId })

test('menu', () => expect(startMenu('Maria').replies).toEqual([m.menuText('Maria')]))
test('menu without name', () => expect(m.menuText('')).toStartWith('Olá! Como posso ajudar?'))

test('option 1 lists sectors; invalid sector reopens the menu', async () => {
  const { deps } = setup()
  const r1 = await stepFlow({ step: 'menu' }, txt('1'), deps)
  expect(r1.replies).toEqual([m.sectorsText(sectors)])
  const r2 = await stepFlow(r1.data, txt('9'), deps)
  expect(r2).toMatchObject({ replies: [m.OPCAO_INVALIDA], close: 'opcao_invalida', reopenMenu: true })
})

test('full path with album: description, 2 photos, 1 registers and attaches', async () => {
  const { deps, calls } = setup()
  let r = await stepFlow({ step: 'menu' }, txt('1'), deps)
  r = await stepFlow(r.data, txt('1'), deps)
  expect(r.data.sectorId).toBe(3)
  r = await stepFlow(r.data, photo('p1'), deps)
  expect(r.replies).toEqual([])
  expect(r.data.step).toBe('descricao')
  r = await stepFlow(r.data, txt('impressora parada'), deps)
  expect(r.replies).toEqual([m.PEDIR_FOTOS])
  r = await stepFlow(r.data, photo('p2'), deps)
  expect(r.replies).toEqual([])
  r = await stepFlow(r.data, txt('1'), deps)
  expect(calls.created).toEqual([{ phone: '5511', contactName: 'Maria', sectorId: 3, description: 'impressora parada' }])
  expect(calls.attached).toEqual([42, 42])
  expect(r).toMatchObject({ replies: [m.registrado(42)], close: 'protocolo', ticketId: 42 })
})

test('photo with caption is the description', async () => {
  const { deps } = setup()
  const r = await stepFlow({ step: 'descricao', sectorId: 3 }, photo('p1', 'tela azul'), deps)
  expect(r.replies).toEqual([m.PEDIR_FOTOS])
  expect(r.data).toMatchObject({ step: 'fotos', description: 'tela azul', photoIds: ['p1'] })
})

test('sixth photo hits the limit', async () => {
  const { deps } = setup()
  const data: FlowData = { step: 'fotos', photoIds: ['a', 'b', 'c', 'd', 'e'] }
  const r = await stepFlow(data, photo('f'), deps)
  expect(r.replies).toEqual([m.LIMITE_FOTOS])
  expect(r.data.photoIds).toHaveLength(5)
})

test('failed attach still registers', async () => {
  const { deps } = setup({}, ['b'])
  const data: FlowData = { step: 'fotos', sectorId: 3, description: 'x', photoIds: ['a', 'b'] }
  const r = await stepFlow(data, txt('1'), deps)
  expect(r.replies).toEqual([`${m.registrado(42)} ${m.NAO_ANEXEI(1)}`])
  expect(r.close).toBe('protocolo')
})

test('audio repeats the step and does not close', async () => {
  const { deps } = setup()
  const data: FlowData = { step: 'setor', sectors }
  const r = await stepFlow(data, inp({ kind: 'audio' }), deps)
  expect(r).toEqual({ replies: [m.NAO_OUCO_AUDIO], data })
})

test('other kinds repeat the step', async () => {
  const { deps } = setup()
  const r = await stepFlow({ step: 'menu' }, inp({ kind: 'outro' }), deps)
  expect(r).toEqual({ replies: [m.SO_TEXTO_E_FOTO], data: { step: 'menu' } })
})

test('photo on the menu is an invalid option', async () => {
  const { deps } = setup()
  const r = await stepFlow({ step: 'menu' }, photo('p', '1'), deps)
  expect(r).toMatchObject({ close: 'opcao_invalida', reopenMenu: true })
})

test('text other than 1 in fotos is invalid', async () => {
  const { deps } = setup()
  const r = await stepFlow({ step: 'fotos' }, txt('oi'), deps)
  expect(r.close).toBe('opcao_invalida')
})

test('lookup: none, one (shown directly), several (choose)', async () => {
  const none = setup()
  expect(await stepFlow({ step: 'menu' }, txt('2'), none.deps)).toMatchObject({ replies: [m.SEM_CHAMADOS], close: 'consulta' })

  const one = setup({ listTickets: async () => [ticketRow(7)] })
  expect(await stepFlow({ step: 'menu' }, txt('2'), one.deps)).toMatchObject({ replies: [m.detalheText(detail(7))], close: 'consulta' })

  const many = setup({ listTickets: async () => [ticketRow(9), ticketRow(7)] })
  const r = await stepFlow({ step: 'menu' }, txt('2'), many.deps)
  expect(r.replies).toEqual([m.listaText([ticketRow(9), ticketRow(7)])])
  expect(r.data.step).toBe('escolha_chamado')
  expect(await stepFlow(r.data, txt('2'), many.deps)).toMatchObject({ replies: [m.detalheText(detail(7))], close: 'consulta' })
})

test('option 3 waits for a person', async () => {
  const { deps } = setup()
  expect(await stepFlow({ step: 'menu' }, txt('3'), deps)).toMatchObject({ replies: [m.AGUARDE_ATENDENTE], state: 'aguardando_atendimento' })
})

test('chamados down closes with failure', async () => {
  const { deps } = setup({ sectors: async () => { throw new ChamadosError('down') } })
  expect(await stepFlow({ step: 'menu' }, txt('1'), deps)).toMatchObject({ replies: [m.FALHA_CHAMADOS], close: 'falha' })
})

test('no active sectors: clear message and close with falha', async () => {
  const { deps } = setup({ sectors: async () => [] })
  expect(await stepFlow({ step: 'menu' }, txt('1'), deps)).toMatchObject({ replies: [m.SEM_SETORES], close: 'falha' })
})

test('description is trimmed; blank keeps waiting', async () => {
  const { deps } = setup()
  const base: FlowData = { step: 'descricao', sectorId: 3 }
  const ok = await stepFlow(base, txt('  impressora  '), deps)
  expect(ok.data.description).toBe('impressora')
  const blank = await stepFlow(base, txt('   '), deps)
  expect(blank.data.step).toBe('descricao')
  expect(blank.replies).toEqual([])
})
