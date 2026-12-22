import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CdpTimeoutError } from '../../server/browser/cdp-client.mjs'
import { PageActions } from '../../server/browser/page-actions.mjs'

class FakeCdp extends EventEmitter {
  constructor(handler) {
    super()
    this.attached = true
    this.calls = []
    this.handler = handler
  }

  async send(method, params = {}) {
    this.calls.push({ method, params })
    return this.handler(method, params, this)
  }

  waitForEvent(method, { timeoutMs = 5_000 } = {}) {
    let cancel = () => {}
    const promise = new Promise((resolve) => {
      let settled = false
      const done = (val) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.off(method, onEvent)
        resolve(val)
      }
      const onEvent = (payload) => done(payload)
      cancel = () => done(null)
      const timer = setTimeout(() => done(null), timeoutMs)
      this.on(method, onEvent)
    })
    promise.cancel = cancel
    return promise
  }
}

describe('server browser PageActions', () => {
  const tempDirs = []

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('navigates, supports back/forward/reload, captures snapshots, emits highlight on click/type, and saves screenshots', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qf-browser-actions-'))
    tempDirs.push(tempDir)
    const highlights = []
    let historyIndex = 1
    const entries = [
      { id: 1, url: 'about:blank', title: '' },
      { id: 2, url: 'https://example.com/', title: 'Example' },
      { id: 3, url: 'https://example.com/next', title: 'Next' },
    ]

    const cdp = new FakeCdp(async (method, params, self) => {
      if (method === 'Page.navigate') {
        setTimeout(() => self.emit('Page.loadEventFired', { timestamp: 1 }), 5)
        return { frameId: 'MAIN' }
      }
      if (method === 'Page.navigateToHistoryEntry') {
        historyIndex = entries.findIndex((entry) => entry.id === params.entryId)
        setTimeout(() => self.emit('Page.loadEventFired', { timestamp: 2 }), 5)
        return {}
      }
      if (method === 'Page.reload') {
        setTimeout(() => self.emit('Page.loadEventFired', { timestamp: 3 }), 5)
        return {}
      }
      if (method === 'Page.getNavigationHistory') {
        return { currentIndex: historyIndex, entries }
      }
      if (method === 'Runtime.evaluate') {
        return { result: { value: { url: entries[historyIndex].url, title: entries[historyIndex].title, readyState: 'complete' } } }
      }
      if (method === 'Accessibility.getFullAXTree') {
        return {
          nodes: [
            { nodeId: '1', role: { value: 'RootWebArea' }, childIds: ['2'] },
            { nodeId: '2', parentId: '1', role: { value: 'button' }, name: { value: 'Go' }, backendDOMNodeId: 77 },
          ],
        }
      }
      if (method === 'DOM.getContentQuads') {
        return { quads: [[10, 20, 110, 20, 110, 60, 10, 60]] }
      }
      if (method === 'Page.captureScreenshot') {
        return { data: Buffer.from('fake-png-bytes').toString('base64') }
      }
      return {}
    })

    const actions = new PageActions({
      cdp,
      screenshotDir: tempDir,
      onHighlight: (payload) => highlights.push(payload),
    })

    const nav = await actions.navigate('https://example.com/')
    expect(nav).toMatchObject({ ok: true, url: 'https://example.com/', title: 'Example' })
    expect(actions.state()).toMatchObject({ canGoBack: false, canGoForward: true })

    const fwd = await actions.goForward()
    expect(fwd).toMatchObject({ ok: true, url: 'https://example.com/next' })
    expect(actions.state()).toMatchObject({ canGoBack: true, canGoForward: false })

    const back = await actions.goBack()
    expect(back).toMatchObject({ ok: true, url: 'https://example.com/' })

    const reloaded = await actions.reload()
    expect(reloaded.ok).toBe(true)

    const snap = await actions.captureSnapshot()
    expect(snap.text).toContain('e1@g')
    const ref = `e1@g${snap.generation}`

    const clickRes = await actions.click({ ref })
    expect(clickRes.ok).toBe(true)
    expect(highlights[0]).toEqual({ x: 60, y: 40, kind: 'click' })

    const typeRes = await actions.typeText({ ref, text: '你好', submit: false })
    expect(typeRes.ok).toBe(true)
    expect(highlights[1]).toEqual({ x: 60, y: 40, kind: 'type' })
    expect(cdp.calls.some((c) => c.method === 'Input.insertText' && c.params.text === '你好')).toBe(true)

    const shot = await actions.screenshot()
    expect(shot.ok).toBe(true)
    expect(fs.existsSync(shot.path)).toBe(true)
  })

  it('rethrows CdpTimeoutError instead of swallowing it during fallback paths', async () => {
    const cdp = new FakeCdp(async (method) => {
      if (method === 'Runtime.evaluate') throw new CdpTimeoutError('Runtime.evaluate')
      return {}
    })
    const actions = new PageActions({ cdp, screenshotDir: os.tmpdir() })
    await expect(actions.waitFor({ text: 'Ready', timeoutMs: 500 })).rejects.toBeInstanceOf(CdpTimeoutError)
    expect(vi.isMockFunction(actions.waitFor)).toBe(false)
  })
})
