import { describe, expect, it } from 'vitest'
import {
  CDP_FETCH_INTERCEPT_PATTERNS,
  normalizeNavigableUrl,
  resolveAndVerifyPublicHost,
  shouldBlockSubresource,
} from '../../server/browser/policy.mjs'

describe('server browser policy', () => {
  it('normalizes public URLs and allows localhost dev servers while defaulting loopback to http', () => {
    expect(normalizeNavigableUrl('example.com/docs')).toMatchObject({
      ok: true,
      url: 'https://example.com/docs',
      isLocalhost: false,
    })
    expect(normalizeNavigableUrl('localhost:3000/app')).toMatchObject({
      ok: true,
      url: 'http://localhost:3000/app',
      isLocalhost: true,
    })
    expect(normalizeNavigableUrl('127.0.0.1:5173')).toMatchObject({
      ok: true,
      url: 'http://127.0.0.1:5173/',
      isLocalhost: true,
    })
    expect(normalizeNavigableUrl('[::1]:8080')).toMatchObject({
      ok: true,
      url: 'http://[::1]:8080/',
      isLocalhost: true,
    })
  })

  it('always blocks QuickForge own local service ports on all loopback aliases', () => {
    for (const url of [
      'http://localhost:5176/api/storage',
      'http://127.0.0.1:5176/',
      'http://127.0.0.1:5177/api/agent',
      'http://[::1]:5176/',
      'http://[::ffff:127.0.0.1]:5176/',
      'http://localhost.:5177/',
    ]) {
      expect(normalizeNavigableUrl(url, { blockedPorts: [5176, 5177] })).toMatchObject({
        ok: false,
        reason: 'blocked-self-port',
      })
    }

    expect(normalizeNavigableUrl('http://localhost:3000', { blockedPorts: [5176, 5177] }).ok).toBe(true)
  })

  it('always blocks cloud metadata, private LAN ranges, and non-http protocols', () => {
    for (const url of [
      'http://169.254.169.254/latest/meta-data/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://[::ffff:169.254.169.254]/',
      'http://10.0.0.1/',
      'http://192.168.1.1/',
      'http://172.16.0.1/',
      'http://100.64.0.1/',
      'http://example.local/',
      'http://foo.localtest.me/',
    ]) {
      expect(normalizeNavigableUrl(url)).toMatchObject({ ok: false, reason: 'blocked-host' })
    }

    for (const url of ['file:///etc/passwd', 'chrome://settings', 'javascript:alert(1)', 'data:text/html,hi']) {
      expect(normalizeNavigableUrl(url)).toMatchObject({ ok: false, reason: 'protocol' })
    }
  })

  it('blocks localhost when allowLocalhost is explicitly disabled', () => {
    expect(normalizeNavigableUrl('http://localhost:3000', { allowLocalhost: false })).toMatchObject({
      ok: false,
      reason: 'blocked-host',
    })
  })

  it('rejects DNS rebinding where a public domain resolves to loopback, private, or metadata IPs', async () => {
    const fakeLookup = async (host) => {
      if (host === 'rebind-local.example') return [{ address: '127.0.0.1' }]
      if (host === 'rebind-lan.example') return [{ address: '192.168.1.10' }]
      if (host === 'rebind-meta.example') return [{ address: '169.254.169.254' }]
      return [{ address: '93.184.216.34' }]
    }

    expect(await resolveAndVerifyPublicHost('rebind-local.example', { lookup: fakeLookup })).toMatchObject({ ok: false, reason: 'blocked-host' })
    expect(await resolveAndVerifyPublicHost('rebind-lan.example', { lookup: fakeLookup })).toMatchObject({ ok: false, reason: 'blocked-host' })
    expect(await resolveAndVerifyPublicHost('rebind-meta.example', { lookup: fakeLookup })).toMatchObject({ ok: false, reason: 'blocked-host' })
    expect(await resolveAndVerifyPublicHost('public.example', { lookup: fakeLookup })).toEqual({ ok: true })
    expect(await resolveAndVerifyPublicHost('localhost', { lookup: fakeLookup })).toEqual({ ok: true })
  })

  it('enforces origin-aware subresource blocking while permanently protecting QuickForge self ports', () => {
    expect(shouldBlockSubresource('http://127.0.0.1:3000/api', {
      topLevelUrl: 'https://evil.example/',
      blockedPorts: [5176],
    })).toMatchObject({ block: true, reason: 'blocked-host' })

    expect(shouldBlockSubresource('ws://localhost:8080/ws', {
      topLevelUrl: 'https://evil.example/',
      blockedPorts: [5176],
    })).toMatchObject({ block: true, reason: 'blocked-host' })

    expect(shouldBlockSubresource('http://localhost:8080/api', {
      topLevelUrl: 'http://localhost:5173/',
      blockedPorts: [5176],
    })).toEqual({ block: false })

    expect(shouldBlockSubresource('http://127.0.0.1:5176/api/storage', {
      topLevelUrl: 'http://localhost:5173/',
      blockedPorts: [5176],
    })).toMatchObject({ block: true, reason: 'blocked-self-port' })

    expect(shouldBlockSubresource('http://169.254.169.254/latest/meta-data/', {
      topLevelUrl: 'http://localhost:5173/',
      blockedPorts: [5176],
    })).toMatchObject({ block: true, reason: 'blocked-host' })

    expect(shouldBlockSubresource('file:///C:/Windows/win.ini', {
      topLevelUrl: 'http://localhost:5173/',
    })).toMatchObject({ block: true, reason: 'protocol' })

    expect(shouldBlockSubresource('data:image/png;base64,abc', { topLevelUrl: 'https://example.com' })).toEqual({ block: false })
    expect(shouldBlockSubresource('/assets/app.js', { topLevelUrl: 'https://example.com' })).toEqual({ block: false })
    expect(CDP_FETCH_INTERCEPT_PATTERNS.length).toBeGreaterThan(10)
  })
})
