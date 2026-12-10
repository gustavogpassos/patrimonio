import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createCipheriv, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'

const TEST_SESSION_SECRET = Buffer.from(new Uint8Array(32).fill(7)).toString(
  'base64',
)

// Seals an arbitrary payload the way any app holding SESSION_SECRET could.
function sealRaw(payload: Record<string, unknown>): string {
  const iv = randomBytes(12)
  const key = Buffer.from(TEST_SESSION_SECRET, 'base64')
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const enc = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()])
  return Buffer.concat([iv, enc, cipher.getAuthTag()]).toString('base64url')
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (typeof addr !== 'object' || !addr) {
        server.close()
        reject(new Error('could not bind ephemeral port'))
        return
      }
      const { port } = addr
      server.close((err) => {
        if (err) reject(err)
        else resolve(port)
      })
    })
    server.on('error', reject)
  })
}

async function waitForStdout(
  stream: ReadableStream<Uint8Array>,
  needle: string,
  timeoutMs: number,
): Promise<boolean> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    const { value, done } = await reader.read()
    if (value) buffer += decoder.decode(value)
    if (buffer.includes(needle)) {
      reader.releaseLock()
      return true
    }
    if (done) break
  }

  reader.releaseLock()
  return buffer.includes(needle)
}

describe('base path /patrimonio', () => {
  let port: number
  let proc: ReturnType<typeof Bun.spawn>
  let dbDir: string

  beforeAll(async () => {
    port = await freePort()
    const dataRoot = join(process.cwd(), 'data', 'test-tmp')
    mkdirSync(dataRoot, { recursive: true })
    dbDir = mkdtempSync(join(dataRoot, 'base-path-'))
    const dbPath = join(dbDir, 'patrimonio.db')

    proc = Bun.spawn(['bun', 'src/server/index.ts'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: String(port),
        PATRIMONIO_DB: dbPath,
        SESSION_SECRET: TEST_SESSION_SECRET,
      },
      stdout: 'pipe',
      stderr: 'pipe',
    })

    const ready = await waitForStdout(proc.stdout, 'Patrimônio ouvindo', 20_000)
    if (!ready) {
      const err = await new Response(proc.stderr).text()
      throw new Error(`server did not start: ${err}`)
    }
  }, 30_000)

  afterAll(async () => {
    if (proc) {
      proc.kill()
      await proc.exited
    }
    if (dbDir) {
      rmSync(dbDir, { recursive: true, force: true })
    }
  })

  test('GET /patrimonio/api/dashboard without identity headers returns 401', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/patrimonio/api/dashboard`)
    expect(res.status).toBe(401)
    expect(await res.text()).toBe('Não autorizado.')
  })

  test('GET /patrimonio/api/dashboard with identity headers returns 200', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/patrimonio/api/dashboard`, {
      headers: { 'X-User-Id': 'u1', 'X-User-Login': 'joao', 'X-User-Groups': 'patrimonio,wiki' },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { activeCount?: unknown }
    expect(typeof body.activeCount).toBe('number')
  })

  test('identity without the patrimonio group returns 403', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/patrimonio/api/dashboard`, {
      headers: { 'X-User-Id': 'u1', 'X-User-Groups': 'wiki' },
    })
    expect(res.status).toBe(403)
    expect(await res.text()).toBe('Sem acesso.')
  })

  test('GET /patrimonio/api/health is open; other methods are not', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/patrimonio/api/health`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({})
    const post = await fetch(`http://127.0.0.1:${port}/patrimonio/api/health`, { method: 'POST' })
    expect(post.status).toBe(401)
  })

  test('equipment lookup token reads GET /api/equipment and nothing else', async () => {
    const exp = Math.floor(Date.now() / 1000) + 60
    const auth = { Authorization: `Bearer ${sealRaw({ aud: 'patrimonio-equipment', sub: 's', exp })}` }
    const base = `http://127.0.0.1:${port}/patrimonio/api`

    const list = await fetch(`${base}/equipment?q=x&page=1&pageSize=8`, { headers: auth })
    expect(list.status).toBe(200)
    expect(Array.isArray(((await list.json()) as { items?: unknown }).items)).toBe(true)

    for (const [method, path] of [
      ['POST', '/equipment'],
      ['GET', '/dashboard'],
      ['GET', '/equipment/next-asset-tag'],
      ['GET', '/backup'],
    ] as const) {
      const res = await fetch(`${base}${path}`, { method, headers: auth })
      expect(res.status).toBe(401)
    }

    const expired = sealRaw({ aud: 'patrimonio-equipment', sub: 's', exp: exp - 120 })
    const late = await fetch(`${base}/equipment`, { headers: { Authorization: `Bearer ${expired}` } })
    expect(late.status).toBe(401)
  })

  test('GET /api/dashboard without prefix returns 404', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/dashboard`)
    expect(res.status).toBe(404)
  })
})