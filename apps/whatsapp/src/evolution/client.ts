export type Evolution = {
  ensureInstance(webhookUrl: string): Promise<void>
  connection(): Promise<{ state: 'conectado' | 'desconectado' | 'conectando'; qr: string | null }>
  logout(): Promise<void>
  sendText(phone: string, text: string): Promise<string> // returns the key.id of the sent message
  downloadMedia(messageId: string): Promise<{ contentType: string; data: Uint8Array }>
}

const STATES = { open: 'conectado', connecting: 'conectando' } as const

export function evolutionClient(opts: { url: string; apiKey: string; instance: string; webhookUrl: string }): Evolution {
  const root = opts.url.replace(/\/$/, '')
  const i = encodeURIComponent(opts.instance)

  async function call(method: string, path: string, body?: unknown): Promise<Response> {
    return fetch(root + path, {
      method,
      headers: { apikey: opts.apiKey, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    })
  }
  async function json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await call(method, path, body)
    if (!res.ok) throw new Error(`evolution ${res.status} ${method} ${path}`)
    return (await res.json()) as T
  }

  async function ensureInstance(webhookUrl: string): Promise<void> {
    const created = await call('POST', '/instance/create', { instanceName: opts.instance, integration: 'WHATSAPP-BAILEYS', qrcode: false })
    // 403/409: the instance already exists
    if (!created.ok && created.status !== 403 && created.status !== 409) throw new Error(`evolution ${created.status} create`)
    await json('POST', `/webhook/set/${i}`, {
      webhook: { enabled: true, url: webhookUrl, byEvents: false, base64: false, events: ['MESSAGES_UPSERT'] },
    })
  }

  return {
    ensureInstance,

    async connection() {
      const res = await call('GET', `/instance/connectionState/${i}`)
      if (res.status === 404) {
        // instance missing (e.g. Evolution lost its data): recreate it so the next poll gets a QR
        await ensureInstance(opts.webhookUrl)
        return { state: 'desconectado', qr: null }
      }
      if (!res.ok) throw new Error(`evolution ${res.status} connectionState`)
      const raw = ((await res.json()) as { instance?: { state?: string } }).instance?.state ?? ''
      const state = STATES[raw as keyof typeof STATES] ?? 'desconectado'
      if (state === 'conectado') return { state, qr: null }
      const { base64 } = await json<{ base64?: string }>('GET', `/instance/connect/${i}`)
      const qr = base64 ? (base64.startsWith('data:') ? base64 : `data:image/png;base64,${base64}`) : null
      return { state, qr }
    },

    async logout() {
      const res = await call('DELETE', `/instance/logout/${i}`)
      // already logged out is fine
      if (!res.ok && res.status !== 400 && res.status !== 404) throw new Error(`evolution ${res.status} logout`)
    },

    async sendText(phone, text) {
      const sent = await json<{ key?: { id?: string } }>('POST', `/message/sendText/${i}`, { number: phone, text })
      if (!sent.key?.id) throw new Error('evolution sendText without key.id')
      return sent.key.id
    },

    async downloadMedia(messageId) {
      const r = await json<{ base64?: string; mimetype?: string }>('POST', `/chat/getBase64FromMediaMessage/${i}`, {
        message: { key: { id: messageId } },
        convertToMp4: false,
      })
      if (!r.base64) throw new Error('evolution media without base64')
      const b64 = r.base64.replace(/^data:[^,]*,/, '')
      return { contentType: r.mimetype ?? 'application/octet-stream', data: new Uint8Array(Buffer.from(b64, 'base64')) }
    },
  }
}
