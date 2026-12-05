// Must stay identical in apps/wiki, apps/chamados and apps/patrimonio.
import { describe, expect, test } from 'bun:test'
import { createSign, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { verifyIdToken } from './session'

const ISSUER = 'http://authentik:9000/authentik/application/o/app/'
const NOW = 1_700_000_000
const good = generateKeyPairSync('rsa', { modulusLength: 2048 })
const other = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...good.publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' }

let jwksCalls = 0
const fakeFetch = (async (url: string | URL | Request) => {
  if (String(url) !== `${ISSUER}jwks/`) return new Response('no', { status: 404 })
  jwksCalls++
  return Response.json({ keys: [{ kty: 'RSA', kid: 'enc1', use: 'enc', n: 'x', e: 'AQAB' }, jwk] })
}) as typeof fetch

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')

function sign(
  claims: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'RS256', kid: 'k1', typ: 'JWT' },
  key: KeyObject = good.privateKey,
): string {
  const data = `${b64(header)}.${b64(claims)}`
  return `${data}.${createSign('RSA-SHA256').update(data).sign(key).toString('base64url')}`
}

const claims = { iss: ISSUER, aud: 'app', sub: 's1', exp: NOW + 300, groups: ['g'] }
const opts = { issuer: ISSUER, clientId: 'app', now: NOW, fetch: fakeFetch }

describe('verifyIdToken', () => {
  test('accepts a token signed by the provider key and caches the JWKS', async () => {
    const before = jwksCalls
    expect(await verifyIdToken(sign(claims), opts)).toBe(true)
    expect(await verifyIdToken(sign(claims), opts)).toBe(true)
    expect(jwksCalls - before).toBeLessThanOrEqual(1)
  })

  test('issuer trailing slash does not matter; aud may be an array', async () => {
    expect(await verifyIdToken(sign(claims), { ...opts, issuer: ISSUER.slice(0, -1) })).toBe(true)
    expect(await verifyIdToken(sign({ ...claims, iss: ISSUER.slice(0, -1) }), opts)).toBe(true)
    expect(await verifyIdToken(sign({ ...claims, aud: ['x', 'app'] }), opts)).toBe(true)
  })

  test('rejects wrong iss, aud or exp', async () => {
    const bad = [
      { ...claims, iss: 'http://evil/application/o/app/' },
      { ...claims, iss: undefined },
      { ...claims, aud: 'chamados' },
      { ...claims, aud: ['x'] },
      { ...claims, aud: undefined },
      { ...claims, exp: NOW },
      { ...claims, exp: undefined },
    ]
    for (const c of bad) expect(await verifyIdToken(sign(c), opts)).toBe(false)
  })

  test('rejects unsigned, foreign-key, tampered and malformed tokens', async () => {
    const unsigned = `${b64({ alg: 'none' })}.${b64(claims)}.`
    const hs = sign(claims, { alg: 'HS256', kid: 'k1' })
    const foreign = sign(claims, undefined, other.privateKey)
    const [h, , s] = sign(claims).split('.')
    const tampered = `${h}.${b64({ ...claims, groups: ['wiki-geral-editar'] })}.${s}`
    const noKid = sign(claims, { alg: 'RS256' })
    const encKid = sign(claims, { alg: 'RS256', kid: 'enc1' })
    const unknownKid = sign(claims, { alg: 'RS256', kid: 'k9' })
    for (const t of [unsigned, hs, foreign, tampered, noKid, encKid, unknownKid, 'garbage', 'a.b', `${sign(claims)}.x`]) {
      expect(await verifyIdToken(t, opts)).toBe(false)
    }
  })

  test('rejects when the JWKS cannot be fetched', async () => {
    const down = (async () => {
      throw new Error('rede')
    }) as unknown as typeof fetch
    const issuer = 'http://authentik:9000/authentik/application/o/other/'
    expect(await verifyIdToken(sign({ ...claims, iss: issuer }), { ...opts, issuer, fetch: down })).toBe(false)
    const notFound = { ...opts, issuer, fetch: fakeFetch }
    expect(await verifyIdToken(sign({ ...claims, iss: issuer }), notFound)).toBe(false)
  })
})
