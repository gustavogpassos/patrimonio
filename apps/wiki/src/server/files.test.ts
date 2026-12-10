import { expect, test } from 'bun:test'
import { detectImage, encodeRfc5987, sanitizeFileName } from './files'

const b = (...v: number[]) => new Uint8Array(v)
const webp = (tag = 'WEBP') => new Uint8Array([...'RIFF'].map((c) => c.charCodeAt(0)).concat([1, 2, 3, 4], [...tag].map((c) => c.charCodeAt(0))))

test('detectImage recognises the four types', () => {
  expect(detectImage(b(0x89, 0x50, 0x4e, 0x47, 0x0d))).toBe('image/png')
  expect(detectImage(b(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg')
  expect(detectImage(b(0x47, 0x49, 0x46, 0x38, 0x39))).toBe('image/gif')
  expect(detectImage(webp())).toBe('image/webp')
})

test('detectImage rejects svg, pdf, riff without WEBP and short input', () => {
  const enc = new TextEncoder()
  expect(detectImage(enc.encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull()
  expect(detectImage(enc.encode('%PDF-1.4'))).toBeNull()
  expect(detectImage(webp('WAVE'))).toBeNull()
  expect(detectImage(b(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45))).toBeNull()
  expect(detectImage(b(0x89, 0x50))).toBeNull()
  expect(detectImage(b())).toBeNull()
})

test('sanitizeFileName', () => {
  expect(sanitizeFileName('../../etc/passwd\r\n')).toBe('passwd')
  expect(sanitizeFileName('C:\\dir\\rel"a\u0000t\u007fório.pdf')).toBe('relatório.pdf')
  expect(sanitizeFileName('a..b.txt')).toBe('ab.txt')
  expect(sanitizeFileName('..')).toBe('arquivo')
  expect(sanitizeFileName('   ')).toBe('arquivo')
  expect(sanitizeFileName('dir/')).toBe('arquivo')
  expect(sanitizeFileName('x'.repeat(300))).toHaveLength(200)
})

test('encodeRfc5987 escapes reserved characters', () => {
  expect(encodeRfc5987("Relatório do João (1)*'.pdf")).toBe('Relat%C3%B3rio%20do%20Jo%C3%A3o%20%281%29%2A%27.pdf')
})
