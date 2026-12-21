// @vitest-environment jsdom
import { act, createElement, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useBotVisit } from '../../src/hooks/useBotAwaySince'

function Probe({ id }: { id?: string }) {
  return String(useBotVisit(id)?.since ?? '')
}

const key = (id: string) => `quickforge:bot-away-since:${id}`

describe('useBotAwaySince', () => {
  let host: HTMLDivElement
  let root: Root
  let visibility: DocumentVisibilityState
  let now: number

  function render(id?: string) {
    act(() => root.render(createElement(StrictMode, null, createElement(Probe, { id }))))
    return host.textContent
  }

  function changeVisibility(state: DocumentVisibilityState) {
    visibility = state
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
  }

  function pageEvent(type: 'pagehide' | 'pageshow') {
    act(() => { window.dispatchEvent(new Event(type)) })
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    visibility = 'visible'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    now = 1000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    host = document.createElement('div')
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    window.sessionStorage.clear()
    window.localStorage.clear()
  })

  it('does not count StrictMode effect replays, and preserves both rapid departures across bot and non-bot views', () => {
    expect(render('a')).toBe('')
    expect(window.sessionStorage.length).toBe(0)
    now = 1100
    expect(render('b')).toBe('')
    expect(window.sessionStorage.getItem(key('a'))).toBe('1100')
    now = 1200
    expect(render('a')).toBe('1100')
    now = 1300
    expect(render()).toBe('')
    now = 1400
    expect(render('b')).toBe('1200')
    expect(render('a')).toBe('1300')
  })

  it('records the first hidden event immediately, freezes the snapshot until return and ignores duplicate events', () => {
    window.sessionStorage.setItem(key('a'), '700')
    expect(render('a')).toBe('700')
    changeVisibility('hidden')
    expect(window.sessionStorage.getItem(key('a'))).toBe('1000')
    now = 2000
    changeVisibility('hidden')
    pageEvent('pagehide')
    expect(render('a')).toBe('700')
    changeVisibility('visible')
    expect(host.textContent).toBe('1000')
    now = 3000
    pageEvent('pageshow')
    changeVisibility('visible')
    expect(render('a')).toBe('1000')
    changeVisibility('hidden')
    changeVisibility('visible')
    expect(host.textContent).toBe('3000')
  })

  it('does not fabricate a visit on hidden startup or while switching in the background', () => {
    visibility = 'hidden'
    render('a')
    render('b')
    changeVisibility('visible')
    expect(window.sessionStorage.length).toBe(0)
    changeVisibility('hidden')
    now = 2000
    render('a')
    render('b')
    changeVisibility('visible')
    expect(host.textContent).toBe('1000')
    expect(render('a')).toBe('')
  })

  it('persists pagehide before visibility changes, supports pageshow, and restores the anchor after reload', () => {
    render('a')
    pageEvent('pagehide')
    expect(window.sessionStorage.getItem(key('a'))).toBe('1000')
    now = 2000
    pageEvent('pagehide')
    pageEvent('pageshow')
    expect(host.textContent).toBe('1000')
    pageEvent('pagehide')
    now = 3000
    act(() => root.unmount())
    root = createRoot(host)
    expect(render('a')).toBe('2000')
  })

  it('ignores late writes from other tabs and does not re-read an anchor mid-visit', () => {
    window.sessionStorage.setItem(key('a'), '800')
    window.localStorage.setItem(key('a'), '900')
    expect(render('a')).toBe('800')
    window.sessionStorage.setItem(key('a'), '400')
    changeVisibility('visible')
    expect(render('a')).toBe('800')
    render('b')
    window.localStorage.setItem(key('a'), '500')
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: key('a'), newValue: '500' })) })
    expect(render('a')).toBe('1000')
    expect(window.localStorage.getItem(key('a'))).toBe('500')
  })

  it('keeps a per-session in-memory fallback when sessionStorage is inaccessible', () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => { throw new Error('blocked') })
    expect(render('a')).toBe('')
    expect(render('b')).toBe('')
    now = 2000
    expect(render('a')).toBe('1000')
    expect(render('b')).toBe('2000')
  })

  it('prefers the real departure to a stale value after a failed write', () => {
    window.sessionStorage.setItem(key('a'), '400')
    expect(render('a')).toBe('400')
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('quota') })
    render()
    expect(render('a')).toBe('1000')
    now = 2000
    render()
    expect(render('a')).toBe('2000')
  })

  it.each(['0', '-1', '1001', '1.5', 'invalid', 'Infinity', '1e2', '0x10'])('rejects unreliable timestamp %s', value => {
    window.sessionStorage.setItem(key('a'), value)
    expect(render('a')).toBe('')
  })
})
