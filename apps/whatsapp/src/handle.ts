import type { Chamados } from './chamados'
import { isClosingPhrase, decide } from './conversation/rules'
import { startMenu, stepFlow } from './conversation/flows'
import type { Evolution } from './evolution/client'
import type { InboundEvent } from './evolution/parse'
import { avisoText, FALHA_CHAMADOS } from './messages'
import type { Store } from './store'

export type Deps = { store: Store; evolution: Evolution; chamados: Chamados }

// ponytail: in-memory per-phone queue; correct for a single instance only (use an advisory lock if the manager is ever scaled out)
const queues = new Map<string, Promise<unknown>>()

function serial<T>(phone: string, task: () => Promise<T>): Promise<T> {
  const run = (queues.get(phone) ?? Promise.resolve()).catch(() => {}).then(task)
  const tail = run.catch(() => {})
  queues.set(phone, tail)
  void tail.then(() => queues.get(phone) === tail && queues.delete(phone))
  return run
}

// sends and records each text as a bot message, keeping the id Evolution returns
async function say(deps: Deps, phone: string, conversationId: number | null, texts: string[]): Promise<void> {
  for (const text of texts) {
    const messageId = await deps.evolution.sendText(phone, text)
    await deps.store.record({ conversationId, direction: 'bot', messageId, kind: 'texto', body: text, sentAt: new Date() })
  }
}

export function handleInbound(event: InboundEvent, deps: Deps): Promise<void> {
  if (!event.messageId) return Promise.resolve() // nothing to dedupe on
  return serial(event.phone, () => (event.fromMe ? fromAttendant(event, deps) : fromContact(event, deps)))
}

async function fromAttendant(event: InboundEvent, { store }: Deps): Promise<void> {
  if (await store.isBotMessage(event.messageId)) return
  const latest = await store.latest(event.phone)
  const human = latest?.state === 'aguardando_atendimento' || latest?.state === 'em_atendimento'
  const inserted = await store.record({
    conversationId: latest && latest.state !== 'encerrada' ? latest.id : null,
    direction: 'atendente',
    messageId: event.messageId,
    kind: event.kind,
    body: event.text,
    sentAt: event.sentAt,
  })
  if (!inserted || !latest || !human) return
  if (isClosingPhrase(event.text)) await store.close(latest.id, 'atendente', event.sentAt)
  else await store.update(latest.id, { state: 'em_atendimento', lastMessageAt: event.sentAt })
}

async function fromContact(event: InboundEvent, deps: Deps): Promise<void> {
  const { store } = deps
  const at = event.sentAt
  const latest = await store.latest(event.phone)
  const decision = decide(latest, at)
  // dedupe first; a new conversation does not exist yet, so its opening message is recorded unlinked
  const fresh = await store.record({
    conversationId: decision.action === 'abrir' ? null : latest!.id,
    direction: 'in',
    messageId: event.messageId,
    kind: event.kind,
    body: event.text,
    sentAt: at,
  })
  if (!fresh) return

  // Evolution never redelivers (the webhook is acked first), so a failure before state is persisted
  // must tell the person and end the conversation instead of dropping the message silently.
  let persisted = false
  let current: number | null = decision.action === 'abrir' ? null : latest!.id
  try {
    if (decision.action === 'abrir') {
      if (decision.fechar) await store.close(latest!.id, decision.fechar, at)
      const menu = startMenu(event.contactName)
      const c = await store.open(event.phone, event.contactName, at, menu.data)
      current = c.id
      await store.link(event.messageId, c.id)
      await say(deps, event.phone, c.id, menu.replies)
      return
    }
    if (decision.action === 'silencio') {
      await store.update(latest!.id, { lastMessageAt: at })
      return
    }
    const result = await stepFlow(
      latest!.data,
      { kind: event.kind, text: event.text, messageId: event.messageId, phone: event.phone, contactName: event.contactName },
      { chamados: deps.chamados, downloadPhoto: (id) => deps.evolution.downloadMedia(id) },
    )
    // state first: a ticket may already exist, and a retry must not create a second one
    await store.update(latest!.id, { data: result.data, state: result.state, ticketId: result.ticketId, lastMessageAt: at })
    if (result.close) await store.close(latest!.id, result.close, at)
    const menu = result.reopenMenu ? startMenu(event.contactName) : null
    const reopened = menu ? await store.open(event.phone, event.contactName, at, menu.data) : null
    persisted = true
    await say(deps, event.phone, latest!.id, result.replies)
    if (reopened) await say(deps, event.phone, reopened.id, menu!.replies)
  } catch (e) {
    if (!persisted) {
      try {
        await say(deps, event.phone, current, [FALHA_CHAMADOS])
      } catch (sendError) {
        console.error('[whatsapp] failure reply not sent', sendError)
      }
      if (current !== null) await store.close(current, 'falha', at).catch((closeError) => console.error('[whatsapp] close failed', closeError))
    }
    throw e
  }
}

export function handleNotice(
  notice: { phone: string; ticketId: number; title: string; state: string; comment: string | null },
  deps: Deps,
): Promise<void> {
  return serial(notice.phone, async () => {
    const latest = await deps.store.latest(notice.phone)
    const open = latest && latest.state !== 'encerrada' ? latest.id : null
    const text = avisoText({ id: notice.ticketId, title: notice.title, state: notice.state, comment: notice.comment })
    await say(deps, notice.phone, open, [text])
  })
}
