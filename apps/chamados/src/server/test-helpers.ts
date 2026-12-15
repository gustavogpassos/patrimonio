import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'

export function freePort(): Promise<number> {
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

export async function waitForStdout(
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

// What nginx forwards after the auth service accepted the session.
export function authHeaders(
  groups: string[],
  id: string,
  name = id,
): Record<string, string> {
  return {
    'X-User-Id': id,
    'X-User-Login': id,
    'X-User-Name': encodeURIComponent(name),
    'X-User-Groups': groups.join(','),
  }
}

// Spawns the chamados server on SQLite in a temp dir; `env` is merged over the process env.
export async function startChamados(env: Record<string, string>) {
  const port = await freePort()
  const dataRoot = join(process.cwd(), 'data', 'test-tmp')
  mkdirSync(dataRoot, { recursive: true })
  const dbDir = mkdtempSync(join(dataRoot, 'chamados-'))
  const { DATABASE_URL: _db, ...baseEnv } = process.env
  const proc = Bun.spawn(['bun', 'src/server/index.ts'], {
    cwd: process.cwd(),
    env: {
      ...baseEnv,
      PORT: String(port),
      CHAMADOS_DB: join(dbDir, 'chamados.db'),
      ...env,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const ready = await waitForStdout(proc.stdout, 'Chamados ouvindo', 20_000)
  if (!ready) {
    proc.kill()
    const err = await new Response(proc.stderr).text()
    rmSync(dbDir, { recursive: true, force: true })
    throw new Error(`server did not start: ${err}`)
  }
  return {
    port,
    dbPath: join(dbDir, 'chamados.db'),
    base: `http://127.0.0.1:${port}/chamados`,
    async stop() {
      proc.kill()
      await proc.exited
      rmSync(dbDir, { recursive: true, force: true })
    },
  }
}
