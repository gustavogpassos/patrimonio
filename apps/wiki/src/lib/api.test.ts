import { describe, expect, test } from 'bun:test'
import { shouldRedirectOn401 } from './api'

describe('shouldRedirectOn401', () => {
  test('only reads redirect to the login', () => {
    expect(shouldRedirectOn401(undefined)).toBe(true)
    expect(shouldRedirectOn401('GET')).toBe(true)
    for (const m of ['POST', 'PATCH', 'DELETE', 'put']) expect(shouldRedirectOn401(m)).toBe(false)
  })
})
