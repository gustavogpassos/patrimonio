import { expect, test } from 'bun:test'
import { appsFor, groupsFor } from './groups'

const keys = ['almoxarifado', 'financeiro', 'ti', 'enfermagem']

test('almoxarifado leitor', () =>
  expect(groupsFor({ setorKey: 'almoxarifado', papel: 'leitor', isAdmin: false }, keys))
    .toEqual(['chamados', 'wiki', 'wiki-almoxarifado']))
test('financeiro editor', () =>
  expect(groupsFor({ setorKey: 'financeiro', papel: 'editor', isAdmin: false }, keys))
    .toEqual(['chamados', 'wiki', 'wiki-financeiro', 'wiki-financeiro-editar']))
test('ti leitor reads every setor space, opens patrimonio, attends chamados', () =>
  expect(groupsFor({ setorKey: 'ti', papel: 'leitor', isAdmin: false }, keys)).toEqual([
    'chamados', 'chamados-atender', 'patrimonio', 'wiki',
    'wiki-almoxarifado', 'wiki-enfermagem', 'wiki-financeiro', 'wiki-ti']))
test('ti editor also gets wiki-ti-editar and wiki-geral-editar', () => {
  const g = groupsFor({ setorKey: 'ti', papel: 'editor', isAdmin: false }, keys)
  expect(g).toContain('wiki-ti-editar')
  expect(g).toContain('wiki-geral-editar')
})
test('new setor works with no extra rule', () =>
  expect(groupsFor({ setorKey: 'enfermagem', papel: 'editor', isAdmin: false }, keys))
    .toEqual(['chamados', 'wiki', 'wiki-enfermagem', 'wiki-enfermagem-editar']))
test('admin adds only intranet-admin', () =>
  expect(groupsFor({ setorKey: 'almoxarifado', papel: 'leitor', isAdmin: true }, keys))
    .toEqual(['chamados', 'intranet-admin', 'wiki', 'wiki-almoxarifado']))
test('appsFor', () => {
  expect(appsFor(['chamados', 'wiki']).map((a) => a.key)).toEqual(['chamados', 'wiki'])
  expect(appsFor(['patrimonio', 'chamados', 'wiki', 'intranet-admin']).map((a) => a.key))
    .toEqual(['patrimonio', 'chamados', 'wiki', 'admin'])
})
test('appsFor urls and names', () =>
  expect(appsFor(['patrimonio', 'chamados', 'wiki', 'intranet-admin'])).toEqual([
    { key: 'patrimonio', name: 'Patrimônio', url: '/patrimonio/' },
    { key: 'chamados', name: 'Chamados', url: '/chamados/' },
    { key: 'wiki', name: 'Wiki', url: '/wiki/' },
    { key: 'admin', name: 'Administração', url: '/auth/admin' },
  ]))
