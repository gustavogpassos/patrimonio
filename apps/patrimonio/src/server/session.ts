import { createDecipheriv } from 'node:crypto'

const EQUIPMENT_LOOKUP_AUD = 'patrimonio-equipment'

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

function decrypt(token: string): Record<string, unknown> | null {
  try {
    const buf = Buffer.from(token, 'base64url')
    if (buf.length < 12 + 16) return null
    const decipher = createDecipheriv('aes-256-gcm', getSessionKey(), buf.subarray(0, 12))
    decipher.setAuthTag(buf.subarray(buf.length - 16))
    const plain = Buffer.concat([
      decipher.update(buf.subarray(12, buf.length - 16)),
      decipher.final(),
    ]).toString('utf8')
    const payload: unknown = JSON.parse(plain)
    return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null
  } catch {
    return null
  }
}

// Read-only credential minted by chamados for GET /api/equipment (sealEquipmentLookup there).
export function openEquipmentLookup(token: string, now: number): { sub: string } | null {
  const payload = decrypt(token)
  if (!payload || payload.aud !== EQUIPMENT_LOOKUP_AUD) return null
  if (typeof payload.exp !== 'number' || now >= payload.exp) return null
  if (typeof payload.sub !== 'string') return null
  return { sub: payload.sub }
}

export function hasGroup(groups: string[], name: string): boolean {
  if (!groups.includes(name)) return false
  if (name.startsWith('patrimonio-') && !groups.includes('patrimonio')) {
    return false
  }
  return true
}
