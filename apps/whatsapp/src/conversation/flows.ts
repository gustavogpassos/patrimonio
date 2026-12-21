import type { MessageKind } from '../evolution/parse'
import { ChamadosError, type Chamados } from '../chamados'
import type { CloseReason } from './rules'
import * as m from '../messages'

export type FlowData = {
  step: 'menu' | 'setor' | 'descricao' | 'fotos' | 'escolha_chamado'
  sectors?: { id: number; name: string }[]
  sectorId?: number
  description?: string
  photoIds?: string[]
  ticketIds?: number[]
}
export type FlowInput = { kind: MessageKind; text: string | null; messageId: string; phone: string; contactName: string }
export type FlowResult = {
  replies: string[]
  data: FlowData
  state?: 'aguardando_atendimento'
  close?: CloseReason
  reopenMenu?: boolean
  ticketId?: number
}
export type FlowDeps = { chamados: Chamados; downloadPhoto(messageId: string): Promise<{ contentType: string; data: Uint8Array }> }

const MAX_PHOTOS = 5
const falha = (data: FlowData): FlowResult => ({ replies: [m.FALHA_CHAMADOS], data, close: 'falha' })
const invalid = (data: FlowData): FlowResult => ({ replies: [m.OPCAO_INVALIDA], data, close: 'opcao_invalida', reopenMenu: true })

export function startMenu(contactName: string): FlowResult {
  return { replies: [m.menuText(contactName)], data: { step: 'menu' } }
}

// 1-based option from text, or null when out of range
function pick(text: string | null, size: number): number | null {
  const t = text?.trim() ?? ''
  if (!/^\d+$/.test(t)) return null
  const n = Number(t)
  return n >= 1 && n <= size ? n - 1 : null
}

async function showTicket(id: number, data: FlowData, phone: string, chamados: Chamados): Promise<FlowResult> {
  const t = await chamados.ticket(id, phone)
  return { replies: [m.detalheText(t)], data, close: 'consulta' }
}

async function register(data: FlowData, input: FlowInput, deps: FlowDeps): Promise<FlowResult> {
  const { id } = await deps.chamados.createTicket({
    phone: input.phone,
    contactName: input.contactName,
    sectorId: data.sectorId!,
    description: data.description!,
  })
  let failed = 0
  for (const messageId of data.photoIds ?? []) {
    try {
      const photo = await deps.downloadPhoto(messageId)
      await deps.chamados.attach(id, input.phone, { ...photo, filename: null })
    } catch {
      failed++
    }
  }
  const reply = failed ? `${m.registrado(id)} ${m.NAO_ANEXEI(failed)}` : m.registrado(id)
  return { replies: [reply], data, close: 'protocolo', ticketId: id }
}

// stores a photo; past the limit it is dropped and the user is told
function addPhoto(data: FlowData, messageId: string): { data: FlowData; replies: string[] } {
  const ids = data.photoIds ?? []
  if (ids.length >= MAX_PHOTOS) return { data, replies: [m.LIMITE_FOTOS] }
  return { data: { ...data, photoIds: [...ids, messageId] }, replies: [] }
}

export async function stepFlow(data: FlowData, input: FlowInput, deps: FlowDeps): Promise<FlowResult> {
  if (input.kind === 'audio') return { replies: [m.NAO_OUCO_AUDIO], data }
  if (input.kind === 'outro') return { replies: [m.SO_TEXTO_E_FOTO], data }
  try {
    switch (data.step) {
      case 'menu': {
        const t = input.kind === 'texto' ? input.text?.trim() : null
        if (t === '1') {
          const sectors = await deps.chamados.sectors()
          if (sectors.length === 0) return { replies: [m.SEM_SETORES], data, close: 'falha' }
          return { replies: [m.sectorsText(sectors)], data: { step: 'setor', sectors } }
        }
        if (t === '2') {
          const tickets = await deps.chamados.listTickets(input.phone)
          if (tickets.length === 0) return { replies: [m.SEM_CHAMADOS], data, close: 'consulta' }
          if (tickets.length === 1) return await showTicket(tickets[0]!.id, data, input.phone, deps.chamados)
          return { replies: [m.listaText(tickets)], data: { step: 'escolha_chamado', ticketIds: tickets.map((x) => x.id) } }
        }
        if (t === '3') return { replies: [m.AGUARDE_ATENDENTE], data, state: 'aguardando_atendimento' }
        return invalid(data)
      }
      case 'setor': {
        const i = input.kind === 'texto' ? pick(input.text, data.sectors?.length ?? 0) : null
        if (i === null) return invalid(data)
        return { replies: [m.PEDIR_DESCRICAO], data: { ...data, step: 'descricao', sectorId: data.sectors![i]!.id } }
      }
      case 'descricao': {
        const stored = input.kind === 'foto' ? addPhoto(data, input.messageId) : { data, replies: [] }
        const description = input.text?.trim()
        if (!description) return { replies: stored.replies, data: stored.data }
        return { replies: [...stored.replies, m.PEDIR_FOTOS], data: { ...stored.data, step: 'fotos', description } }
      }
      case 'fotos': {
        if (input.kind === 'foto') {
          const stored = addPhoto(data, input.messageId)
          return { replies: stored.replies, data: stored.data }
        }
        if (input.text?.trim() === '1') return await register(data, input, deps)
        return invalid(data)
      }
      case 'escolha_chamado': {
        const i = input.kind === 'texto' ? pick(input.text, data.ticketIds?.length ?? 0) : null
        if (i === null) return invalid(data)
        return await showTicket(data.ticketIds![i]!, data, input.phone, deps.chamados)
      }
    }
  } catch (e) {
    if (e instanceof ChamadosError) return falha(data)
    throw e
  }
}
