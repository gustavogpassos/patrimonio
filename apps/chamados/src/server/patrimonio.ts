import { seal } from '@/server/session'

export type PatrimonioEquipment = {
  id: number
  assetTag: string
  name: string
  status: string
}

type Caller = { sub: string; email: string }

export class PatrimonioError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const UNAVAILABLE = 'Não foi possível consultar os equipamentos do patrimônio.'

function patrimonioOrigin(): string {
  const raw = process.env.PATRIMONIO_URL ?? 'http://127.0.0.1:8787'
  return raw.replace(/\/$/, '')
}

function sessionCookie(caller: Caller): string {
  const now = Math.floor(Date.now() / 1000)
  const token = seal(['patrimonio'], caller.sub, caller.email, now)
  return `patrimonio_session=${token}`
}

async function call(caller: Caller, path: string): Promise<Response> {
  try {
    return await fetch(`${patrimonioOrigin()}/patrimonio${path}`, {
      headers: { Cookie: sessionCookie(caller) },
    })
  } catch {
    throw new PatrimonioError(502, UNAVAILABLE)
  }
}

function asEquipment(value: unknown): PatrimonioEquipment {
  if (!value || typeof value !== 'object') {
    throw new PatrimonioError(502, 'Resposta inválida do patrimônio.')
  }
  const row = value as Record<string, unknown>
  if (
    typeof row.id !== 'number' ||
    !Number.isInteger(row.id) ||
    typeof row.assetTag !== 'string' ||
    typeof row.name !== 'string'
  ) {
    throw new PatrimonioError(502, 'Resposta inválida do patrimônio.')
  }
  return {
    id: row.id,
    assetTag: row.assetTag,
    name: row.name,
    status: typeof row.status === 'string' ? row.status : '',
  }
}

export async function searchPatrimonioEquipment(
  caller: Caller,
  query: string,
): Promise<PatrimonioEquipment[]> {
  const params = new URLSearchParams({
    q: query.trim(),
    page: '1',
    pageSize: '8',
  })
  const res = await call(caller, `/api/equipment?${params}`)
  if (!res.ok) throw new PatrimonioError(502, UNAVAILABLE)
  const body = (await res.json()) as { items?: unknown }
  if (!body || !Array.isArray(body.items)) {
    throw new PatrimonioError(502, 'Resposta inválida do patrimônio.')
  }
  return body.items.map(asEquipment)
}

export async function findPatrimonioEquipment(
  caller: Caller,
  assetTag: string,
): Promise<PatrimonioEquipment | null> {
  const needle = assetTag.trim().toLowerCase()
  const items = await searchPatrimonioEquipment(caller, assetTag.trim())
  return items.find((item) => item.assetTag.toLowerCase() === needle) ?? null
}
