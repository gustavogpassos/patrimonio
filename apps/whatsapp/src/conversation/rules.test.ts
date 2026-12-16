import { expect, test } from 'bun:test'
import { decide, isClosingPhrase } from '@/conversation/rules'

const t = (iso: string) => new Date(iso)

test('no conversation or closed: open without closing', () => {
  expect(decide(null, t('2026-12-15T13:00:00Z'))).toEqual({ action: 'abrir', fechar: null })
  expect(decide({ state: 'encerrada', lastMessageAt: t('2026-12-15T12:59:00Z') }, t('2026-12-15T13:00:00Z'))).toEqual({ action: 'abrir', fechar: null })
})

test('previous local day closes any state', () => {
  // 2026-12-15T02:59Z is 23:59 on 12/14 in Brasilia; 03:01Z is 00:01 on 12/15
  for (const state of ['em_fluxo', 'aguardando_atendimento', 'em_atendimento'] as const)
    expect(decide({ state, lastMessageAt: t('2026-12-15T02:59:00Z') }, t('2026-12-15T03:01:00Z'))).toEqual({ action: 'abrir', fechar: 'virada_dia' })
})

test('same local day across UTC midnight does not close', () => {
  // 20:00 and 23:30 Brasilia
  expect(decide({ state: 'em_atendimento', lastMessageAt: t('2026-12-14T23:00:00Z') }, t('2026-12-15T02:30:00Z'))).toEqual({ action: 'silencio' })
})

test('flow: exactly 15 min continues, 15 min + 1 s closes by inactivity', () => {
  const last = t('2026-12-15T13:00:00Z')
  expect(decide({ state: 'em_fluxo', lastMessageAt: last }, t('2026-12-15T13:15:00Z'))).toEqual({ action: 'continuar' })
  expect(decide({ state: 'em_fluxo', lastMessageAt: last }, t('2026-12-15T13:15:01Z'))).toEqual({ action: 'abrir', fechar: 'inatividade' })
})

test('with a person, 3 hours later on the same day: silence', () => {
  const last = t('2026-12-15T13:00:00Z')
  for (const state of ['aguardando_atendimento', 'em_atendimento'] as const)
    expect(decide({ state, lastMessageAt: last }, t('2026-12-15T16:00:00Z'))).toEqual({ action: 'silencio' })
})

test('closing phrase', () => {
  expect(isClosingPhrase('Atendimento encerrado. Obrigado!')).toBe(true)
  expect(isClosingPhrase('  atendimento ENCERRADO')).toBe(true)
  expect(isClosingPhrase('Atendimento encerrádo')).toBe(true)
  expect(isClosingPhrase('O atendimento encerrado')).toBe(false)
  expect(isClosingPhrase(null)).toBe(false)
})
