import { BASE_PATH } from '@/base-path'
import { SetoresPage } from '@/SetoresPage'
import {
  api,
  type MaintenanceType,
  type EquipmentHit,
  type Sector,
  type Ticket,
  type TicketPriority,
  type TicketState,
} from '@/lib/api'
import { parseBRLToCents, todayLocal } from '@/lib/maintenance-fields'
import { WhatsappPage } from '@/WhatsappPage'
import { sectorLabel } from '@/lib/sectors'
import { whatsappPhone } from '@/lib/whatsapp'
import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { PathIcon, Shell } from '@/shell/Shell'
import { BrowserRouter, Outlet, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom'

const STATE_LABELS: Record<TicketState, string> = {
  aberto: 'Aberto',
  em_andamento: 'Em andamento',
  resolvido: 'Resolvido',
  cancelado: 'Cancelado',
}

const STATE_COLUMNS: { key: TicketState; label: string }[] = [
  { key: 'aberto', label: 'Aberto' },
  { key: 'em_andamento', label: 'Em andamento' },
  { key: 'resolvido', label: 'Resolvido' },
  { key: 'cancelado', label: 'Cancelado' },
]

const PRIORITY_OPTIONS: { value: TicketPriority; label: string }[] = [
  { value: 'baixa', label: 'Baixa' },
  { value: 'media', label: 'Média' },
  { value: 'alta', label: 'Alta' },
]

const MAINTENANCE_TYPE_OPTIONS: { value: MaintenanceType; label: string }[] = [
  { value: 'corrective', label: 'Corretiva' },
  { value: 'preventive', label: 'Preventiva' },
]

const STATE_BADGE: Record<TicketState, string> = {
  aberto: 'bg-amber-500 text-amber-950',
  em_andamento: 'bg-sky-600 text-white',
  resolvido: 'bg-emerald-600 text-white',
  cancelado: 'bg-zinc-500 text-white',
}

const PRIORITY_BADGE: Record<TicketPriority, string> = {
  baixa: 'bg-zinc-200 text-zinc-800',
  media: 'bg-amber-500 text-amber-950',
  alta: 'bg-rose-600 text-white',
}

const controlClass =
  'mt-1.5 h-9 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-900 outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/15'

const textAreaClass =
  'mt-1.5 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/15'

function formatDate(iso: string | null): string {
  if (!iso) return '—'
  const [y, m, d] = iso.split('-')
  if (!y || !m || !d) return iso
  return `${d}/${m}/${y}`
}

function formatWhen(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date)
}

function formatCost(cents: number | null): string {
  if (cents == null) return '—'
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(cents / 100)
}

function Badge({ className, children }: { className: string; children: string }) {
  return (
    <span
      className={`inline-flex h-5 items-center rounded-full px-2 text-xs font-medium whitespace-nowrap ${className}`}
    >
      {children}
    </span>
  )
}

function Field({
  label,
  children,
  className = '',
}: {
  label: string
  children: ReactNode
  className?: string
}) {
  return (
    <label className={`block text-sm font-medium text-zinc-800 ${className}`}>
      {label}
      {children}
    </label>
  )
}

function authorLabel(ticket: { author: string; authorName: string | null }): string {
  const name = ticket.authorName ?? ticket.author
  const phone = whatsappPhone(ticket.author)
  return phone ? `${name} · ${phone}` : name
}

function FinishedSwitch({
  checked,
  onChange,
}: {
  checked: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <div
      className={`flex items-start gap-3 rounded-lg p-4 ${checked ? 'bg-emerald-50' : 'bg-zinc-50'}`}
    >
      <button
        id="already-finished"
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby="already-finished-hint"
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 motion-reduce:transition-none ${checked ? 'bg-emerald-600' : 'bg-zinc-300'}`}
      >
        <span
          className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-white transition-transform motion-reduce:transition-none ${checked ? 'translate-x-5' : ''}`}
        />
      </button>
      <div>
        <label htmlFor="already-finished" className="text-sm font-medium text-zinc-900">
          Já finalizado
        </label>
        <p id="already-finished-hint" className="mt-1 text-sm text-zinc-600">
          Marque quando o atendimento já aconteceu. O chamado entra resolvido.
        </p>
      </div>
    </div>
  )
}

