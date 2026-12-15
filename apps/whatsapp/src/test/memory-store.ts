import type { Store, Conversation } from '../store'

type Msg = { conversationId: number | null; direction: string; messageId: string; kind: string; body: string | null; sentAt: Date }

/** In-memory Store for tests; exposes its rows for assertions. */
export function memoryStore(): Store & { conversations: Conversation[]; messages: Msg[] } {
  const conversations: Conversation[] = []
  const messages: Msg[] = []
  const find = (id: number) => conversations.find((c) => c.id === id)!
  return {
    conversations,
    messages,
    async latest(phone) {
      return conversations.filter((c) => c.phone === phone).at(-1) ?? null
    },
    async open(phone, contactName, at, data) {
      const c: Conversation = {
        id: conversations.length + 1,
        phone,
        contactName,
        state: 'em_fluxo',
        data,
        ticketId: null,
        closeReason: null,
        lastMessageAt: at,
      }
      conversations.push(c)
      return c
    },
    async update(id, patch) {
      Object.assign(find(id), Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)))
    },
    async close(id, reason, at) {
      Object.assign(find(id), { state: 'encerrada', closeReason: reason, lastMessageAt: at })
    },
    async record(m) {
      if (messages.some((x) => x.messageId === m.messageId)) return false
      messages.push(m)
      return true
    },
    async isBotMessage(messageId) {
      return messages.some((x) => x.messageId === messageId && x.direction === 'bot')
    },
    async link(messageId, conversationId) {
      messages.find((x) => x.messageId === messageId)!.conversationId = conversationId
    },
    async unrecord(messageId) {
      const i = messages.findIndex((x) => x.messageId === messageId)
      if (i >= 0) messages.splice(i, 1)
    },
  }
}
