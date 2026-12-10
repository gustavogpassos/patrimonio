import { canEdit, canRead } from '../access'
import { detectImage, encodeRfc5987, MAX_ATTACHMENTS, MAX_FILE_BYTES, MAX_IMAGES, sanitizeFileName } from '../files'
import { badRequest, HttpError, json, notFound } from './respond'
import type { Route } from './router'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const nf = () => new HttpError('nao-encontrado', 404)

export const filesRoutes: Route[] = [
  {
    method: 'POST',
    pattern: '/wiki/api/pages/:id/files',
    handler: async (c) => {
      const id = c.params.id!
      if (!UUID.test(id)) return notFound()
      const [n] = (await c.sql`
        SELECT s.key AS space_key FROM kb_nodes n JOIN kb_spaces s ON s.id = n.space_id
        WHERE n.id = ${id} AND n.kind = 'page'`) as { space_key: string }[]
      if (!n || !canEdit(c.actor.groups, n.space_key)) return notFound()

      let form: FormData
      try {
        form = await c.req.formData()
      } catch {
        throw badRequest('arquivo-invalido')
      }
      const role = form.get('role')
      if (role !== 'image' && role !== 'attachment') throw badRequest('arquivo-invalido')
      const file = form.get('file')
      if (!(file instanceof File)) throw badRequest('arquivo-invalido')
      if (file.size > MAX_FILE_BYTES) throw badRequest('arquivo-grande')
      const bytes = new Uint8Array(await file.arrayBuffer())
      const detected = detectImage(bytes)
      if (role === 'image' && !detected) throw badRequest('arquivo-invalido')
      // Browsers percent-encode CR, LF and quotes in multipart filenames; drop those sequences too.
      const name = sanitizeFileName(file.name.replace(/%0[DA]|%22/gi, ''))
      const limit = role === 'image' ? MAX_IMAGES : MAX_ATTACHMENTS

      const row = await c.sql.begin(async (tx) => {
        // Lock the page row so concurrent uploads cannot both pass the count check.
        const [lock] = (await tx`
          SELECT s.key AS space_key FROM kb_nodes n JOIN kb_spaces s ON s.id = n.space_id
          WHERE n.id = ${id} AND n.kind = 'page' FOR UPDATE OF n`) as { space_key: string }[]
        if (!lock || !canEdit(c.actor.groups, lock.space_key)) throw nf()
        const [{ count }] = (await tx`
          SELECT count(*)::int AS count FROM kb_files WHERE node_id = ${id} AND role = ${role}`) as { count: number }[]
        if (count >= limit) throw badRequest('limite-arquivos')
        const [r] = await tx`
          INSERT INTO kb_files (node_id, role, byte_size, original_name, detected_type, data)
          VALUES (${id}, ${role}, ${bytes.byteLength}, ${name}, ${detected ?? 'application/octet-stream'}, ${bytes})
          RETURNING id`
        return r as { id: string }
      })
      return json(
        { id: row.id, role, originalName: name, byteSize: bytes.byteLength, url: `/wiki/api/files/${row.id}` },
        201,
      )
    },
  },
  {
    method: 'GET',
    pattern: '/wiki/api/files/:id',
    handler: async (c) => {
      if (!UUID.test(c.params.id!)) return notFound()
      // The only query that selects `data`.
      const [f] = (await c.sql`
        SELECT f.role, f.byte_size, f.original_name, f.detected_type, f.data, s.key AS space_key
        FROM kb_files f JOIN kb_nodes n ON n.id = f.node_id JOIN kb_spaces s ON s.id = n.space_id
        WHERE f.id = ${c.params.id}`) as Record<string, any>[]
      if (!f || !canRead(c.actor.groups, f.space_key)) return notFound()
      const headers: Record<string, string> = { 'Content-Length': String(f.byte_size) }
      if (f.role === 'image') {
        headers['Content-Type'] = f.detected_type
        headers['Content-Disposition'] = 'inline'
      } else {
        headers['Content-Type'] = 'application/octet-stream'
        headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeRfc5987(f.original_name)}`
      }
      return new Response(f.data, { status: 200, headers })
    },
  },
  {
    method: 'DELETE',
    pattern: '/wiki/api/pages/:id/files/:fileId',
    handler: async (c) => {
      const { id, fileId } = c.params
      if (!UUID.test(id!) || !UUID.test(fileId!)) return notFound()
      await c.sql.begin(async (tx) => {
        const [n] = (await tx`
          SELECT s.key AS space_key FROM kb_nodes n JOIN kb_spaces s ON s.id = n.space_id
          WHERE n.id = ${id} AND n.kind = 'page' FOR UPDATE OF n`) as { space_key: string }[]
        if (!n || !canEdit(c.actor.groups, n.space_key)) throw nf()
        const del = await tx`DELETE FROM kb_files WHERE id = ${fileId} AND node_id = ${id} RETURNING id`
        if (del.length === 0) throw nf()
      })
      return new Response(null, { status: 204 })
    },
  },
]