function TicketDetail({
  ticket,
  canAttend,
  onChanged,
  onError,
  onClose,
  onStateChange,
}: {
  ticket: Ticket
  canAttend: boolean
  onChanged: () => Promise<void>
  onError: (message: string) => void
  onClose: () => void
  onStateChange?: (id: number, state: TicketState) => Promise<void>
}) {
  const [assignee, setAssignee] = useState(ticket.assignee ?? '')
  const [comment, setComment] = useState('')
  const [sendToAuthor, setSendToAuthor] = useState(false)
  const [pending, setPending] = useState<'assignee' | 'comment' | 'state' | null>(null)

  async function defineAssignee() {
    setPending('assignee')
    try {
      const value = assignee.trim()
      await api.updateTicket(ticket.id, { assignee: value === '' ? null : value })
      await onChanged()
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao definir responsável.')
    } finally {
      setPending(null)
    }
  }

  async function sendComment() {
    setPending('comment')
    try {
      await api.addComment(ticket.id, comment, sendToAuthor)
      setComment('')
      setSendToAuthor(false)
      await onChanged()
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao comentar.')
    } finally {
      setPending(null)
    }
  }

  const maintenanceLabel =
    MAINTENANCE_TYPE_OPTIONS.find((opt) => opt.value === ticket.maintenance_type)?.label ??
    ticket.maintenance_type

  return (
    <section className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-zinc-500">Chamado {ticket.id}</p>
          <h3 className="mt-1 text-lg font-semibold text-zinc-950">{ticket.title}</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-8 items-center rounded-lg border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-800 hover:bg-zinc-100"
        >
          Fechar
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <Badge className={STATE_BADGE[ticket.state]}>{STATE_LABELS[ticket.state]}</Badge>
        <Badge className={PRIORITY_BADGE[ticket.priority]}>
          {PRIORITY_OPTIONS.find((opt) => opt.value === ticket.priority)?.label ?? ticket.priority}
        </Badge>
      </div>

      <p className="mt-4 max-w-prose text-sm leading-6 text-zinc-800 whitespace-pre-wrap">
        {ticket.description}
      </p>

      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-zinc-500">Setor atendido</dt>
          <dd className="mt-0.5 text-zinc-900">{sectorLabel(ticket.sector)}</dd>
        </div>
        <div>
          <dt className="text-zinc-500">Autor</dt>
          <dd className="mt-0.5 text-zinc-900">{authorLabel(ticket)}</dd>
        </div>
        <div>
          <dt className="text-zinc-500">Aberto em</dt>
          <dd className="mt-0.5 text-zinc-900">{formatWhen(ticket.created_at)}</dd>
        </div>
        <div>
          <dt className="text-zinc-500">Responsável</dt>
          <dd className="mt-0.5 text-zinc-900">{ticket.assignee || '—'}</dd>
        </div>
        {ticket.asset_tag ? (
          <>
            <div>
              <dt className="text-zinc-500">Patrimônio</dt>
              <dd className="mt-0.5 text-zinc-900">{ticket.asset_tag}</dd>
            </div>
            <div>
              <dt className="text-zinc-500">Tipo</dt>
              <dd className="mt-0.5 text-zinc-900">{maintenanceLabel}</dd>
            </div>
            <div>
              <dt className="text-zinc-500">Data de abertura</dt>
              <dd className="mt-0.5 text-zinc-900">{formatDate(ticket.opened_on)}</dd>
            </div>
            <div>
              <dt className="text-zinc-500">Custo</dt>
              <dd className="mt-0.5 text-zinc-900">{formatCost(ticket.cost_cents)}</dd>
            </div>
            <div>
              <dt className="text-zinc-500">Assistência</dt>
              <dd className="mt-0.5 text-zinc-900">{ticket.service_provider ?? '—'}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-zinc-500">Problema</dt>
              <dd className="mt-0.5 text-zinc-900 whitespace-pre-wrap">{ticket.problem}</dd>
            </div>
          </>
        ) : null}
      </dl>

      {canAttend ? (
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="block min-w-0 flex-1 text-sm font-medium text-zinc-800">
            Responsável
            <input
              value={assignee}
              onChange={(e) => setAssignee(e.target.value)}
              aria-label="Responsável"
              className={controlClass}
            />
          </label>
          <button
            type="button"
            onClick={() => void defineAssignee()}
            disabled={pending !== null}
            className="inline-flex h-9 items-center justify-center rounded-lg border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-900 hover:bg-zinc-100 disabled:opacity-50"
          >
            Definir responsável
          </button>
        </div>
      ) : null}

      {onStateChange ? (
        <label className="mt-4 block max-w-xs text-sm font-medium text-zinc-800">
          Estado
          <select
            value={ticket.state}
            disabled={pending !== null}
            onChange={(e) => {
              const next = e.target.value as TicketState
              setPending('state')
              void onStateChange(ticket.id, next).finally(() => setPending(null))
            }}
            className={controlClass}
          >
            {STATE_COLUMNS.map((opt) => (
              <option key={opt.key} value={opt.key}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {ticket.attachments.length > 0 ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {ticket.attachments.map((att, i) => {
            const href = `${BASE_PATH}/api/tickets/${ticket.id}/anexos/${att.id}`
            return (
              <a key={att.id} href={href} target="_blank" rel="noreferrer">
                <img
                  src={href}
                  alt={att.filename ?? `Foto ${i + 1}`}
                  loading="lazy"
                  className="max-h-24 rounded-lg border border-zinc-200"
                />
              </a>
            )
          })}
        </div>
      ) : null}

      <div className="mt-5">
        <h4 className="text-sm font-medium text-zinc-900">Comentários</h4>
        {ticket.comments.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500">Nenhum comentário.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {ticket.comments.map((item) => (
              <li key={item.id}>
                <p className="text-sm text-zinc-500">
                  {item.authorName ?? item.author} · {formatWhen(item.created_at)}
                  {item.visibleToAuthor ? ' · enviado pelo WhatsApp' : ''}
                </p>
                <p className="mt-0.5 text-sm leading-6 text-zinc-900 whitespace-pre-wrap">
                  {item.body}
                </p>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 grid gap-2">
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={3}
            aria-label="Comentário"
            placeholder="Escreva um comentário"
            className={textAreaClass}
          />
          {whatsappPhone(ticket.author) ? (
            <label className="flex items-center gap-2 text-sm text-zinc-700">
              <input
                type="checkbox"
                checked={sendToAuthor}
                onChange={(e) => setSendToAuthor(e.target.checked)}
              />
              Enviar para quem abriu (WhatsApp)
            </label>
          ) : null}
          <div>
            <button
              type="button"
              onClick={() => void sendComment()}
              disabled={pending !== null || comment.trim() === ''}
              className="inline-flex h-9 items-center rounded-lg bg-accent px-3 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
            >
              Comentar
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}

const toolbarClass =
  'h-9 rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-900 outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/15'

function localDay(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10)
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function priorityLabel(priority: TicketPriority): string {
  return PRIORITY_OPTIONS.find((opt) => opt.value === priority)?.label ?? priority
}

function CreateDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: (ticket: Ticket) => void
}) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState<TicketPriority>('media')
  const [sectors, setSectors] = useState<Sector[]>([])
  const [sectorId, setSectorId] = useState<number | ''>('')
  const [equipmentHits, setEquipmentHits] = useState<EquipmentHit[]>([])
  const [alreadyFinished, setAlreadyFinished] = useState(false)
  const [assetTag, setAssetTag] = useState('')
  const [maintenanceType, setMaintenanceType] = useState<MaintenanceType>('corrective')
  const [openedOn, setOpenedOn] = useState(todayLocal())
  const [problem, setProblem] = useState('')
  const [cost, setCost] = useState('')
  const [serviceProvider, setServiceProvider] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const assetInformed = assetTag.trim().length > 0

  useEffect(() => {
    const query = assetTag.trim()
    if (query.length < 2) {
      setEquipmentHits([])
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      api
        .searchEquipment(query)
        .then((data) => {
          if (!cancelled) setEquipmentHits(data.items)
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            setEquipmentHits([])
            setError(err instanceof Error ? err.message : 'Erro ao buscar equipamentos.')
          }
        })
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [assetTag])

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape' && !submitting) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, submitting])

  useEffect(() => {
    let cancelled = false
    api
      .listSectors()
      .then((data) => {
        if (!cancelled) setSectors(data.sectors.filter((item) => item.active))
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Erro ao carregar setores.')
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    if (sectorId === '') {
      setError('Informe o setor atendido.')
      return
    }
    const informed = assetTag.trim()
    if (informed) {
      if (informed.length < 2 || informed.length > 40) {
        setError('Número de patrimônio inválido.')
        return
      }
      if (problem.trim().length < 3) {
        setError('Informe o problema da manutenção.')
        return
      }
      try {
        parseBRLToCents(cost)
      } catch {
        setError('Custo inválido.')
        return
      }
    }
    setSubmitting(true)
    try {
      const created = await api.createTicket({
        title,
        description,
        priority,
        sectorId,
        alreadyFinished,
        ...(informed
          ? {
              assetTag: informed,
              maintenanceType,
              openedOn,
              problem,
              cost,
              serviceProvider,
            }
          : {}),
      })
      onCreated(created)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao abrir chamado.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-zinc-950/40 p-4"
      onMouseDown={() => {
        if (!submitting) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-ticket-title"
        className="my-6 w-full max-w-xl rounded-xl bg-white p-5"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="create-ticket-title" className="text-lg font-semibold text-zinc-950">
            Novo chamado
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="inline-flex h-8 items-center rounded-lg border border-zinc-300 px-3 text-sm font-medium text-zinc-800 hover:bg-zinc-100 disabled:opacity-50"
          >
            Fechar
          </button>
        </div>
        <form onSubmit={onSubmit} className="mt-4 grid gap-4 sm:grid-cols-2">
          {error ? (
            <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800 sm:col-span-2">
              {error}
            </p>
          ) : null}
          <Field label="Título" className="sm:col-span-2">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              autoFocus
              className={controlClass}
            />
          </Field>
          <Field label="Descrição" className="sm:col-span-2">
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
              rows={4}
              className={textAreaClass}
            />
          </Field>
          <Field label="Setor atendido">
            <select
              value={sectorId}
              onChange={(e) =>
                setSectorId(e.target.value === '' ? '' : Number(e.target.value))
              }
              required
              className={controlClass}
            >
              <option value="">Selecione</option>
              {sectors.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Prioridade">
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as TicketPriority)}
              className={controlClass}
            >
              {PRIORITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Número de patrimônio" className="sm:col-span-2">
            <input
              value={assetTag}
              onChange={(e) => setAssetTag(e.target.value)}
              maxLength={40}
              placeholder="Buscar no patrimônio"
              className={controlClass}
            />
            {equipmentHits.length > 0 &&
            !(
              equipmentHits.length === 1 &&
              equipmentHits[0]?.assetTag.toLowerCase() === assetTag.trim().toLowerCase()
            ) ? (
              <ul className="mt-1 overflow-hidden rounded-lg border border-zinc-200 bg-white">
                {equipmentHits.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setAssetTag(item.assetTag)
                        setEquipmentHits([])
                      }}
                      className="flex w-full items-baseline gap-2 px-3 py-2 text-left text-sm hover:bg-zinc-50"
                    >
                      <span className="font-medium text-zinc-950">{item.assetTag}</span>
                      <span className="text-zinc-600">{item.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </Field>
          {assetInformed ? (
            <div className="grid gap-4 rounded-lg bg-zinc-50 p-4 sm:col-span-2 sm:grid-cols-2">
              <h3 className="text-sm font-medium text-zinc-900 sm:col-span-2">
                Manutenção do patrimônio
              </h3>
              <Field label="Tipo">
                <select
                  value={maintenanceType}
                  onChange={(e) => setMaintenanceType(e.target.value as MaintenanceType)}
                  required
                  className={controlClass}
                >
                  {MAINTENANCE_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Data de abertura">
                <input
                  type="date"
                  value={openedOn}
                  onChange={(e) => setOpenedOn(e.target.value)}
                  required
                  max={todayLocal()}
                  className={controlClass}
                />
              </Field>
              <Field label="Problema" className="sm:col-span-2">
                <textarea
                  value={problem}
                  onChange={(e) => setProblem(e.target.value)}
                  required
                  minLength={3}
                  maxLength={2000}
                  rows={3}
                  className={textAreaClass}
                />
              </Field>
              <Field label="Custo (R$)">
                <input
                  value={cost}
                  onChange={(e) => setCost(e.target.value)}
                  inputMode="decimal"
                  className={controlClass}
                />
              </Field>
              <Field label="Assistência">
                <input
                  value={serviceProvider}
                  onChange={(e) => setServiceProvider(e.target.value)}
                  maxLength={120}
                  className={controlClass}
                />
              </Field>
            </div>
          ) : (
            <p className="text-sm text-zinc-500 sm:col-span-2">
              O número de patrimônio é opcional. Se informar, a manutenção do equipamento entra no
              mesmo registro.
            </p>
          )}
          <div className="sm:col-span-2">
            <FinishedSwitch checked={alreadyFinished} onChange={setAlreadyFinished} />
          </div>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-9 items-center rounded-lg bg-accent px-3 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
            >
              {submitting
                ? 'Salvando…'
                : alreadyFinished
                  ? 'Registrar concluído'
                  : 'Criar chamado'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function ChamadosPage() {
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [canAttend, setCanAttend] = useState(false)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [creating, setCreating] = useState(false)
  const [query, setQuery] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [stateFilter, setStateFilter] = useState<TicketState | 'todos'>('todos')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [params, setParams] = useSearchParams()

  // The sidebar's "Novo chamado" (or Alt+N) arrives as ?novo=1.
  useEffect(() => {
    if (params.get('novo') !== '1') return
    setCreating(true)
    setParams({}, { replace: true })
  }, [params, setParams])

  const refresh = useCallback(async () => {
    const data = await api.listTickets()
    setTickets(data.tickets)
    setCanAttend(data.canAttend)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar.')
    } finally {
      setLoading(false)
    }
  }, [refresh])

  useEffect(() => {
    void load()
  }, [load])

  async function onStateChange(id: number, state: TicketState) {
    try {
      await api.updateTicket(id, { state })
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar.')
    }
  }

  const rangeInvalid = from !== '' && to !== '' && from > to
  const filtersActive = query.trim() !== '' || from !== '' || to !== '' || stateFilter !== 'todos'
  const ordered = [...tickets].reverse()
  const filtered = ordered.filter((ticket) => {
    if (rangeInvalid) return false
    const day = localDay(ticket.created_at)
    if (from && day < from) return false
    if (to && day > to) return false
    if (stateFilter !== 'todos' && ticket.state !== stateFilter) return false
    const needle = query.trim().toLocaleLowerCase('pt-BR')
    if (!needle) return true
    const haystack = [
      String(ticket.id),
      `ch-${ticket.id}`,
      ticket.title,
      ticket.description,
      authorLabel(ticket),
      ticket.assignee ?? '',
      ticket.asset_tag ?? '',
      ticket.problem ?? '',
      sectorLabel(ticket.sector),
    ]
      .join(' ')
      .toLocaleLowerCase('pt-BR')
    return haystack.includes(needle)
  })
  const selected = filtered.find((ticket) => ticket.id === selectedId) ?? null

  return (
    <div className="mx-auto max-w-6xl">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-950">Chamados</h1>
          <p className="mt-1 text-sm text-zinc-500">
            {loading
              ? 'Carregando chamados…'
              : filtersActive
                ? `${filtered.length} de ${tickets.length}`
                : `${tickets.length} chamados`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="inline-flex h-9 items-center rounded-lg bg-accent px-3 text-sm font-medium text-white hover:bg-accent-hover"
          >
            Criar chamado
          </button>
        </div>
      </header>

      {error ? (
        <p role="alert" className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="mt-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      ) : null}

      <div className="mt-6 flex flex-wrap items-end gap-3">
        <label className="block min-w-56 flex-1 text-sm font-medium text-zinc-800">
          Pesquisar
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Título, autor, setor ou número"
            className={`${toolbarClass} mt-1.5 w-full`}
          />
        </label>
        <label className="block text-sm font-medium text-zinc-800">
          De
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            aria-label="Data inicial"
            className={`${toolbarClass} mt-1.5`}
          />
        </label>
        <label className="block text-sm font-medium text-zinc-800">
          Até
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            aria-label="Data final"
            className={`${toolbarClass} mt-1.5`}
          />
        </label>
        <label className="block text-sm font-medium text-zinc-800">
          Situação
          <select
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value as TicketState | 'todos')}
            className={`${toolbarClass} mt-1.5`}
          >
            <option value="todos">Todas</option>
            {STATE_COLUMNS.map((opt) => (
              <option key={opt.key} value={opt.key}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
        {filtersActive ? (
          <button
            type="button"
            onClick={() => {
              setQuery('')
              setFrom('')
              setTo('')
              setStateFilter('todos')
            }}
            className="inline-flex h-9 items-center rounded-lg border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-800 hover:bg-zinc-100"
          >
            Limpar
          </button>
        ) : null}
      </div>
      {rangeInvalid ? (
        <p className="mt-2 text-sm text-rose-700">A data inicial é posterior à final.</p>
      ) : null}

      {!loading && tickets.length === 0 ? (
        <p className="mt-4 rounded-xl border border-zinc-200 bg-white px-4 py-8 text-sm text-zinc-600">
          Nenhum chamado por aqui.
        </p>
      ) : null}

      {!loading && tickets.length > 0 && filtered.length === 0 ? (
        <p className="mt-4 rounded-xl border border-zinc-200 bg-white px-4 py-8 text-sm text-zinc-600">
          Nenhum chamado com esses filtros.
        </p>
      ) : null}

      {filtered.length > 0 ? (
        <div className="mt-4 overflow-x-auto rounded-xl border border-zinc-200 bg-white">
          <table className="w-full min-w-[52rem] border-collapse text-left text-sm">
            <thead className="bg-zinc-50 text-zinc-500">
              <tr>
                <th className="px-3 py-2 font-medium">Chamado</th>
                <th className="px-3 py-2 font-medium">Título</th>
                <th className="px-3 py-2 font-medium">Setor</th>
                <th className="px-3 py-2 font-medium">Situação</th>
                <th className="px-3 py-2 font-medium">Prioridade</th>
                <th className="px-3 py-2 font-medium">Autor</th>
                <th className="px-3 py-2 font-medium">Criado</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((ticket) => (
                <tr
                  key={ticket.id}
                  className={ticket.id === selectedId ? 'bg-zinc-100' : 'hover:bg-zinc-50'}
                >
                  <td className="px-3 py-2 whitespace-nowrap text-zinc-500">CH-{ticket.id}</td>
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() => setSelectedId(ticket.id)}
                      aria-pressed={ticket.id === selectedId}
                      className="text-left font-medium text-zinc-950 hover:underline"
                    >
                      {ticket.title}
                    </button>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{sectorLabel(ticket.sector)}</td>
                  <td className="px-3 py-2">
                    <Badge className={STATE_BADGE[ticket.state]}>{STATE_LABELS[ticket.state]}</Badge>
                  </td>
                  <td className="px-3 py-2">
                    <Badge className={PRIORITY_BADGE[ticket.priority]}>
                      {priorityLabel(ticket.priority)}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{authorLabel(ticket)}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-zinc-600">
                    {formatWhen(ticket.created_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {selected ? (
        <div className="mt-4">
          <TicketDetail
            key={selected.id}
            ticket={selected}
            canAttend={canAttend}
            onChanged={refresh}
            onError={setError}
            onClose={() => setSelectedId(null)}
            onStateChange={canAttend ? onStateChange : undefined}
          />
        </div>
      ) : null}

      {creating ? (
        <CreateDialog
          onClose={() => setCreating(false)}
          onCreated={(ticket) => {
            setCreating(false)
            setSelectedId(ticket.id)
            setNotice(
              ticket.state === 'resolvido'
                ? 'Chamado registrado como resolvido.'
                : 'Chamado aberto.',
            )
            void refresh()
          }}
        />
      ) : null}
    </div>
  )
}

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'intranet-barra': React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        app: string
        menu?: boolean
      }
    }
  }
}

function AppShell() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [canAttend, setCanAttend] = useState(false)
  useEffect(() => {
    api.listTickets().then((d) => setCanAttend(d.canAttend), () => {})
  }, [])
  return (
    <Shell
      app="chamados"
      name="Chamados"
      primary={{ label: 'Novo chamado', href: `${BASE_PATH}/?novo=1`, go: () => navigate('/?novo=1'), shortcut: 'n' }}
      items={[
        {
          label: 'Chamados',
          href: `${BASE_PATH}/`,
          go: () => navigate('/'),
          icon: <PathIcon d="M2 3h12v8H7l-3 3v-3H2z" />,
          active: pathname === '/',
          shortcut: 'c',
        },
        {
          label: 'Setores',
          href: `${BASE_PATH}/setores`,
          go: () => navigate('/setores'),
          icon: <PathIcon d="M2 4h4l1 1.5h7V13H2z" />,
          active: pathname === '/setores',
          shortcut: 's',
        },
        ...(canAttend
          ? [
              {
                label: 'WhatsApp',
                href: `${BASE_PATH}/whatsapp`,
                go: () => navigate('/whatsapp'),
                icon: <PathIcon d="M5 1.5h6v13H5zM7 12.5h2" />,
                active: pathname === '/whatsapp',
                shortcut: 'w',
              },
            ]
          : []),
      ]}
    >
      <Outlet />
    </Shell>
  )
}

export default function App() {
  return (
    <BrowserRouter basename={BASE_PATH}>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<ChamadosPage />} />
          <Route path="setores" element={<SetoresPage />} />
          <Route path="whatsapp" element={<WhatsappPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
