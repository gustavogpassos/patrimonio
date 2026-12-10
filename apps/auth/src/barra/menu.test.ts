import { expect, test } from 'bun:test'
import { initials, menuApps } from './menu'

const wiki = { key: 'wiki', name: 'Wiki', url: '/wiki/' } as const
const chamados = { key: 'chamados', name: 'Chamados', url: '/chamados/' } as const

test('initials', () => {
  expect(initials('Gustavo Passos')).toBe('GP')
  expect(initials('maria')).toBe('M')
  expect(initials('  Ana  Maria  da  Silva ')).toBe('AS')
  expect(initials('')).toBe('')
})

test('menuApps marks the current app', () =>
  expect(menuApps([wiki, chamados], 'wiki').map((a) => a.current)).toEqual([true, false]))

test('menuApps with no current app marks none', () =>
  expect(menuApps([wiki], null).map((a) => a.current)).toEqual([false]))
