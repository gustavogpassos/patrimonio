import { expect, setDefaultTimeout } from 'bun:test'
import { useTestDatabase } from '../db/test-db'
import { createHandler } from '../index'

// argon2id is slow on small machines.
setDefaultTimeout(60_000)
const db = useTestDatabase()
const HASH = Bun.password.hash('senha-boa-1')
const T0 = 1_800_000_000
let now = T0
const handler = () => createHandler({ sql: db.sql(), now: () => now, log: () => {} })

const post = (path: string, body: unknown, cookie?: string) =>
  handler()(
    new Request(`http://x${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
  )
const get = (path: string, cookie?: string) =>
  handler()(new Request(`http://x${path}`, { headers: cookie ? { cookie } : {} }))

const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!

async function seed(login: string, opts: { must?: boolean; active?: boolean; setor?: string; papel?: string } = {}) {
  const hash = await HASH
  await db.sql()`DELETE FROM users WHERE login = ${login}`
  await db.sql()`INSERT INTO users (login, name, setor_key, papel, password_hash, must_change_password, active)
    VALUES (${login}, ${login}, ${opts.setor ?? 'financeiro'}, ${opts.papel ?? 'leitor'}, ${hash}, ${opts.must ?? false}, ${opts.active ?? true})`
}
const entrar = (login = 'maria', senha = 'senha-boa-1', next = '/wiki/') => post('/auth/api/entrar', { login, senha, next })
const login = async (l = 'maria') => cookieOf(await entrar(l))

db.test('entrar sets intranet_session and check returns identity', async () => {
  now = T0
  await seed('maria')
  const res = await entrar(' Maria ')
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ next: '/wiki/' })
  expect(res.headers.get('set-cookie')).toMatch(
    /^intranet_session=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=36000$/,
  )
  const check = await get('/auth/api/check', cookieOf(res))
  expect(check.status).toBe(200)
  expect(await check.text()).toBe('')
  expect(check.headers.get('X-User-Login')).toBe('maria')
  expect(check.headers.get('X-User-Groups')).toBe('chamados,wiki,wiki-financeiro')
})

db.test('check without a cookie or with a bogus one is 401', async () => {
  expect((await get('/auth/api/check')).status).toBe(401)
  expect((await get('/auth/api/check', 'intranet_session=nope')).status).toBe(401)
})

db.test('unknown login, wrong password and inactive user give the same 401', async () => {
  await seed('maria')
  await seed('inativo', { active: false })
  for (const [l, s] of [['ninguem', 'senha-boa-1'], ['maria', 'errada'], ['inativo', 'senha-boa-1']] as const) {
    const res = await entrar(l, s)
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'credenciais-invalidas' })
  }
})

db.test('5 wrong passwords lock for 15 min', async () => {
  now = T0
  await seed('maria')
  for (let i = 0; i < 5; i++) expect(await (await entrar('maria', 'errada')).json()).toEqual({ error: 'credenciais-invalidas' })
  const locked = await entrar()
  expect(locked.status).toBe(401)
  expect(await locked.json()).toEqual({ error: 'bloqueado' })
  // a wrong password while locked is still bloqueado and does not extend the lock
  expect(await (await entrar('maria', 'errada')).json()).toEqual({ error: 'bloqueado' })
  now = T0 + 899
  expect((await entrar()).status).toBe(401)
  now = T0 + 900
  expect((await entrar()).status).toBe(200)
  now = T0
})

db.test('parallel guesses cannot beat the 5-failure limit', async () => {
  now = T0
  await seed('maria')
  const errors = async (rs: Promise<Response>[]) =>
    Promise.all((await Promise.all(rs)).map(async (r) => (r.status === 200 ? 'ok' : ((await r.json()) as { error: string }).error)))
  const wrong = await errors(Array.from({ length: 8 }, () => entrar('maria', 'errada')))
  expect(wrong.filter((e) => e === 'credenciais-invalidas').length).toBe(5)
  expect(wrong.filter((e) => e === 'bloqueado').length).toBe(3)
  expect(await errors([entrar()])).toEqual(['bloqueado'])

  await seed('maria')
  const mixed = await errors([...Array.from({ length: 8 }, () => entrar('maria', 'errada')), entrar()])
  expect(mixed.filter((e) => e !== 'bloqueado').length).toBeLessThanOrEqual(5)
  expect(mixed.filter((e) => e === 'ok').length).toBeLessThanOrEqual(1)
  // a success must not have erased a lock set by the failures, and vice versa
  const [u] = await db.sql()`SELECT failed_logins, locked_until IS NOT NULL AS locked FROM users WHERE login = 'maria'`
  if (mixed.includes('ok')) expect(u.failed_logins).toBeLessThan(5)
  else expect(u.locked).toBe(true)
})

db.test('must_change_password: entrar points to trocar-senha and check is 401', async () => {
  now = T0
  await seed('maria', { must: true })
  const res = await entrar()
  expect(await res.json()).toEqual({ next: '/auth/trocar-senha?next=%2Fwiki%2F' })
  expect((await get('/auth/api/check', cookieOf(res))).status).toBe(401)
  expect((await get('/auth/api/eu', cookieOf(res))).status).toBe(401)
})

