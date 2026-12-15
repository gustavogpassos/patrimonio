export class ChamadosError extends Error {}
export type Chamados = {
  sectors(): Promise<{ id: number; name: string }[]>
  createTicket(input: { phone: string; contactName: string; sectorId: number; description: string }): Promise<{ id: number }>
  attach(ticketId: number, phone: string, file: { contentType: string; data: Uint8Array; filename: string | null }): Promise<void>
  listTickets(phone: string): Promise<{ id: number; title: string; state: string; created_at: string }[]>
  ticket(id: number, phone: string): Promise<{ id: number; title: string; state: string; sector: string | null; created_at: string; comments: { body: string; created_at: string }[] }>
}

export function chamadosClient(baseUrl: string, token: string): Chamados {
  const root = `${baseUrl.replace(/\/$/, '')}/chamados/api/interno/whatsapp`
  async function call<T>(path: string, init: RequestInit & { headers?: Record<string, string> } = {}): Promise<T> {
    try {
      const res = await fetch(root + path, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000),
      })
      if (!res.ok) throw new ChamadosError(`chamados ${res.status} ${path}`)
      return (await res.json()) as T
    } catch (e) {
      throw e instanceof ChamadosError ? e : new ChamadosError(`chamados request failed: ${String(e)}`)
    }
  }
  const q = (phone: string) => `phone=${encodeURIComponent(phone)}`
  return {
    sectors: async () => (await call<{ sectors: { id: number; name: string }[] }>('/setores')).sectors,
    createTicket: (input) =>
      call('/chamados', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
    attach: async (ticketId, phone, file) => {
      const headers: Record<string, string> = { 'Content-Type': file.contentType }
      if (file.filename) headers['X-Filename'] = file.filename
      await call(`/chamados/${ticketId}/anexos?${q(phone)}`, { method: 'POST', headers, body: file.data })
    },
    listTickets: async (phone) => (await call<{ tickets: never[] }>(`/chamados?${q(phone)}`)).tickets,
    ticket: (id, phone) => call(`/chamados/${id}?${q(phone)}`),
  }
}
