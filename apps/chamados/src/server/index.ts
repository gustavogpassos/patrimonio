import { join } from 'node:path'
import { BASE_PATH } from '@/base-path'
import { maintenanceFromRequest } from '@/lib/maintenance-fields'
import {
  findPatrimonioEquipment,
  PatrimonioError,
  searchPatrimonioEquipment,
} from '@/server/patrimonio'
import {
  deleteSector,
  getSector,
  listSectors,
  saveSector,
  SectorError,
} from '@/server/db/sectors'
import { getAttachment } from '@/server/db/attachments'
import {
  addComment,
  createTicket,
  getTicketById,
  listTickets,
  TICKET_PRIORITIES,
  TICKET_STATES,
  updateTicket,
  type TicketPriority,
  type TicketState,
} from '@/server/db/tickets'
import { openPostgres, usesPostgres } from '@/server/db/postgres'
import { getSqlite } from '@/server/db/sqlite'
import { handleInterno } from '@/server/interno'
import { notifyWhatsapp } from '@/server/whatsapp-notify'
import { whatsappPhone } from '@/lib/whatsapp'
import { actorFromHeaders, type Actor } from '@/server/actor'
import { hasGroup } from '@/server/session'

const PORT = Number(process.env.PORT ?? 8788)
const DIST = join(process.cwd(), 'dist')

if (usesPostgres()) {
  await openPostgres(process.env.DATABASE_URL)
} else {
  getSqlite()
}

function stripBase(pathname: string): string | null {
  if (pathname === BASE_PATH || pathname.startsWith(`${BASE_PATH}/`)) {
    const rest = pathname.slice(BASE_PATH.length)
    return rest.length === 0 ? '/' : rest
  }
  return null
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status })
}

async function parseJson<T>(req: Request): Promise<T> {
  return (await req.json()) as T
}


function patrimonioFailure(err: unknown): Response | null {
  if (!(err instanceof PatrimonioError)) return null
  return new Response(err.message, { status: err.status })
}

function sectorFailure(err: unknown): Response | null {
  if (!(err instanceof SectorError)) return null
  return new Response(err.message, { status: 400 })
}

function sectorBody(body: {
  name?: unknown
  description?: unknown
  active?: unknown
}): { name: string; description: string | null; active: boolean } | Response {
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (name.length < 2 || name.length > 80) {
    return new Response('Informe o nome do setor.', { status: 400 })
  }
  const description =
    typeof body.description === 'string' ? body.description.trim() : ''
  if (description.length > 500) {
    return new Response('Descrição muito longa.', { status: 400 })
  }
  if (body.active !== undefined && typeof body.active !== 'boolean') {
    return new Response('Situação inválida.', { status: 400 })
  }
  return {
    name,
    description: description.length === 0 ? null : description,
    active: body.active !== false,
  }
}