db.test('trocar-senha clears the flag and drops other sessions', async () => {
  now = T0
  await seed('maria', { must: true })
  const a = await login()
  const b = await login()
  const wrong = await post('/auth/api/trocar-senha', { atual: 'errada', nova: 'nova-senha-1' }, a)
  expect(await wrong.json()).toEqual({ error: 'senha-atual-incorreta' })
  const short = await post('/auth/api/trocar-senha', { atual: 'senha-boa-1', nova: 'curta' }, a)
  expect(await short.json()).toEqual({ error: 'senha-curta' })
  const same = await post('/auth/api/trocar-senha', { atual: 'senha-boa-1', nova: 'senha-boa-1' }, a)
  expect(await same.json()).toEqual({ error: 'senha-igual' })
  expect((await post('/auth/api/trocar-senha', { atual: 'senha-boa-1', nova: 'nova-senha-1' })).status).toBe(401)
  expect((await post('/auth/api/trocar-senha', { atual: 'senha-boa-1', nova: 'nova-senha-1' }, a)).status).toBe(204)
  expect((await get('/auth/api/check', a)).status).toBe(200)
  expect((await get('/auth/api/check', b)).status).toBe(401)
  expect((await entrar('maria', 'nova-senha-1')).status).toBe(200)
})

db.test('must-change session can trocar-senha and then /eu answers 200', async () => {
  now = T0
  await seed('maria', { must: true })
  const c = await login()
  expect((await get('/auth/api/eu', c)).status).toBe(401)
  expect((await post('/auth/api/trocar-senha', { atual: 'senha-boa-1', nova: 'nova-senha-1' }, c)).status).toBe(204)
  const eu = await get('/auth/api/eu', c)
  expect(eu.status).toBe(200)
  expect(((await eu.json()) as { login: string }).login).toBe('maria')
})

db.test('passwords over 256 chars: trocar-senha says senha-longa, login counts the attempt without a match', async () => {
  now = T0
  await seed('maria')
  const c = await login()
  const long = 'x'.repeat(257)
  const r = await post('/auth/api/trocar-senha', { atual: 'senha-boa-1', nova: long }, c)
  expect([r.status, await r.json()]).toEqual([400, { error: 'senha-longa' }])
  await seed('joana')
  for (let i = 0; i < 5; i++) {
    const res = await entrar('joana', long)
    expect([res.status, await res.json()]).toEqual([401, { error: 'credenciais-invalidas' }])
  }
  expect(await (await entrar('joana')).json()).toEqual({ error: 'bloqueado' })
})

db.test('idle and absolute expiry', async () => {
  await seed('maria')
  now = T0
  const c = await login()
  now = T0 + 3599
  expect((await get('/auth/api/check', c)).status).toBe(200)
  now = T0 + 3599 + 3599
  expect((await get('/auth/api/check', c)).status).toBe(200)
  now = T0 + 3599 + 3599 + 3600
  expect((await get('/auth/api/check', c)).status).toBe(401)
  expect((await db.sql()`SELECT 1 FROM sessions`).length).toBe(0)

  now = T0
  const d = await login()
  for (let t = 3000; t < 36000; t += 3000) {
    now = T0 + t
    expect((await get('/auth/api/check', d)).status).toBe(200)
  }
  now = T0 + 36000
  expect((await get('/auth/api/check', d)).status).toBe(401)
  now = T0
})

db.test('inactive user session stops working', async () => {
  now = T0
  await seed('maria')
  const c = await login()
  await db.sql()`UPDATE users SET active = false WHERE login = 'maria'`
  expect((await get('/auth/api/check', c)).status).toBe(401)
})

db.test('sair deletes the session and redirects', async () => {
  now = T0
  await seed('maria')
  const c = await login()
  const res = await post('/auth/api/sair', {}, c)
  expect(res.status).toBe(302)
  expect(res.headers.get('location')).toBe('/auth/entrar')
  expect(res.headers.get('set-cookie')).toContain('intranet_session=;')
  expect(res.headers.get('set-cookie')).toContain('Max-Age=0')
  expect((await get('/auth/api/check', c)).status).toBe(401)
  const anon = await post('/auth/api/sair', {})
  expect(anon.status).toBe(302)
})

db.test('eu lists apps for the user', async () => {
  now = T0
  await seed('maria')
  const res = await get('/auth/api/eu', await login())
  const body = (await res.json()) as { login: string; admin: boolean; apps: { key: string }[] }
  expect(body.login).toBe('maria')
  expect(body.admin).toBe(false)
  expect(body.apps.map((a) => a.key)).toEqual(['chamados', 'wiki'])
  expect((await get('/auth/api/eu')).status).toBe(401)
})

db.test('entrar rejects a malformed body', async () => {
  expect((await post('/auth/api/entrar', { login: 1 })).status).toBe(400)
})
