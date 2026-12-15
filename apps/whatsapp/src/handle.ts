import type { Chamados } from './chamados'
import { isClosingPhrase, decide } from './conversation/rules'
import { startMenu, stepFlow, type FlowResult } from './conversation/flows'
import type { Evolution } from './evolution/client'
import type { InboundEvent } from './evolution/parse'
import { avisoText } from './messages'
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

  if (decision.action === 'abrir') {
    if (decision.fechar) await store.close(latest!.id, decision.fechar, at)
    await openMenu(deps, event)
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
  await apply(deps, event, latest!.id, result)
}

async function openMenu(deps: Deps, event: InboundEvent): Promise<void> {
  const menu = startMenu(event.contactName)
  const c = await deps.store.open(event.phone, event.contactName, event.sentAt, menu.data)
  await say(deps, event.phone, c.id, menu.replies)
}

async function apply(deps: Deps, event: InboundEvent, id: number, r: FlowResult): Promise<void> {
  const { store } = deps
  await say(deps, event.phone, id, r.replies)
  await store.update(id, { data: r.data, state: r.state, ticketId: r.ticketId, lastMessageAt: event.sentAt })
  if (r.close) await store.close(id, r.close, event.sentAt)
  if (r.reopenMenu) await openMenu(deps, event)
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
