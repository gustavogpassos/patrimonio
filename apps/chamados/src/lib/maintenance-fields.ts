export const MAINTENANCE_TYPES = ['preventive', 'corrective'] as const

export type MaintenanceType = (typeof MAINTENANCE_TYPES)[number]

export type MaintenanceFields = {
  assetTag: string | null
  maintenanceType: MaintenanceType | null
  openedOn: string | null
  problem: string | null
  costCents: number | null
  serviceProvider: string | null
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

const EMPTY_MAINTENANCE: MaintenanceFields = {
  assetTag: null,
  maintenanceType: null,
  openedOn: null,
  problem: null,
  costCents: null,
  serviceProvider: null,
}

export function todayLocal(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Accepts "1.234,56", "1234,56", or "1234.56" and returns cents. */
export function parseBRLToCents(raw: string): number | null {
  const t = raw.trim()
  if (!t) return null
  let normalized = t.replace(/\s/g, '')
  if (normalized.includes(',')) {
    normalized = normalized.replace(/\./g, '').replace(',', '.')
  }
  const n = Number(normalized)
  if (!Number.isFinite(n) || n < 0) {
    throw new Error('Custo inválido.')
  }
  return Math.round(n * 100)
}

export function maintenanceFromRequest(body: {
  assetTag?: unknown
  maintenanceType?: unknown
  openedOn?: unknown
  problem?: unknown
  cost?: unknown
  serviceProvider?: unknown
}): { ok: true; value: MaintenanceFields } | { ok: false; message: string } {
  const assetTag = typeof body.assetTag === 'string' ? body.assetTag.trim() : ''
  if (!assetTag) return { ok: true, value: EMPTY_MAINTENANCE }

  if (assetTag.length < 2 || assetTag.length > 40) {
    return { ok: false, message: 'Número de patrimônio inválido.' }
  }

  const maintenanceType = body.maintenanceType
  if (
    typeof maintenanceType !== 'string' ||
    !MAINTENANCE_TYPES.includes(maintenanceType as MaintenanceType)
  ) {
    return { ok: false, message: 'Informe o tipo da manutenção.' }
  }

  const openedOn = typeof body.openedOn === 'string' ? body.openedOn.trim() : ''
  if (!DATE_RE.test(openedOn)) {
    return { ok: false, message: 'Data de abertura inválida.' }
  }
  if (openedOn > todayLocal()) {
    return { ok: false, message: 'Data de abertura não pode ser futura.' }
  }

  const problem = typeof body.problem === 'string' ? body.problem.trim() : ''
  if (problem.length < 3 || problem.length > 2000) {
    return { ok: false, message: 'Informe o problema da manutenção.' }
  }

  let costCents: number | null = null
  if (typeof body.cost === 'string') {
    try {
      costCents = parseBRLToCents(body.cost)
    } catch {
      return { ok: false, message: 'Custo inválido.' }
    }
  } else if (body.cost != null && body.cost !== '') {
    return { ok: false, message: 'Custo inválido.' }
  }

  let serviceProvider: string | null = null
  if (typeof body.serviceProvider === 'string') {
    const trimmed = body.serviceProvider.trim()
    if (trimmed.length > 120) {
      return { ok: false, message: 'Assistência deve ter no máximo 120 caracteres.' }
    }
    serviceProvider = trimmed.length === 0 ? null : trimmed
  } else if (body.serviceProvider != null && body.serviceProvider !== '') {
    return { ok: false, message: 'Assistência inválida.' }
  }

  return {
    ok: true,
    value: {
      assetTag,
      maintenanceType: maintenanceType as MaintenanceType,
      openedOn,
      problem,
      costCents,
      serviceProvider,
    },
  }
}
