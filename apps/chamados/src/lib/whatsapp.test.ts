import { expect, test } from 'bun:test'
import { titleFromDescription, whatsappPhone } from './whatsapp'

test('short description is the title', () =>
  expect(titleFromDescription('Impressora não liga')).toBe('Impressora não liga'))
test('collapses whitespace and newlines', () =>
  expect(titleFromDescription('  Sem\n\nrede   no  ramal ')).toBe('Sem rede no ramal'))
test('cuts at a word, max 60 chars, with ellipsis', () => {
  const t = titleFromDescription('O computador da recepção do pronto atendimento reinicia sozinho várias vezes por dia')
  expect(t).toBe('O computador da recepção do pronto atendimento reinicia…')
  expect(t.length).toBeLessThanOrEqual(60)
})
test('no spaces: hard cut', () =>
  expect(titleFromDescription('x'.repeat(80))).toBe('x'.repeat(59) + '…'))
test('whatsappPhone', () => {
  expect(whatsappPhone('whatsapp:5511999998888')).toBe('5511999998888')
  expect(whatsappPhone('ana')).toBeNull()
})