async function handleApi(
  req: Request,
  url: URL,
  actor: Actor,
): Promise<Response> {
  const path = url.pathname
  const method = req.method

  if (path === '/api/tickets' && method === 'POST') {
    const body = await parseJson<{
      title?: string
      description?: string
      priority?: string
      alreadyFinished?: unknown
      sectorId?: unknown
      assetTag?: unknown
      maintenanceType?: unknown
      openedOn?: unknown
      problem?: unknown
      cost?: unknown
      serviceProvider?: unknown
    }>(req)
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    const description =
      typeof body.description === 'string' ? body.description.trim() : ''
    if (!title || !description) {
      return new Response('Título e descrição são obrigatórios.', { status: 400 })
    }
    const priority = body.priority
    if (
      typeof priority !== 'string' ||
      !TICKET_PRIORITIES.includes(priority as TicketPriority)
    ) {
      return new Response('Prioridade inválida.', { status: 400 })
    }
    if (
      body.alreadyFinished !== undefined &&
      typeof body.alreadyFinished !== 'boolean'
    ) {
      return new Response('Já finalizado inválido.', { status: 400 })
    }
    const sectorId = body.sectorId
    if (typeof sectorId !== 'number' || !Number.isInteger(sectorId)) {
      return new Response('Informe o setor atendido.', { status: 400 })
    }
    const sector = await getSector(sectorId)
    if (!sector || !sector.active) {
      return new Response('Setor inválido.', { status: 400 })
    }
    const maintenance = maintenanceFromRequest(body)
    if (!maintenance.ok) {
      return new Response(maintenance.message, { status: 400 })
    }
    if (maintenance.value.assetTag) {
      try {
        const equipment = await findPatrimonioEquipment(actor, maintenance.value.assetTag)
        if (!equipment) {
          return new Response('Equipamento não encontrado no patrimônio.', { status: 400 })
        }
        maintenance.value.assetTag = equipment.assetTag
      } catch (err) {
        const failure = patrimonioFailure(err)
        if (failure) return failure
        throw err
      }
    }
    const ticket = await createTicket({
      title,
      description,
      priority: priority as TicketPriority,
      author: actor.id,
      authorName: actor.name,
      state: body.alreadyFinished === true ? 'resolvido' : 'aberto',
      sector: sector.name,
      sectorId: sector.id,
      ...maintenance.value,
    })
    return json(ticket, 201)
  }

  if (path === '/api/equipment' && method === 'GET') {
    const query = url.searchParams.get('q')?.trim() ?? ''
    if (query.length < 2) return json({ items: [] })
    try {
      const items = await searchPatrimonioEquipment(actor, query)
      return json({ items })
    } catch (err) {
      const failure = patrimonioFailure(err)
      if (failure) return failure
      throw err
    }
  }

  if (path === '/api/sectors' && method === 'GET') {
    const includeInactive = url.searchParams.get('includeInactive') === 'true'
    const sectors = await listSectors(includeInactive)
    return json({
      sectors,
      canManage: hasGroup(actor.groups, 'chamados-atender'),
    })
  }

  if (path === '/api/whatsapp/conexao' || path === '/api/whatsapp/conexao/desconectar') {
    const disconnect = path.endsWith('/desconectar')
    if (method !== (disconnect ? 'POST' : 'GET')) return new Response('Método não permitido.', { status: 405 })
    if (!hasGroup(actor.groups, 'chamados-atender')) {
      return new Response('Sem permissão.', { status: 403 })
    }
    const unavailable = () => new Response('Gerenciador do WhatsApp indisponível.', { status: 502 })
    const base = process.env.WHATSAPP_URL
    const token = process.env.WHATSAPP_INTERNAL_TOKEN
    if (!base || !token) return unavailable()
    try {
      const res = await fetch(`${base}/whatsapp/api/interno/conexao${disconnect ? '/desconectar' : ''}`, {
        method,
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      })
      if (!res.ok) {
        console.warn(`whatsapp manager answered ${res.status} for ${path}`)
        return unavailable()
      }
      return disconnect ? new Response(null, { status: 204 }) : json(await res.json())
    } catch {
      return unavailable()
    }
  }

  if (path === '/api/sectors' && method === 'POST') {
    if (!hasGroup(actor.groups, 'chamados-atender')) {
      return new Response('Sem permissão para cadastrar setores.', { status: 403 })
    }
    const parsed = sectorBody(await parseJson(req))
    if (parsed instanceof Response) return parsed
    try {
      const sector = await saveSector(parsed)
      return json(sector, 201)
    } catch (err) {
      const failure = sectorFailure(err)
      if (failure) return failure
      throw err
    }
  }

  {
    const match = /^\/api\/sectors\/(\d+)$/.exec(path)
    if (match && (method === 'PATCH' || method === 'DELETE')) {
      if (!hasGroup(actor.groups, 'chamados-atender')) {
        return new Response('Sem permissão para cadastrar setores.', { status: 403 })
      }
      const id = Number(match[1])
      try {
        if (method === 'DELETE') {
          await deleteSector(id)
          return json({ ok: true })
        }
        const parsed = sectorBody(await parseJson(req))
        if (parsed instanceof Response) return parsed
        const sector = await saveSector({ ...parsed, id })
        return json(sector)
      } catch (err) {
        const failure = sectorFailure(err)
        if (failure) return failure
        throw err
      }
    }
  }

  if (path === '/api/tickets' && method === 'GET') {
    const canAttend = hasGroup(actor.groups, 'chamados-atender')
    const tickets = canAttend
      ? await listTickets()
      : await listTickets(actor.id)
    return json({ tickets, canAttend })
  }

  {
    const match = /^\/api\/tickets\/(\d+)$/.exec(path)
    if (match && method === 'PATCH') {
      if (!hasGroup(actor.groups, 'chamados-atender')) {
        return new Response('Sem permissão para atender.', { status: 403 })
      }
      const id = Number(match[1])
      const body = await parseJson<{ state?: string; assignee?: unknown }>(req)
      const patch: { state?: TicketState; assignee?: string | null } = {}
      if (body.state !== undefined) {
        if (
          typeof body.state !== 'string' ||
          !TICKET_STATES.includes(body.state as TicketState)
        ) {
          return new Response('Estado inválido.', { status: 400 })
        }
        patch.state = body.state as TicketState
      }
      if ('assignee' in body) {
        if (body.assignee === null || body.assignee === '') {
          patch.assignee = null
        } else if (typeof body.assignee === 'string') {
          patch.assignee = body.assignee
        }
      }
      const before = patch.state ? await getTicketById(id) : null
      const updated = await updateTicket(id, patch)
      if (!updated) {
        return new Response('Chamado não encontrado.', { status: 404 })
      }
      const phone = before && patch.state !== before.state ? whatsappPhone(updated.author) : null
      if (phone) {
        notifyWhatsapp({ phone, ticketId: id, title: updated.title, state: updated.state, comment: null })
      }
      return json(updated)
    }
  }

  {
    const match = /^\/api\/tickets\/(\d+)\/comments$/.exec(path)
    if (match && method === 'POST') {
      const id = Number(match[1])
      const ticket = await getTicketById(id)
      if (!ticket) {
        return new Response('Chamado não encontrado.', { status: 404 })
      }
      if (
        !hasGroup(actor.groups, 'chamados-atender') &&
        ticket.author !== actor.id
      ) {
        return new Response('Chamado não encontrado.', { status: 404 })
      }
      const body = await parseJson<{ body?: string; visibleToAuthor?: unknown }>(req)
      const text = typeof body.body === 'string' ? body.body.trim() : ''
      if (!text) {
        return new Response('Comentário vazio.', { status: 400 })
      }
      if (
        body.visibleToAuthor !== undefined &&
        typeof body.visibleToAuthor !== 'boolean'
      ) {
        return new Response('visibleToAuthor inválido.', { status: 400 })
      }
      const comment = await addComment(
        id,
        actor.id,
        actor.name,
        text,
        body.visibleToAuthor === true,
      )
      if (!comment) {
        return new Response('Chamado não encontrado.', { status: 404 })
      }
      const phone = body.visibleToAuthor === true ? whatsappPhone(ticket.author) : null
      if (phone) {
        notifyWhatsapp({ phone, ticketId: id, title: ticket.title, state: ticket.state, comment: text })
      }
      return json(comment, 201)
    }
  }

  {
    const match = /^\/api\/tickets\/(\d+)\/anexos\/(\d+)$/.exec(path)
    if (match && method === 'GET') {
      const id = Number(match[1])
      const anexoId = Number(match[2])
      const ticket =
        Number.isSafeInteger(id) && Number.isSafeInteger(anexoId)
          ? await getTicketById(id)
          : null
      if (
        !ticket ||
        (!hasGroup(actor.groups, 'chamados-atender') && ticket.author !== actor.id)
      ) {
        return new Response('Anexo não encontrado.', { status: 404 })
      }
      const file = await getAttachment(id, anexoId)
      if (!file) return new Response('Anexo não encontrado.', { status: 404 })
      return new Response(file.data, {
        headers: { 'Content-Type': file.contentType, 'X-Content-Type-Options': 'nosniff' },
      })
    }
  }

  return new Response('Not Found', { status: 404 })
}

