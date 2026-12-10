import type { SQL } from 'bun'
import {
  createSetor,
  createUser,
  deleteSetor,
  directory,
  getUser,
  listSetores,
  listUsers,
  renameSetor,
  setorExists,
  setTemporaryPassword,
  updateUser,
  type UserPatch,
} from '../admin'
import type { Ctx, Route } from '../index'
import { MAX_PASSWORD, normalizeLogin } from '../login'
import { deleteUserSessions } from '../sessions'
import { fail, sessionFromRequest } from './session-routes'

const LOGIN_RE = /^[a-z0-9._-]{2,40}$/
const KEY_RE = /^[a-z][a-z0-9-]{1,30}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PAPEIS = ['leitor', 'editor']

type Body = Record<string, unknown>
async function body(req: Request): Promise<Body | null> {
  try {
    const b = await req.json()
    return b && typeof b === 'object' && !Array.isArray(b) ? (b as Body) : null
  } catch {
    return null
  }
}

const cleanName = (v: unknown) => (typeof v === 'string' && v.trim() && v.trim().length <= 80 ? v.trim() : null)

type Handler = (req: Request, params: Record<string, string>, ctx: Ctx, callerId: string) => Response | Promise<Response>

// Runs the handler only for an active admin with a usable session.
const guarded =
  (fn: Handler): Route['handler'] =>
  async (req, _url, params, ctx) => {
    const s = await sessionFromRequest(req, ctx.sql, ctx.now())
    if (!s || s.user.mustChangePassword) return fail('nao-autenticado', 401)
    return s.user.isAdmin ? fn(req, params, ctx, s.user.id) : fail('proibido', 403)
  }

type Fields = UserPatch & { login?: string; senha?: string }

// Validates the fields present in b (all required when `create`). Returns an error code or the clean values.
async function userFields(sql: SQL, b: Body, create: boolean): Promise<Fields | string> {
  const out: Fields = {}
  if (create) {
    const login = typeof b.login === 'string' ? normalizeLogin(b.login) : ''
    if (!LOGIN_RE.test(login)) return 'login-invalido'
    out.login = login
  }
  if (create || 'name' in b) {
    const name = cleanName(b.name)
    if (!name) return 'nome-invalido'
    out.name = name
  }
  if (create || 'setorKey' in b) {
    if (typeof b.setorKey !== 'string' || !(await setorExists(sql, b.setorKey))) return 'setor-invalido'
    out.setorKey = b.setorKey
  }
  if (create || 'papel' in b) {
    if (typeof b.papel !== 'string' || !PAPEIS.includes(b.papel)) return 'papel-invalido'
    out.papel = b.papel
  }
  for (const k of ['isAdmin', 'active'] as const) {
    if (k in b) {
      if (typeof b[k] !== 'boolean') return 'requisicao-invalida'
      out[k] = b[k]
    }
  }
  if (create) {
    if (typeof b.senha !== 'string' || b.senha.length < 8) return 'senha-curta'
    if (b.senha.length > MAX_PASSWORD) return 'senha-longa'
    out.senha = b.senha
  }
  return out
}

const knownUser = async (sql: SQL, id: string) => UUID_RE.test(id) && (await getUser(sql, id)) !== null

export const adminRoutes: Route[] = [
  {
    method: 'GET',
    pattern: '/auth/api/interno/diretorio',
    handler: async (_req, _url, _params, { sql }) => Response.json(await directory(sql)),
  },
  {
    method: 'GET',
    pattern: '/auth/api/admin/usuarios',
    handler: guarded(async (_req, _p, { sql }) => Response.json(await listUsers(sql))),
  },
  {
    method: 'POST',
    pattern: '/auth/api/admin/usuarios',
    handler: guarded(async (req, _p, { sql }) => {
      const b = await body(req)
      if (!b) return fail('requisicao-invalida', 400)
      const f = await userFields(sql, b, true)
      if (typeof f === 'string') return fail(f, 400)
      const user = await createUser(
        sql,
        { login: f.login!, name: f.name!, setorKey: f.setorKey!, papel: f.papel!, isAdmin: f.isAdmin === true },
        await Bun.password.hash(f.senha!),
      )
      return user ? Response.json(user, { status: 201 }) : fail('login-em-uso', 409)
    }),
  },
  {
    method: 'PATCH',
    pattern: '/auth/api/admin/usuarios/:id',
    handler: guarded(async (req, { id }, { sql }, callerId) => {
      if (!(await knownUser(sql, id!))) return fail('nao-encontrado', 404)
      const b = await body(req)
      if (!b) return fail('requisicao-invalida', 400)
      const f = await userFields(sql, b, false)
      if (typeof f === 'string') return fail(f, 400)
      if (id === callerId && (f.active === false || f.isAdmin === false)) return fail('nao-pode-si-mesmo', 400)
      await updateUser(sql, id!, f)
      if (f.active === false) await deleteUserSessions(sql, id!)
      return Response.json(await getUser(sql, id!))
    }),
  },
  {
    method: 'POST',
    pattern: '/auth/api/admin/usuarios/:id/senha',
    handler: guarded(async (req, { id }, { sql }) => {
      if (!(await knownUser(sql, id!))) return fail('nao-encontrado', 404)
      const b = await body(req)
      if (!b || typeof b.senha !== 'string') return fail('requisicao-invalida', 400)
      if (b.senha.length < 8) return fail('senha-curta', 400)
      if (b.senha.length > MAX_PASSWORD) return fail('senha-longa', 400)
      await setTemporaryPassword(sql, id!, await Bun.password.hash(b.senha))
      await deleteUserSessions(sql, id!)
      return new Response(null, { status: 204 })
    }),
  },
  {
    method: 'GET',
    pattern: '/auth/api/admin/setores',
    handler: guarded(async (_req, _p, { sql }) => Response.json(await listSetores(sql))),
  },
  {
    method: 'POST',
    pattern: '/auth/api/admin/setores',
    handler: guarded(async (req, _p, { sql }) => {
      const b = await body(req)
      if (!b) return fail('requisicao-invalida', 400)
      // A key ending in -editar would collide with the wiki-{setor}-editar group.
      if (typeof b.key !== 'string' || !KEY_RE.test(b.key) || ['geral', 'home'].includes(b.key) || b.key.endsWith('-editar'))
        return fail('chave-invalida', 400)
      const name = cleanName(b.name)
      if (!name) return fail('nome-invalido', 400)
      return (await createSetor(sql, b.key, name))
        ? Response.json({ key: b.key, name, users: 0 }, { status: 201 })
        : fail('chave-em-uso', 409)
    }),
  },
  {
    method: 'PATCH',
    pattern: '/auth/api/admin/setores/:key',
    handler: guarded(async (req, { key }, { sql }) => {
      const b = await body(req)
      if (!b) return fail('requisicao-invalida', 400)
      if ('key' in b) return fail('chave-invalida', 400)
      const name = cleanName(b.name)
      if (!name) return fail('nome-invalido', 400)
      const s = await renameSetor(sql, key!, name)
      return s ? Response.json(s) : fail('nao-encontrado', 404)
    }),
  },
  {
    method: 'DELETE',
    pattern: '/auth/api/admin/setores/:key',
    handler: guarded(async (_req, { key }, { sql }) => {
      if (key === 'ti') return fail('setor-protegido', 400)
      const r = await deleteSetor(sql, key!)
      if (r === 'inexistente') return fail('nao-encontrado', 404)
      return r === 'em-uso' ? fail('setor-em-uso', 409) : new Response(null, { status: 204 })
    }),
  },
]
