import { describe, expect, test } from 'bun:test'
import { createDecipheriv } from 'node:crypto'
import { sealEquipmentLookup } from './session'

process.env.SESSION_SECRET = Buffer.from(new Uint8Array(32).fill(7)).toString('base64')

function unseal(token: string): Record<string, unknown> {
  const buf = Buffer.from(token, 'base64url')
  const d = createDecipheriv('aes-256-gcm', Buffer.from(process.env.SESSION_SECRET!, 'base64'), buf.subarray(0, 12))
  d.setAuthTag(buf.subarray(buf.length - 16))
  return JSON.parse(Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]).toString('utf8'))
}

describe('equipment lookup token', () => {
  test('own audience, sub only, 60 seconds', () => {
    const now = 1_700_000_000
    expect(unseal(sealEquipmentLookup('s', now))).toEqual({
      aud: 'patrimonio-equipment',
      sub: 's',
      exp: now + 60,
    })
  })
})
