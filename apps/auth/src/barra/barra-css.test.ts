import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AppLink } from '../server/groups'

const css = readFileSync(join(import.meta.dir, '../../public/barra.css'), 'utf8')

// Every app key must be listed here; the Record type makes a missing one a type error.
const APP_KEYS: Record<AppLink['key'], true> = { patrimonio: true, chamados: true, wiki: true, admin: true }

test('every app has its accent on the bar and on its tile in the apps menu', () => {
  for (const key of Object.keys(APP_KEYS)) {
    expect(css).toContain(`:host([app='${key}'])`)
    expect(css).toContain(`.app-${key} {`)
  }
})
