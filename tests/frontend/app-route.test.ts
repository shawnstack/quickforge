import { describe, expect, it } from 'vitest'
import { resolveShareRouteId } from '../../src/lib/app-route'

describe('share route resolution', () => {
  it('takes the session id out of a well-formed share path', () => {
    expect(resolveShareRouteId('/share/6b1d9a0e')).toBe('6b1d9a0e')
    expect(resolveShareRouteId('/share/6b1d9a0e/')).toBe('6b1d9a0e')
  })

  it('decodes percent-escaped ids exactly once', () => {
    expect(resolveShareRouteId('/share/a%20b')).toBe('a b')
    expect(resolveShareRouteId('/share/100%25')).toBe('100%')
  })

  it('leaves every other path to the main app', () => {
    for (const pathname of ['/', '/share', '/share/', '/share/a/b', '/x/share/a', '']) {
      expect(resolveShareRouteId(pathname), `pathname=${JSON.stringify(pathname)}`).toBeUndefined()
    }
  })

  it('treats an undecodable share id as "not a share link" instead of throwing', () => {
    expect(() => resolveShareRouteId('/share/100%')).not.toThrow()
    expect(resolveShareRouteId('/share/100%')).toBeUndefined()
    expect(resolveShareRouteId('/share/%E0%A4%A')).toBeUndefined()
  })
})
