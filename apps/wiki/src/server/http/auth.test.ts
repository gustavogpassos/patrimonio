import { createCipheriv, createSign, generateKeyPairSync, randomBytes } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { call, cookieFor, CSP, ENV, expectSecurityHeaders, makeHandler, NOW } from './test-helpers'

const headersOk = (res: Response) =>
  expect(expectSecurityHeaders(res)).toEqual({
    cache: 'private, no-store',
    nosniff: 'nosniff',
    referrer: 'same-origin',
    frame: 'DENY',
    csp: CSP,
  })

const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
const IDP_KEY = generateKeyPairSync('rsa', { modulusLength: 2048 })
const JWKS_URL = `${ENV.AUTHENTIK_ISSUER}jwks/`

// id_token as Authentik signs it: RS256 with kid, iss = issuer, aud = client_id.
function jwt(claims: Record<string, unknown>) {
  const data = `${enc({ alg: 'RS256', kid: 'idp' })}.${enc({ iss: ENV.AUTHENTIK_ISSUER, aud: 'wiki', exp: NOW + 300, ...claims })}`
  return `${data}.${createSign('RSA-SHA256').update(data).sign(IDP_KEY.privateKey).toString('base64url')}`
}

// Serves the JWKS; every other URL is the token endpoint.
function idp(tokenEndpoint: (url: string, init?: RequestInit) => Promise<Response>) {
  return (async (url: string | URL | Request, init?: RequestInit) =>
    String(url) === JWKS_URL
      ? Response.json({ keys: [{ ...IDP_KEY.publicKey.export({ format: 'jwk' }), kid: 'idp', use: 'sig' }] })
      : tokenEndpoint(String(url), init)) as typeof fetch
}

describe('middleware', () => {
  const h = makeHandler()

  test('sem cookie: 401 com cabecalhos de seguranca', async () => {
    const res = await call(h, 'GET', '/wiki/api/spaces')
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'nao-autenticado' })
    headersOk(res)
  })

  test('cookie sem o grupo wiki: 401', async () => {
    const res = await call(h, 'GET', '/wiki/api/spaces', { cookie: cookieFor(['wiki-almoxarifado']) })
    expect(res.status).toBe(401)
  })

  test('cookie lixo: 401', async () => {
    const res = await call(h, 'GET', '/wiki/api/session', { cookie: 'wiki_session=abc' })
    expect(res.status).toBe(401)
  })

  test('token com aud chamados: 401', async () => {
    const iv = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', Buffer.from(process.env.SESSION_SECRET!, 'base64'), iv)
    const payload = JSON.stringify({ aud: 'chamados', sub: 'u', email: 'e', name: 'n', groups: ['wiki'], exp: NOW + 900 })
    const enc = Buffer.concat([c.update(payload, 'utf8'), c.final()])
    const token = Buffer.concat([iv, enc, c.getAuthTag()]).toString('base64url')
    const res = await call(h, 'GET', '/wiki/api/session', { cookie: `wiki_session=${token}` })
    expect(res.status).toBe(401)
  })

  test('rota desconhecida e metodo errado: 404 com cabecalhos', async () => {
    for (const [m, p] of [['GET', '/wiki/api/nada'], ['DELETE', '/wiki/api/session']] as const) {
      const res = await call(h, m, p, { cookie: cookieFor(['wiki']) })
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'nao-encontrado' })
      headersOk(res)
    }
  })

  test('GET /session', async () => {
    const res = await call(h, 'GET', '/wiki/api/session', { cookie: cookieFor(['wiki']) })
    expect(await res.json()).toEqual({ sub: 'u1', email: 'u1@x.test', name: 'Nome u1', root: false })
    const root = await call(h, 'GET', '/wiki/api/session', { cookie: cookieFor(['wiki', 'wiki-geral-editar']) })
    expect((await root.json()).root).toBe(true)
  })

  test('erro inesperado: 500 {} sem detalhes', async () => {
    const boom = { async then() { throw new Error('SELECT secret') } } as never
    const sql = (() => boom) as never
    const res = await call(makeHandler(sql), 'GET', '/wiki/api/spaces', { cookie: cookieFor(['wiki']) })
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({})
    headersOk(res)
  })

  test('log tem so metodo, modelo da rota e status', async () => {
    const lines: string[] = []
    const { createHandler } = await import('../index')
    const hh = createHandler({ sql: {} as never, env: ENV, now: () => NOW, log: (l) => lines.push(l) })
    await call(hh, 'GET', '/wiki/api/session?q=segredo', { cookie: cookieFor(['wiki']) })
    await call(hh, 'GET', '/wiki/api/zzz-segredo')
    expect(lines).toEqual(['GET /wiki/api/session 200', 'GET unmatched 404'])
  })
})

