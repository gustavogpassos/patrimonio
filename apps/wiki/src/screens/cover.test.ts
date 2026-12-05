import { describe, expect, test } from 'bun:test'
import { coverRedirect, MISSING_TEXT } from './coverRedirect'

describe('coverRedirect', () => {
  test('missing: exact text and the redirect path', () => {
    expect(coverRedirect({ kind: 'missing', redirect: '/wiki/financeiro' })).toEqual({
      action: 'redirect',
      to: '/wiki/financeiro',
      toast: 'Esta página não está neste endereço. Ela pode ter sido movida ou apagada.',
    })
    expect(MISSING_TEXT).toBe('Esta página não está neste endereço. Ela pode ter sido movida ou apagada.')
  })

  test('folder: expands folderId, no toast', () => {
    const r = coverRedirect({ kind: 'folder', spaceKey: 'financeiro', folderId: 'f1' })
    expect(r).toEqual({ action: 'cover', spaceKey: 'financeiro', expandFolderId: 'f1' })
    expect('toast' in r).toBe(false)
  })

  test('space: cover without expansion, no toast', () => {
    const r = coverRedirect({ kind: 'space', spaceKey: 'home' })
    expect(r).toEqual({ action: 'cover', spaceKey: 'home', expandFolderId: null })
    expect('toast' in r).toBe(false)
  })

  test('page: navigates to the page', () => {
    expect(coverRedirect({ kind: 'page', pageId: 'p1' })).toEqual({ action: 'page', pageId: 'p1' })
  })
})
