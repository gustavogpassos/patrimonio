import { beforeAll, describe, expect, test } from 'bun:test'
import { createCipheriv, randomBytes } from 'node:crypto'
import { hasGroup, openEquipmentLookup } from '@/server/session'

const TEST_SECRET = Buffer.from(new Uint8Array(32).fill(7)).toString('base64')

// Seals an arbitrary payload the way chamados does with SESSION_SECRET.
function sealRaw(payload: Record<string, unknown>): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(process.env.SESSION_SECRET!, 'base64'), iv)
  const enc = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()])
  return Buffer.concat([iv, enc, cipher.getAuthTag()]).toString('base64url')
}

beforeAll(() => {
  process.env.SESSION_SECRET = TEST_SECRET
})

describe('openEquipmentLookup', () => {
  const now = 1_700_000_000

  test('accepts only its own audience, until exp', () => {
    const lookup = sealRaw({ aud: 'patrimonio-equipment', sub: 's', exp: now + 60 })
    expect(openEquipmentLookup(lookup, now)).toEqual({ sub: 's' })
    expect(openEquipmentLookup(lookup, now + 60)).toBeNull()
    expect(openEquipmentLookup(sealRaw({ aud: 'patrimonio', sub: 's', exp: now + 60 }), now)).toBeNull()
    expect(openEquipmentLookup('garbage', now)).toBeNull()
  })

  test('tampered token returns null', () => {
    const token = sealRaw({ aud: 'patrimonio-equipment', sub: 's', exp: now + 60 })
    const broken = token.slice(0, 20) + (token[20] === 'a' ? 'b' : 'a') + token.slice(21)
    expect(openEquipmentLookup(broken, now)).toBeNull()
  })
})

describe('hasGroup', () => {
  test('patrimonio-baixa without patrimonio parent', () => {
    expect(hasGroup(['patrimonio-baixa'], 'patrimonio-baixa')).toBe(false)
  })

  test('patrimonio-baixa with patrimonio parent', () => {
    expect(hasGroup(['patrimonio', 'patrimonio-baixa'], 'patrimonio-baixa')).toBe(true)
  })

  test('patrimonio alone', () => {
    expect(hasGroup(['patrimonio'], 'patrimonio')).toBe(true)
  })

  test('empty list', () => {
    expect(hasGroup([], 'patrimonio')).toBe(false)
  })
})
