import { describe, expect, it } from 'vitest'
import { parseCookies } from '../../server/share-store.mjs'

describe('parseCookies', () => {
  it('does not throw URIError on malformed third-party cookies and still parses valid cookies', () => {
    const cookies = parseCookies('qf_lan_access=abc; broken=100%')
    expect(cookies.get('qf_lan_access')).toBe('abc')
    expect(cookies.get('broken')).toBe('100%')
  })

  it('handles malformed cookie placed before valid encoded share cookie', () => {
    const cookies = parseCookies('bad=%E0%A4%A; qf_share_s1=tok%2B1')
    expect(cookies.get('bad')).toBe('%E0%A4%A')
    expect(cookies.get('qf_share_s1')).toBe('tok+1')
  })
})