async function serveStatic(pathname: string): Promise<Response | null> {
  const clean = pathname === '/' ? '/index.html' : pathname
  const filePath = join(DIST, clean)
  const file = Bun.file(filePath)
  if (await file.exists()) {
    return new Response(file)
  }
  return null
}

Bun.serve({
  hostname: '0.0.0.0',
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url)
    const stripped = stripBase(url.pathname)
    if (stripped === null) {
      return new Response('Not Found', { status: 404 })
    }
    url.pathname = stripped

    if (stripped.startsWith('/api/')) {
      if (stripped === '/api/health' && req.method === 'GET') return json({})

      if (stripped.startsWith('/api/interno/')) return handleInterno(req, url)

      const actor = actorFromHeaders(req.headers)
      if (!actor) return new Response('Não autorizado.', { status: 401 })
      if (!hasGroup(actor.groups, 'chamados')) {
        return new Response('Sem acesso.', { status: 403 })
      }
      return handleApi(req, url, actor)
    }

    const staticResponse = await serveStatic(stripped)
    if (staticResponse) return staticResponse

    const index = Bun.file(join(DIST, 'index.html'))
    if (await index.exists()) {
      return new Response(index)
    }

    return new Response(
      'Interface ainda não foi gerada. Rode bun run build ou use bun run dev.',
      { status: 503 },
    )
  },
})

console.log(`Chamados ouvindo em http://0.0.0.0:${PORT}`)