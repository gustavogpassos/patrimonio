import { createHash, timingSafeEqual } from 'node:crypto'
import { WHATSAPP_AUTHOR_PREFIX, titleFromDescription } from '@/lib/whatsapp'
import {
  addAttachment,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_PER_TICKET,
  ATTACHMENT_TYPES,
  countAttachments,
} from '@/server/db/attachments'
import { getSector, listSectors } from '@/server/db/sectors'
import { createTicket, getTicketForAuthor, listRecentTicketsByAuthor } from '@/server/db/tickets'

const sha = (v: string) => createHash('sha256').update(v).digest()

export function tokenMatches(header: string | null, expected: string | undefined): boolean {
  if (!expected || !header) return false
  const given = /^Bearer (.+)$/.exec(header)?.[1]
  if (!given) return false
  return timingSafeEqual(sha(given), sha(expected))
}

const bad = (message: string) => new Response(message, { status: 400 })

export async function handleInterno(req: Request, url: URL): Promise<Response> {
  const expected = process.env.WHATSAPP_INTERNAL_TOKEN
  if (!expected) return new Response('API interna não configurada.', { status: 503 })
  if (!tokenMatches(req.headers.get('authorization'), expected)) {
    return new Response('Não autorizado.', { status: 401 })
  }
  const path = url.pathname
  const method = req.method

  if (path === '/api/interno/whatsapp/setores' && method === 'GET') {
    const sectors = (await listSectors(false)).map(({ id, name }) => ({ id, name }))
    return Response.json({ sectors })
  }

  if (path === '/api/interno/whatsapp/chamados' && method === 'POST') {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') return bad('Corpo inválido.')
    const phone = typeof body.phone === 'string' ? body.phone.trim() : ''
    if (phone.length < 1 || phone.length > 64) return bad('Informe o telefone.')
    const contactName = typeof body.contactName === 'string' ? body.contactName.trim() : ''
    if (contactName.length > 100) return bad('Nome muito longo.')
    const description = typeof body.description === 'string' ? body.description.trim() : ''
    if (!description) return bad('Descrição é obrigatória.')
    const sectorId = body.sectorId
    if (typeof sectorId !== 'number' || !Number.isInteger(sectorId)) {
      return bad('Informe o setor atendido.')
    }
    const sector = await getSector(sectorId)
    if (!sector || !sector.active) return bad('Setor inválido.')

    const ticket = await createTicket({
      title: titleFromDescription(description),
      description,
      priority: 'media',
      author: `${WHATSAPP_AUTHOR_PREFIX}${phone}`,
      authorName: contactName || phone,
      sector: sector.name,
      sectorId: sector.id,
      assetTag: null,
      maintenanceType: null,
      openedOn: null,
      problem: null,
      costCents: null,
      serviceProvider: null,
    })
    return Response.json({ id: ticket.id }, { status: 201 })
  }

  const detail = /^\/api\/interno\/whatsapp\/chamados\/(\d+)$/.exec(path)
  if ((detail || path === '/api/interno/whatsapp/chamados') && method === 'GET') {
    const phone = url.searchParams.get('phone')?.trim() ?? ''
    if (phone.length < 1 || phone.length > 64) return bad('Informe o telefone.')
    const author = `${WHATSAPP_AUTHOR_PREFIX}${phone}`
    if (!detail) {
      return Response.json({ tickets: await listRecentTicketsByAuthor(author, new Date()) })
    }
    const id = Number(detail[1])
    const ticket = Number.isSafeInteger(id) ? await getTicketForAuthor(id, author) : null
    if (!ticket) return new Response('Chamado não encontrado.', { status: 404 })
    return Response.json(ticket)
  }

  const upload = /^\/api\/interno\/whatsapp\/chamados\/(\d+)\/anexos$/.exec(path)
  if (upload && method === 'POST') {
    const phone = url.searchParams.get('phone')?.trim() ?? ''
    if (phone.length < 1 || phone.length > 64) return bad('Informe o telefone.')
    const id = Number(upload[1])
    const ticket = Number.isSafeInteger(id)
      ? await getTicketForAuthor(id, `${WHATSAPP_AUTHOR_PREFIX}${phone}`)
      : null
    if (!ticket) return new Response('Chamado não encontrado.', { status: 404 })
    const contentType = (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    if (!ATTACHMENT_TYPES.includes(contentType)) return bad('Envie uma imagem JPEG, PNG ou WebP.')
    const declared = Number(req.headers.get('content-length'))
    if (declared > ATTACHMENT_MAX_BYTES) return bad('A imagem deve ter até 5 MB.')
    const data = new Uint8Array(await req.arrayBuffer())
    if (data.byteLength === 0) return bad('Imagem vazia.')
    if (data.byteLength > ATTACHMENT_MAX_BYTES) return bad('A imagem deve ter até 5 MB.')
    if ((await countAttachments(id)) >= ATTACHMENT_MAX_PER_TICKET) {
      return bad('Limite de 5 imagens por chamado.')
    }
    const filename = req.headers.get('x-filename')?.trim().slice(0, 200) || null
    return Response.json(await addAttachment({ ticketId: id, filename, contentType, data }), { status: 201 })
  }

  return new Response('Not Found', { status: 404 })
}
