// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { WorkspaceTreePanel } from '../../src/components/workspace/WorkspaceTreePanel'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canOpenPresentationLocally, openPresentationFromClick } from '../../src/components/workspace/workspace-presentation'
import { showAlert, showConfirm } from '../../src/components/ui/confirm-dialog'

vi.mock('@/components/ui/confirm-dialog', () => ({ showConfirm: vi.fn(), showAlert: vi.fn() }))

const projectId = 'p & 1'
const path = '成果/年度 #1 & 2.PpTx'
const request = vi.fn()
const setLocation = (url: string) => vi.stubGlobal('location', new URL(url))

beforeEach(() => {
  setLocation('http://localhost:5176/')
  vi.stubGlobal('fetch', request.mockReset())
})
afterEach(() => {
  vi.unstubAllGlobals()
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('workspace presentations', () => {
  it.each(['', 'ppt'])('routes a manual click from tree/search (%j), but never from render or a directory', filter => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const host = document.createElement('div')
    const root = createRoot(host)
    const entries = [
      { type: 'directory' as const, name: 'folder.ppt', path: 'folder.ppt' },
      { type: 'file' as const, name: 'deck.PPTX', path: 'deck.PPTX' },
    ]
    const onPreviewFile = vi.fn()
    const onOpenFile = vi.fn()
    try {
      act(() => root.render(createElement(WorkspaceTreePanel, {
        projectId, filter, trimmedFilter: filter, setFilter: vi.fn(), treeState: {}, expandedPaths: new Set<string>(),
        displayedEntries: entries, searchState: { query: filter, status: 'loaded', entries, truncated: false },
        gitStatuses: {}, treeRefreshing: false, refreshWorkspace: vi.fn(), runWorkspaceSearch: vi.fn(),
        toggleTreeDirectory: vi.fn(), loadTreeDirectory: vi.fn(), onOpenFile, onPreviewFile,
      })))
      host.querySelector<HTMLButtonElement>('[title="folder.ppt"]')!.click()
      expect(onPreviewFile).not.toHaveBeenCalled()
      host.querySelector<HTMLButtonElement>('[title="deck.PPTX"]')!.click()
      expect(onPreviewFile).toHaveBeenCalledExactlyOnceWith('deck.PPTX')
      expect(onOpenFile).not.toHaveBeenCalled()
    } finally {
      act(() => root.unmount())
    }
  })
  it.each(['http://localhost/', 'http://127.0.0.1/', 'http://[::1]/'])('uses the local server for %s', url => {
    setLocation(url)
    expect(canOpenPresentationLocally()).toBe(true)
  })
  it.each(['https://host.ts.net/', 'http://192.168.1.4/', 'https://localhost.example.org/', 'https://localhost/?quickforgeMobile=1', 'http://localhost/share/abc', 'file:///deck'])('never opens a server application from %s', url => {
    setLocation(url)
    expect(canOpenPresentationLocally()).toBe(false)
  })
  it.each(['deck.PPT', path])('POSTs the existing payload on explicit open: %s', async filename => {
    request.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) })
    await openPresentationFromClick(projectId, filename)
    expect(request).toHaveBeenCalledExactlyOnceWith('/api/workspace/open-external', expect.objectContaining({ method: 'POST', body: JSON.stringify({ projectId, path: filename, target: 'presentation' }) }))
  })
  it.each(['macro.pptm', 'deck.pptx.exe', 'deck.ppsx', 'deck.pptx/note.txt'])('does not handle %s', async filename => {
    await openPresentationFromClick(projectId, filename)
    expect(request).not.toHaveBeenCalled()
  })
  it.each([true, false])('only reveals the folder when the user confirms (%s)', async confirm => {
    request.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: 'no associated app' }) })
    request.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) })
    vi.mocked(showConfirm).mockResolvedValueOnce(confirm)
    await openPresentationFromClick(projectId, path)
    expect(showConfirm).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining('no associated app') }))
    expect(request.mock.calls.map(([, options]) => JSON.parse(options.body).target)).toEqual(confirm ? ['presentation', 'explorer'] : ['presentation'])
  })
  it('downloads from the scoped GET with the original filename; no host-open POST', async () => {
    setLocation('https://host.ts.net/')
    vi.useFakeTimers()
    const blob = new Blob(['slides'])
    request.mockResolvedValue({ ok: true, blob: async () => blob })
    const create = vi.fn(() => 'blob:slides')
    const revoke = vi.fn()
    vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = revoke })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('年度 #1 & 2.PpTx')
      expect(this.href).toBe('blob:slides')
    })
    await openPresentationFromClick(projectId, path)
    expect(request).toHaveBeenCalledExactlyOnceWith(`/api/workspace/presentation-download?${new URLSearchParams({ projectId, path })}`, { cache: 'no-store' })
    expect(create).toHaveBeenCalledWith(blob)
    expect(click).toHaveBeenCalledOnce()
    vi.runAllTimers()
    expect(revoke).toHaveBeenCalledWith('blob:slides')
  })
  it('reports a download failure without offering or trying to open the server folder', async () => {
    setLocation('http://192.168.1.20/')
    request.mockResolvedValue({ ok: false, status: 404, json: async () => ({ error: 'missing deck' }) })
    await openPresentationFromClick(projectId, path)
    expect(showAlert).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining('missing deck') }))
    expect(showConfirm).not.toHaveBeenCalled()
    expect(request).toHaveBeenCalledOnce()
  })
})
