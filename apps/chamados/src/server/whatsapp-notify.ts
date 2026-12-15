import type { TicketState } from '@/lib/api'

export type WhatsappNotice = {
  phone: string
  ticketId: number
  title: string
  state: TicketState
  comment: string | null
}

// Fire and forget: callers never await; a failure only reaches the log.
export function notifyWhatsapp(notice: WhatsappNotice): void {
  const url = process.env.WHATSAPP_URL
  const token = process.env.WHATSAPP_INTERNAL_TOKEN
  if (!url || !token) return
  fetch(`${url}/whatsapp/api/interno/avisos`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(notice),
    signal: AbortSignal.timeout(5000),
  }).catch((err) => console.error('whatsapp notice failed:', err))
}
