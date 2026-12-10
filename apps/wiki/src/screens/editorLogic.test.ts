import { describe, expect, test } from 'bun:test'
import { canUpload, discardNeedsConfirm, moveDestinations, moveNeedsConfirm } from './editorLogic'

const snap = { title: 'A', pageType: 'tutorial', html: '<p>x</p>' }

describe('discardNeedsConfirm', () => {
  test('identical: no confirmation', () => {
    expect(discardNeedsConfirm(snap, { ...snap })).toBe(false)
  })
  test('title, type or html differ: confirmation', () => {
    expect(discardNeedsConfirm(snap, { ...snap, title: 'B' })).toBe(true)
    expect(discardNeedsConfirm(snap, { ...snap, pageType: 'referencia' })).toBe(true)
    expect(discardNeedsConfirm(snap, { ...snap, html: '<p>y</p>' })).toBe(true)
  })
})

describe('moveNeedsConfirm', () => {
  test('only when the space changes', () => {
    expect(moveNeedsConfirm('s1', 's1')).toBe(false)
    expect(moveNeedsConfirm('s1', 's2')).toBe(true)
  })
})

describe('moveDestinations', () => {
  const sp = (id: string, key: string, canEdit: boolean) => ({ id, key, name: key, color: '#000', description: '', canEdit })
  test('drops spaces without canEdit; Home absent when canEdit is false', () => {
    const out = moveDestinations([sp('1', 'home', false), sp('2', 'fin', true), sp('3', 'ti', false)])
    expect(out.map((s) => s.key)).toEqual(['fin'])
  })
  test('Home appears when canEdit is true', () => {
    expect(moveDestinations([sp('1', 'home', true)]).map((s) => s.key)).toEqual(['home'])
  })
})

describe('canUpload', () => {
  test('false for a new page (null id)', () => {
    expect(canUpload(null)).toBe(false)
    expect(canUpload('p1')).toBe(true)
  })
})
