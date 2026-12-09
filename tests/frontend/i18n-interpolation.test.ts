import { describe, expect, it } from 'vitest'

import { t } from '../../src/lib/i18n'

describe('t() placeholder interpolation', () => {
  it('inserts the value verbatim when it contains dollar sequences', () => {
    const value = 'keep $& and $` and $\' and $$ and $1 exactly'
    const text = t('modelsCount', { count: value })
    expect(text).toContain(value)
  })

  it('does not leave the placeholder behind when the value looks like a replacement pattern', () => {
    const text = t('modelsCount', { count: '$&' })
    expect(text).not.toContain('{count}')
    expect(text).toContain('$&')
  })

  it('does not drop the value when it means "text before the match"', () => {
    const text = t('modelsCount', { count: '$`' })
    expect(text).toContain('$`')
  })
})
