import { expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// The shell is copied verbatim into every app; this keeps the copies identical.
const apps = join(import.meta.dir, '../../..')
const copies = ['auth', 'patrimonio', 'chamados', 'wiki'].map((app) => join(apps, app, 'src/shell/Shell.tsx'))

test.skipIf(!copies.every((path) => existsSync(path)))('Shell.tsx is identical in every app', () => {
  const [first, ...rest] = copies.map((path) => readFileSync(path, 'utf8'))
  for (const text of rest) expect(text).toBe(first)
})
