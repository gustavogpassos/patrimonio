import { describe, expect, test } from 'bun:test'
import { INVALID_KEY_TEXT, availableUsers, groupsForKey, validateNewKey } from './spacesLogic'

describe('groupsForKey', () => {
  test('derives read and edit groups', () => {
    expect(groupsForKey('compras')).toEqual({ readGroup: 'wiki-compras', editGroup: 'wiki-compras-editar' })
  })
})

describe('validateNewKey', () => {
  test('valid key: no error', () => {
    expect(validateNewKey('compras')).toBeNull()
  })
  test('invalid, reserved or empty key: exact message', () => {
    for (const k of ['', 'Compras', 'a b', 'home', 'espacos', 'x-editar']) {
      expect(validateNewKey(k)).toBe(INVALID_KEY_TEXT)
    }
    expect(INVALID_KEY_TEXT).toBe('Chave inválida.')
  })
})

describe('availableUsers', () => {
  test('drops users that are already members', () => {
    const users = [{ id: 'a' }, { id: 'b' }]
    expect(availableUsers(users, [{ userId: 'a' }])).toEqual([{ id: 'b' }])
    expect(availableUsers(users, [])).toEqual(users)
  })
})
