import { createCipheriv, randomBytes } from 'node:crypto'

const EQUIPMENT_LOOKUP_AUD = 'patrimonio-equipment'
const EQUIPMENT_LOOKUP_TTL = 60

function getSessionKey(): Buffer {
  const raw = process.env.SESSION_SECRET
  if (!raw) {
    throw new Error('SESSION_SECRET ausente')
  }
  const key = Buffer.from(raw, 'base64')
  if (key.length !== 32) {
    throw new Error('SESSION_SECRET inválido')
  }
  return key
}

// Read-only credential for patrimonio's GET /api/equipment (openEquipmentLookup there).
export function sealEquipmentLookup(sub: string, now: number): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', getSessionKey(), iv)
  const encrypted = Buffer.concat([
    cipher.update(
      JSON.stringify({ aud: EQUIPMENT_LOOKUP_AUD, sub, exp: now + EQUIPMENT_LOOKUP_TTL }),
      'utf8',
    ),
    cipher.final(),
  ])
  return Buffer.concat([iv, encrypted, cipher.getAuthTag()]).toString('base64url')
}

export function hasGroup(groups: string[], name: string): boolean {
  if (!groups.includes(name)) return false
  if (name.startsWith('chamados-') && !groups.includes('chamados')) {
    return false
  }
  return true
}
