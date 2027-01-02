import { describe, expect, it } from 'vitest'
import { appTranslations } from '../../src/lib/i18n'

describe('sidebar session action alignment', () => {
  it('running/unread status labels are i18n keys with both languages', () => {
    expect(appTranslations.en.sessionRunning).toBe('Running')
    expect(appTranslations.zh.sessionRunning).toBe('运行中')
    expect(appTranslations.en.sessionUnread).toBe('Unread')
    expect(appTranslations.zh.sessionUnread).toBe('未读')
  })
})
