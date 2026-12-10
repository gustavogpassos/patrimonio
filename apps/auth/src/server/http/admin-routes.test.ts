import { expect, setDefaultTimeout } from 'bun:test'
import { useTestDatabase } from '../db/test-db'
import { createHandler } from '../index'

// argon2id is slow on small machines.
setDefaultTimeout(60_000)
const db = useTestDatabase()
const HASH = Bun.password.hash('senha-boa-1')
const T0 = 1_800_000_000
const handler = () => createHandler({ sql: db.sql(), now: () => T0, log: () => {} })

const call = (method: string, path: string, body?: unknown, cookie?: string) =>
  handler()(
    new Request(`http://x${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  )
const A = '/auth/api/admin/usuarios'
const S = '/auth/api/admin/setores'

async function seed(login: string, opts: { admin?: boolean; setor?: string; must?: boolean } = {}) {
  await db.sql()`DELETE FROM users WHERE login = ${login}`
  const [u] = await db.sql()`INSERT INTO users (login, name, setor_key, papel, is_admin, password_hash, must_change_password)
    VALUES (${login}, ${login}, ${opts.setor ?? 'financeiro'}, 'leitor', ${opts.admin ?? false}, ${await HASH}, ${opts.must ?? false})
    RETURNING id`
  return u.id as string
}
async function session(login: string) {
  const res = await call('POST', '/auth/api/entrar', { login, senha: 'senha-boa-1' })
  return res.headers.get('set-cookie')!.split(';')[0]!
}
const newUser = { login: ' Ana.Silva ', name: 'Ana Silva', setorKey: 'financeiro', papel: 'leitor', isAdmin: false, senha: 'temporaria-1' }

db.test('no session is 401 and non-admin gets 403 on every admin route', async () => {
  await seed('comum')
  const cookie = await session('comum')
  const routes: [string, string, unknown?][] = [
    ['GET', A], ['POST', A, newUser], ['PATCH', `${A}/00000000-0000-0000-0000-000000000000`, { name: 'x' }],
    ['POST', `${A}/00000000-0000-0000-0000-000000000000/senha`, { senha: 'abcdefgh' }],
    ['GET', S], ['POST', S, { key: 'x1', name: 'X' }], ['PATCH', `${S}/ti`, { name: 'X' }], ['DELETE', `${S}/ti`],
  ]
  for (const [m, p, b] of routes) {
    const res = await call(m, p, b, cookie)
    expect([m, p, res.status, await res.json()]).toEqual([m, p, 403, { error: 'proibido' }])
    expect((await call(m, p, b)).status).toBe(401)
  }
})

db.test('create user normalizes login and forces password change', async () => {
  await db.sql()`DELETE FROM users WHERE login = 'ana.silva'`
  await seed('adm', { admin: true })
  const cookie = await session('adm')
  const res = await call('POST', A, newUser, cookie)
  expect(res.status).toBe(201)
  expect(await res.json()).toMatchObject({ login: 'ana.silva', mustChangePassword: true, active: true, isAdmin: false })
  const dup = await call('POST', A, newUser, cookie)
  expect(dup.status).toBe(409)
  expect(await dup.json()).toEqual({ error: 'login-em-uso' })
  for (const [patch, code] of [
    [{ login: 'a' }, 'login-invalido'], [{ login: 'x y' }, 'login-invalido'], [{ setorKey: 'nada' }, 'setor-invalido'],
    [{ papel: 'chefe' }, 'papel-invalido'], [{ senha: 'curta' }, 'senha-curta'], [{ senha: 'x'.repeat(257) }, 'senha-longa'],
  ] as const) {
    const bad = await call('POST', A, { ...newUser, login: 'outra', ...patch }, cookie)
    expect([bad.status, await bad.json()]).toEqual([400, { error: code }])
  }
  const list = (await (await call('GET', A, undefined, cookie)).json()) as Record<string, unknown>[]
  expect(Object.keys(list[0]!).sort()).toEqual(['active', 'id', 'isAdmin', 'login', 'mustChangePassword', 'name', 'papel', 'setorKey'])
})

db.test('deactivate drops sessions immediately; reactivate clears the lock', async () => {
  const adm = await seed('adm', { admin: true })
  const ana = await seed('ana')
  const cookie = await session('adm')
  const anaCookie = await session('ana')
  expect((await call('GET', '/auth/api/check', undefined, anaCookie)).status).toBe(200)
  const res = await call('PATCH', `${A}/${ana}`, { active: false }, cookie)
  expect(await res.json()).toMatchObject({ active: false })
  expect((await call('GET', '/auth/api/check', undefined, anaCookie)).status).toBe(401)
  await db.sql()`UPDATE users SET failed_logins = 3, locked_until = now() + interval '1 hour' WHERE id = ${ana}`
  await call('PATCH', `${A}/${ana}`, { active: true, name: 'Ana' }, cookie)
  const [row] = await db.sql()`SELECT failed_logins, locked_until, name FROM users WHERE id = ${ana}`
  expect(row).toEqual({ failed_logins: 0, locked_until: null, name: 'Ana' })
  expect((await call('PATCH', `${A}/${adm}x`, { name: 'x' }, cookie)).status).toBe(404)
  expect((await call('PATCH', `${A}/${ana}`, { papel: 'chefe' }, cookie)).status).toBe(400)
})

db.test('reset password sets temporary password, drops sessions and clears the lock', async () => {
  await seed('adm', { admin: true })
  const ana = await seed('ana')
  const cookie = await session('adm')
  const anaCookie = await session('ana')
  await db.sql()`UPDATE users SET failed_logins = 2, locked_until = now() + interval '1 hour' WHERE id = ${ana}`
  const res = await call('POST', `${A}/${ana}/senha`, { senha: 'nova-temp-99' }, cookie)
  expect(res.status).toBe(204)
  expect((await call('GET', '/auth/api/check', undefined, anaCookie)).status).toBe(401)
  const entrar = await call('POST', '/auth/api/entrar', { login: 'ana', senha: 'nova-temp-99', next: '/' })
  expect(entrar.status).toBe(200)
  expect(((await entrar.json()) as { next: string }).next).toStartWith('/auth/trocar-senha')
  expect((await call('POST', `${A}/${ana}/senha`, { senha: 'curta' }, cookie)).status).toBe(400)
  const longo = await call('POST', `${A}/${ana}/senha`, { senha: 'x'.repeat(257) }, cookie)
  expect([longo.status, await longo.json()]).toEqual([400, { error: 'senha-longa' }])
})

db.test('admin cannot deactivate or demote self', async () => {
  const adm = await seed('adm', { admin: true })
  const cookie = await session('adm')
  for (const patch of [{ active: false }, { isAdmin: false }]) {
    const res = await call('PATCH', `${A}/${adm}`, patch, cookie)
    expect([res.status, await res.json()]).toEqual([400, { error: 'nao-pode-si-mesmo' }])
  }
  expect((await call('PATCH', `${A}/${adm}`, { name: 'Novo Nome' }, cookie)).status).toBe(200)
})

db.test('setores: create, rename, delete rules', async () => {
  await db.sql()`DELETE FROM users WHERE login = 'u-enf'`
  await db.sql()`DELETE FROM setores WHERE key IN ('enfermagem', 'uti')`
  await seed('adm', { admin: true })
  const cookie = await session('adm')
  const created = await call('POST', S, { key: 'enfermagem', name: 'Enfermagem' }, cookie)
  expect([created.status, await created.json()]).toEqual([201, { key: 'enfermagem', name: 'Enfermagem', users: 0 }])
  for (const key of ['geral', 'home', 'A', '1x', 'geral-editar', 'xx-editar']) {
    const res = await call('POST', S, { key, name: 'X' }, cookie)
    expect([res.status, await res.json()]).toEqual([400, { error: 'chave-invalida' }])
  }
  expect((await call('POST', S, { key: 'enfermagem', name: 'X' }, cookie)).status).toBe(409)
  const ren = await call('PATCH', `${S}/enfermagem`, { name: 'Enfermagem Geral' }, cookie)
  expect(await ren.json()).toEqual({ key: 'enfermagem', name: 'Enfermagem Geral' })
  const rekey = await call('PATCH', `${S}/enfermagem`, { key: 'outra', name: 'X' }, cookie)
  expect([rekey.status, await rekey.json()]).toEqual([400, { error: 'chave-invalida' }])
  expect((await call('PATCH', `${S}/nada`, { name: 'X' }, cookie)).status).toBe(404)

  const ti = await call('DELETE', `${S}/ti`, undefined, cookie)
  expect([ti.status, await ti.json()]).toEqual([400, { error: 'setor-protegido' }])
  await seed('u-enf', { setor: 'enfermagem' })
  const used = await call('DELETE', `${S}/enfermagem`, undefined, cookie)
  expect([used.status, await used.json()]).toEqual([409, { error: 'setor-em-uso' }])
  const list = (await (await call('GET', S, undefined, cookie)).json()) as { key: string; users: number }[]
  expect(list.find((s) => s.key === 'enfermagem')!.users).toBe(1)
  await db.sql()`DELETE FROM users WHERE login = 'u-enf'`
  expect((await call('DELETE', `${S}/enfermagem`, undefined, cookie)).status).toBe(204)
  expect((await call('DELETE', `${S}/enfermagem`, undefined, cookie)).status).toBe(404)
})

db.test('new setor shows up in TI groups', async () => {
  await db.sql()`DELETE FROM setores WHERE key = 'radiologia'`
  await seed('adm', { admin: true })
  await seed('ti-user', { setor: 'ti' })
  const cookie = await session('adm')
  await call('POST', S, { key: 'radiologia', name: 'Radiologia' }, cookie)
  const check = await call('GET', '/auth/api/check', undefined, await session('ti-user'))
  expect(check.headers.get('X-User-Groups')!.split(',')).toContain('wiki-radiologia')
})

db.test('diretorio lists users without password data', async () => {
  await seed('zeca')
  await db.sql()`UPDATE users SET active = false WHERE login = 'zeca'`
  const res = await call('GET', '/auth/api/interno/diretorio')
  expect(res.status).toBe(200)
  const list = (await res.json()) as { login: string; name: string; active: boolean }[]
  for (const item of list) expect(Object.keys(item).sort()).toEqual(['active', 'id', 'login', 'name'])
  expect(list.find((u) => u.login === 'zeca')!.active).toBe(false)
  const names = list.map((u) => u.name)
  expect(names.indexOf('adm')).toBeLessThan(names.indexOf('zeca'))
})
