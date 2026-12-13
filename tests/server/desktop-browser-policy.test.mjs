import { describe, expect, it } from 'vitest'
import { normalizeNavigableUrl, resolveAndVerifyPublicHost, shouldBlockSubresource } from '../../desktop/browser/policy.mjs'

describe('desktop browser navigation policy', () => {
  it('accepts public http(s) urls and defaults bare hosts to https', () => {
    expect(normalizeNavigableUrl('https://example.com/path?q=1')).toMatchObject({
      ok: true,
      url: 'https://example.com/path?q=1',
      origin: 'https://example.com',
      hostname: 'example.com',
    })
    expect(normalizeNavigableUrl('example.com')).toMatchObject({ ok: true, url: 'https://example.com/' })
    expect(normalizeNavigableUrl('  http://docs.example.org/a  ')).toMatchObject({ ok: true, origin: 'http://docs.example.org' })
  })

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['file:///C:/Windows/win.ini', 'protocol'],
    ['javascript:alert(1)', 'protocol'],
    ['ftp://example.com', 'protocol'],
    ['chrome://settings', 'protocol'],
    ['not a url at all', 'invalid'],
  ])('rejects %s (%s)', (input, reason) => {
    const result = normalizeNavigableUrl(input)
    expect(result.ok).toBe(false)
    expect(result.reason).toBe(reason)
    expect(typeof result.message).toBe('string')
  })

  it.each([
    'http://localhost:5176',
    'http://LOCALHOST/',
    'http://app.localhost',
    'http://localhost./x',
    'http://127.0.0.1:32176/api/health',
    'http://127.1.2.3',
    'http://10.0.0.5',
    'http://172.16.4.4',
    'http://172.31.255.255',
    'http://192.168.1.1',
    'http://169.254.169.254/latest/meta-data',
    'http://100.64.0.1',
    'http://0.0.0.0',
    'http://[::1]:5176',
    'http://[fe80::1]',
    'http://[fd00::1]',
    'http://[::ffff:127.0.0.1]',
  ])('blocks local/private target %s', (input) => {
    const result = normalizeNavigableUrl(input)
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('blocked-host')
    expect(result.message).toContain('Blocked by the desktop browser policy')
  })

  it('keeps public IPv4 addresses reachable', () => {
    expect(normalizeNavigableUrl('http://8.8.8.8/')).toMatchObject({ ok: true, hostname: '8.8.8.8' })
    expect(normalizeNavigableUrl('http://172.32.0.1/')).toMatchObject({ ok: true, hostname: '172.32.0.1' })
  })

  it('blocks extended IPv4 multicast/reserved, IPv6 link-local/ULA/multicast, and local suffixes', () => {
    for (const target of [
      'http://224.0.0.1/',
      'http://255.255.255.255/',
      'http://[fe90::1]/',
      'http://[febf::1]/',
      'http://[fec0::1]/',
      'http://[fc00::1]/',
      'http://[ff02::1]/',
      'http://[::ffff:10.0.0.1]/',
      'http://[::ffff:7f00:1]/',
      'http://printer.local/',
      'http://api.internal/',
      'http://localtest.me:5177/',
      'http://sub.lvh.me/',
    ]) {
      expect(normalizeNavigableUrl(target)).toMatchObject({ ok: false, reason: 'blocked-host' })
    }
  })

  it('does not falsely block public IPv6 addresses whose first hextet starts with fd/ff when zero-prefixed', () => {
    expect(normalizeNavigableUrl('http://[2001:4860:4860::8888]/')).toMatchObject({ ok: true })
    expect(normalizeNavigableUrl('http://[fd0:1234::1]/')).toMatchObject({ ok: true })
    expect(normalizeNavigableUrl('http://[ff0:1234::1]/')).toMatchObject({ ok: true })
    expect(normalizeNavigableUrl('http://[::ffff:8.8.8.8]/')).toMatchObject({ ok: true })
  })

  it('blocks hostnames whose DNS resolution lands on private addresses and allows public or failed lookups', async () => {
    const blocked = await resolveAndVerifyPublicHost('rebind.example', {
      lookup: async () => [{ address: '127.0.0.1', family: 4 }],
    })
    expect(blocked).toMatchObject({ ok: false, reason: 'blocked-host' })

    const blockedV6 = await resolveAndVerifyPublicHost('rebind6.example', {
      lookup: async () => [{ address: '::1', family: 6 }],
    })
    expect(blockedV6).toMatchObject({ ok: false, reason: 'blocked-host' })

    const publicOk = await resolveAndVerifyPublicHost('example.com', {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    })
    expect(publicOk).toEqual({ ok: true })

    const offlineOk = await resolveAndVerifyPublicHost('proxy-only.example', {
      lookup: async () => { throw new Error('ENOTFOUND') },
    })
    expect(offlineOk).toEqual({ ok: true })
  })
})

describe('desktop browser subresource policy', () => {
  it.each([
    'http://127.0.0.1:5176/api/health',
    'http://localhost:5176/',
    'http://localhost./x',
    'http://LOCALHOST./x',
    'http://[::1]:5176/',
    'http://[::ffff:127.0.0.1]/',
    'ws://127.0.0.1:5176/stream',
    'http://169.254.169.254/latest/meta-data',
    'http://10.0.0.5/a.js',
    'http://100.64.1.1/',
    'http://0.0.0.0/',
  ])('blocks in-page request to %s', (input) => {
    const result = shouldBlockSubresource(input)
    expect(result).toMatchObject({ block: true, reason: 'blocked-host' })
    expect(result.message).toContain('Blocked by the desktop browser policy')
  })

  it.each([
    'https://example.com/app.js',
    'wss://example.com/socket',
    'data:image/png;base64,AAA',
    'blob:https://example.com/9f1c',
    'about:blank',
    '/api/x',
    'a.js',
    '',
    '   ',
    null,
  ])('lets in-page request %s through', (input) => {
    expect(shouldBlockSubresource(input)).toEqual({ block: false })
  })

  it('blocks an unparseable absolute http url as invalid instead of guessing', () => {
    expect(shouldBlockSubresource('http://')).toEqual({ block: true, reason: 'invalid' })
  })

  it('fails closed on unsupported schemes such as file:// and chrome://', () => {
    expect(shouldBlockSubresource('file:///C:/Windows/win.ini')).toMatchObject({ block: true, reason: 'protocol' })
    expect(shouldBlockSubresource('chrome://settings')).toMatchObject({ block: true, reason: 'protocol' })
    expect(shouldBlockSubresource('view-source:https://example.com')).toMatchObject({ block: true, reason: 'protocol' })
  })
})
