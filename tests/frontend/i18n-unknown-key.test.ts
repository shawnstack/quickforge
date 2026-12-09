import { describe, expect, it } from 'vitest'

import { t } from '../../src/lib/i18n'

describe('t() with a key that is not in the table', () => {
  it('returns the key itself instead of undefined', () => {
    const key = 'thisKeyDoesNotExistInAnyTable'
    expect(t(key as never)).toBe(key)
  })

  it('does not throw when params are passed', () => {
    const key = 'thisKeyDoesNotExistInAnyTable'
    expect(() => t(key as never, { count: 1 })).not.toThrow()
    expect(t(key as never, { count: 1 })).toBe(key)
  })

  it('still resolves a known key normally', () => {
    expect(t('modelsCount', { count: 3 })).toContain('3')
  })
})
