import { BASE_PATH } from '@/base-path'

export type TicketState =
  | 'aberto'
  | 'em_andamento'
  | 'resolvido'
  | 'cancelado'

export type TicketPriority = 'baixa' | 'media' | 'alta'

export type Comment = {
  id: number
  ticket_id: number
  author: string
  authorName: string | null
  body: string
  created_at: string
  visibleToAuthor: boolean
}

export type MaintenanceType = 'preventive' | 'corrective'

export type AttachmentMeta = {
  id: number
  filename: string | null
  content_type: string
  size: number
}

export type Ticket = {
  id: number
  title: string
  description: string
  state: TicketState
  priority: TicketPriority
  assignee: string | null
  author: string
  authorName: string | null
  created_at: string
  asset_tag: string | null
  maintenance_type: MaintenanceType | null
  opened_on: string | null
  problem: string | null
  cost_cents: number | null
  service_provider: string | null
  sector: string | null
  sector_id: number | null
  comments: Comment[]
  attachments: AttachmentMeta[]
}

export type Sector = {
  id: number
  name: string
  description: string | null
  active: boolean
}

export type EquipmentHit = {
  id: number
  assetTag: string
  name: string
  status: string
}

export type SectorsResponse = {
  sectors: Sector[]
  canManage: boolean
}

export type TicketsResponse = {
  tickets: Ticket[]
  canAttend: boolean
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${BASE_PATH}${path}`
  const res = await fetch(url, init)
  if (!res.ok) {
    if (res.status === 401 && typeof window !== 'undefined') {
      const { pathname, search } = window.location
      window.location.assign(`/auth/entrar?next=${encodeURIComponent(pathname + search)}`)
      throw new Error('Não autorizado.')
    }
    const message = await res.text()
    throw new Error(message || 'Não foi possível concluir a operação.')
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

function jsonBody(data: unknown): RequestInit {
  return {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  }
}

export const api = {
  listSectors: (includeInactive = false) =>
    request<SectorsResponse>(
      `/api/sectors${includeInactive ? '?includeInactive=true' : ''}`,
    ),
  saveSector: (data: {
    id?: number
    name: string
    description: string
    active: boolean
  }) =>
    data.id
      ? request<Sector>(`/api/sectors/${data.id}`, {
          method: 'PATCH',
          ...jsonBody(data),
        })
      : request<Sector>('/api/sectors', { method: 'POST', ...jsonBody(data) }),
  deleteSector: (id: number) =>
    request<{ ok: boolean }>(`/api/sectors/${id}`, { method: 'DELETE' }),
  searchEquipment: (q: string) =>
    request<{ items: EquipmentHit[] }>(`/api/equipment?q=${encodeURIComponent(q)}`),
  whatsappConnection: () => request<{ state: string; qr: string | null }>('/api/whatsapp/conexao'),
  whatsappDisconnect: () => request<void>('/api/whatsapp/conexao/desconectar', { method: 'POST' }),
  listTickets: () => request<TicketsResponse>('/api/tickets'),
  createTicket: (data: {
    title: string
    description: string
    priority: TicketPriority
    sectorId: number
    alreadyFinished?: boolean
    assetTag?: string
    maintenanceType?: MaintenanceType
    openedOn?: string
    problem?: string
    cost?: string
    serviceProvider?: string
  }) =>
    request<Ticket>('/api/tickets', { method: 'POST', ...jsonBody(data) }),
  updateTicket: (id: number, data: { state?: TicketState; assignee?: string | null }) =>
    request<Ticket>(`/api/tickets/${id}`, {
      method: 'PATCH',
      ...jsonBody(data),
    }),
  addComment: (id: number, body: string, visibleToAuthor?: boolean) =>
    request<Comment>(`/api/tickets/${id}/comments`, {
      method: 'POST',
      ...jsonBody({ body, visibleToAuthor }),
    }),
}