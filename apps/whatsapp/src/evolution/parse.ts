export type MessageKind = 'texto' | 'foto' | 'audio' | 'outro'

export type InboundEvent = {
  /** Digits; raw JID when no phone can be resolved (spec 5.7). */
  phone: string
  contactName: string
  fromMe: boolean
  messageId: string
  kind: MessageKind
  text: string | null
  sentAt: Date
}

type Message = {
  conversation?: string
  extendedTextMessage?: { text?: string }
  imageMessage?: { caption?: string }
  audioMessage?: unknown
  videoMessage?: unknown
  documentMessage?: unknown
  stickerMessage?: unknown
  reactionMessage?: unknown
  protocolMessage?: unknown
  ephemeralMessage?: { message?: Message }
  viewOnceMessage?: { message?: Message }
  viewOnceMessageV2?: { message?: Message }
  viewOnceMessageV2Extension?: { message?: Message }
  documentWithCaptionMessage?: { message?: Message }
}

type Data = {
  key?: { remoteJid?: string; remoteJidAlt?: string; fromMe?: boolean; id?: string }
  pushName?: string
  message?: Message
  messageTimestamp?: number | string
}

const WA_SUFFIX = '@s.whatsapp.net'

function phoneOf(jid: string, alt: string | undefined): string {
  const resolved = jid.endsWith('@lid') ? alt : jid
  return resolved?.endsWith(WA_SUFFIX) ? resolved.split('@')[0].replace(/\D/g, '') : jid
}

// ephemeral / view-once / document-with-caption messages wrap the real one
function unwrap(m: Message): Message {
  for (;;) {
    const inner =
      m.ephemeralMessage?.message ??
      m.viewOnceMessage?.message ??
      m.viewOnceMessageV2?.message ??
      m.viewOnceMessageV2Extension?.message ??
      m.documentWithCaptionMessage?.message
    if (!inner) return m
    m = inner
  }
}

function kindOf(m: Message): MessageKind {
  if (m.imageMessage) return 'foto'
  if (m.audioMessage) return 'audio'
  if (m.conversation || m.extendedTextMessage?.text) return 'texto'
  return 'outro'
}

/** Parses an Evolution `messages.upsert` body; null for anything the manager ignores. */
export function parseWebhook(body: unknown): InboundEvent | null {
  if (!body || typeof body !== 'object') return null
  const b = body as { event?: string; data?: Data } & Data
  if (b.event && b.event !== 'messages.upsert') return null
  // Some Evolution versions send the message data at the top level.
  const data: Data = b.data ?? b
  const jid = data.key?.remoteJid
  if (typeof jid !== 'string' || /@(g\.us|broadcast|newsletter)$/.test(jid)) return null

  const message = unwrap(data.message ?? {})
  if (message.reactionMessage || message.protocolMessage) return null
  const seconds = Number(data.messageTimestamp)
  return {
    phone: phoneOf(jid, data.key?.remoteJidAlt),
    contactName: data.pushName ?? '',
    fromMe: data.key?.fromMe === true,
    messageId: data.key?.id ?? '',
    kind: kindOf(message),
    text: message.conversation ?? message.extendedTextMessage?.text ?? message.imageMessage?.caption ?? null,
    sentAt: new Date(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now()),
  }
}
