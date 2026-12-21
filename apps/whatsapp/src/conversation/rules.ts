export type ConversationState = 'em_fluxo' | 'aguardando_atendimento' | 'em_atendimento' | 'encerrada'
export type CloseReason = 'protocolo' | 'consulta' | 'inatividade' | 'virada_dia' | 'atendente' | 'opcao_invalida' | 'falha'
export type Decision =
  | { action: 'abrir'; fechar: CloseReason | null }
  | { action: 'continuar' }
  | { action: 'silencio' }

const INACTIVITY_MS = 15 * 60 * 1000
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' })

export function sameLocalDay(a: Date, b: Date): boolean {
  return dayFmt.format(a) === dayFmt.format(b)
}

export function decide(latest: { state: ConversationState; lastMessageAt: Date } | null, at: Date): Decision {
  if (!latest || latest.state === 'encerrada') return { action: 'abrir', fechar: null }
  if (!sameLocalDay(latest.lastMessageAt, at)) return { action: 'abrir', fechar: 'virada_dia' }
  if (latest.state !== 'em_fluxo') return { action: 'silencio' }
  if (at.getTime() - latest.lastMessageAt.getTime() > INACTIVITY_MS) return { action: 'abrir', fechar: 'inatividade' }
  return { action: 'continuar' }
}

export function isClosingPhrase(text: string | null): boolean {
  if (!text) return false
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim().startsWith('atendimento encerrado')
}