describe('auth', () => {
  const h = makeHandler()

  test('login: 3 cookies auxiliares e redirect ao Authentik', async () => {
    const res = await call(h, 'GET', '/wiki/api/auth/login?next=/home')
    expect(res.status).toBe(302)
    const loc = new URL(res.headers.get('location')!)
    expect(loc.origin).toBe('http://10.0.0.5')
    expect(loc.pathname).toBe('/authentik/application/o/authorize/')
    expect(loc.searchParams.get('redirect_uri')).toBe('http://10.0.0.5/wiki/api/auth/callback')
    expect(loc.searchParams.get('client_id')).toBe('wiki')
    const cookies = res.headers.getSetCookie()
    expect(cookies).toHaveLength(3)
    for (const c of cookies) {
      expect(c).toContain('Max-Age=300')
      expect(c).toContain('Path=/wiki')
    }
    expect(cookies.find((c) => c.startsWith('wiki_next='))).toStartWith('wiki_next=/home;')
    expect(cookies.find((c) => c.startsWith('wiki_state='))!.split(';')[0]!.split('=')[1]).toBe(loc.searchParams.get('state')!)
    headersOk(res)
  })

  test('login recusa next //evil', async () => {
    const res = await call(h, 'GET', '/wiki/api/auth/login?next=//evil')
    const next = res.headers.getSetCookie().find((c) => c.startsWith('wiki_next='))!
    expect(next).toStartWith('wiki_next=/;')
  })

  const aux = 'wiki_state=S1; wiki_pkce=V1; wiki_next=/home'

  test('callback com state errado ou sem cookie: 401', async () => {
    for (const [url, cookie] of [
      ['/wiki/api/auth/callback?code=c&state=OUTRO', aux],
      ['/wiki/api/auth/callback?code=c&state=S1', undefined],
      ['/wiki/api/auth/callback?code=c&state=S1', 'wiki_state=S1'],
      ['/wiki/api/auth/callback?state=S1', aux],
    ] as const) {
      const res = await call(h, 'GET', url, { cookie })
      expect(res.status).toBe(401)
      expect(await res.json()).toEqual({ error: 'nao-autenticado' })
    }
  })

  test('callback: falha do token endpoint ou sem id_token: 401', async () => {
    const bad = [
      async () => new Response('x', { status: 500 }),
      async () => Response.json({}),
      async () => { throw new Error('rede') },
    ]
    for (const f of bad) {
      const res = await call(makeHandler({} as never, f as never), 'GET', '/wiki/api/auth/callback?code=c&state=S1', { cookie: aux })
      expect(res.status).toBe(401)
    }
  })

  test('callback com id_token sem assinatura valida ou de outro cliente: 401 sem sessao', async () => {
    const unsigned = `${enc({ alg: 'none' })}.${enc({ iss: ENV.AUTHENTIK_ISSUER, aud: 'wiki', exp: NOW + 300, sub: 's1', groups: ['wiki', 'wiki-geral-editar'] })}.`
    for (const idToken of [unsigned, jwt({ sub: 's1', groups: ['wiki'], aud: 'chamados' }), jwt({ sub: 's1', groups: ['wiki'], exp: NOW })]) {
      const f = idp(async () => Response.json({ id_token: idToken }))
      const res = await call(makeHandler({} as never, f), 'GET', '/wiki/api/auth/callback?code=c&state=S1', { cookie: aux })
      expect(res.status).toBe(401)
      expect(res.headers.getSetCookie().some((c) => c.startsWith('wiki_session='))).toBe(false)
    }
  })

  test('callback com sucesso sela sessao e redireciona', async () => {
    let seen: { url: string; body: URLSearchParams } | undefined
    const f = idp(async (url, init) => {
      seen = { url, body: init!.body as URLSearchParams }
      return Response.json({ id_token: jwt({ sub: 's1', email: 'a@b.c', name: 'Ana', groups: ['wiki'] }) })
    })
    const hh = makeHandler({} as never, f)
    const res = await call(hh, 'GET', '/wiki/api/auth/callback?code=CODE&state=S1', { cookie: aux })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/wiki/home')
    expect(seen!.url).toBe('http://authentik:9000/authentik/application/o/token/')
    expect(Object.fromEntries(seen!.body)).toEqual({
      grant_type: 'authorization_code',
      code: 'CODE',
      redirect_uri: 'http://10.0.0.5/wiki/api/auth/callback',
      client_id: 'wiki',
      client_secret: 'oidc-secret',
      code_verifier: 'V1',
    })
    const cookies = res.headers.getSetCookie()
    const session = cookies.find((c) => c.startsWith('wiki_session='))!
    expect(session).toContain('HttpOnly')
    expect(session).toContain('Max-Age=900')
    expect(cookies.filter((c) => c.includes('Max-Age=0'))).toHaveLength(3)
    // a sessao selada abre
    const me = await call(hh, 'GET', '/wiki/api/session', { cookie: session.split(';')[0] })
    expect((await me.json()).name).toBe('Ana')
  })

  test('callback redireciona para /wiki + next', async () => {
    const f = idp(async () => Response.json({ id_token: jwt({ sub: 's1', groups: ['wiki'] }) }))
    const res = await call(makeHandler({} as never, f), 'GET', '/wiki/api/auth/callback?code=c&state=S1', {
      cookie: 'wiki_state=S1; wiki_pkce=V1; wiki_next=/geral/guia',
    })
    expect(res.headers.get('location')).toBe('/wiki/geral/guia')
  })

  test('logout: 13 cookies e 302 para o fluxo de invalidacao; GET e 404', async () => {
    const res = await call(h, 'POST', '/wiki/api/auth/logout')
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/authentik/if/flow/default-invalidation-flow/')
    expect(res.headers.getSetCookie()).toHaveLength(13)
    headersOk(res)
    const get = await call(h, 'GET', '/wiki/api/auth/logout')
    expect(get.status).toBe(404)
  })
})
