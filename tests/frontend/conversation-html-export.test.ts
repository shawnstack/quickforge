// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { MessageActionsContext } from '../../src/components/chat/surface/message-actions-context'
import { MessageList } from '../../src/components/chat/surface/MessageList'
import type { AgentMessage } from '../../src/components/chat/surface/ChatTypes'
import { sessionExportPage } from '../../server/routes/session-export.mjs'
import { historyPages } from '../../src/components/chat/export/history'
import { buildTranscript, downloadTranscript } from '../../src/components/chat/export/download'
import { freezeMarkup } from '../../src/components/chat/export/render'

vi.mock('katex/dist/katex.min.css?raw', async () => ({ default: (await import('node:fs')).readFileSync('node_modules/katex/dist/katex.min.css', 'utf8') }))

const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const secret = 'PRIVATE_SENTINEL'
const rich = `| x | y |\n|---|---|\n| 1 | 2 |\n\n\`\`\`js\nconst answer = 42\n\`\`\`\n\n$\\frac{1}{2}$\n\n<card title="图表"><stat label="结果" value="42"/><trend values="3,5,4"/><bars><part label="甲" value="25"/><part label="乙" value="40"/></bars><details title="更多">展开内容</details><button submit>确认</button></card>\n\n![external](https://untrusted.invalid/b) [link](javascript:alert(1)) <script>alert(1)</script>\n\n<next>${secret}</next>`

function readHtml(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reject
    reader.readAsText(blob)
  })
}

function mockLog(messages: unknown[]) {
  const session = { title: `</title><script>alert('XSS')</script>`, agent: { state: { messages, systemPrompt: secret } }, scope: 'global', contextCompaction: { summary: secret } }
  const fetcher = vi.fn(async (url: string) => {
    expect(url).toMatch(/^\/api\/sessions\/workspace\/export\?from=\d+$/)
    return Response.json(sessionExportPage('workspace', Number(url.split('=')[1]), { session }))
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.documentElement.className = ''
})

describe('offline conversation HTML', () => {
  it('downloads just the clicked historical final answer beside fork, not process text, private blocks or the latest turn', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    const save = vi.fn<(blob: Blob) => string>(() => 'blob:answer')
    vi.stubGlobal('URL', class extends URL { static createObjectURL = save })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const fork = vi.fn()
    const config = { readOnly: false, disableFork: false, historyActionsDisabled: false, allowRollback: false, allowRetry: false, onCopyAnswer: vi.fn(), onForkFromMessage: fork, onRollbackFromMessage: vi.fn(), onRetryFromMessage: vi.fn() }
    const messages = [
      { role: 'user', timestamp: 1, content: 'QUESTION_SENTINEL' },
      { role: 'assistant', timestamp: 2, content: [{ type: 'text', text: 'PROCESS_SENTINEL' }], stopReason: 'stop' },
      { role: 'assistant', timestamp: 3, content: [{ type: 'thinking', thinking: secret }, { type: 'text', text: 'FOLDED_SENTINEL' }, { type: 'text', text: 'TARGET_ANSWER\n\ntoken=PRIVATE_SENTINEL\n\n**bold**' }], stopReason: 'stop' },
      { role: 'user', timestamp: 4, content: 'NEXT_QUESTION' },
      { role: 'assistant', timestamp: 5, content: [{ type: 'text', text: 'LATEST_SENTINEL' }, { type: 'text', private: true, text: secret }, { type: 'text', text: 'LAST_PART' }], stopReason: 'stop' },
    ] as unknown as AgentMessage[]
    const host = document.createElement('div')
    const root = createRoot(host)
    const render = (count: number, streaming = false, readOnly = false) => flushSync(() => root.render(createElement(MessageActionsContext.Provider,
      { value: { ...config, readOnly } }, createElement(MessageList, { messages: messages.slice(0, count), fullMessages: messages, processScopeKey: 'workspace', enableNativeProcessFolding: true, isStreaming: streaming }))))
    const buttons = () => host.querySelectorAll<HTMLButtonElement>('[data-quickforge-action="export-answer"]')
    try {
      render(2)
      expect(buttons()).toHaveLength(0)
      render(5, true)
      expect(buttons()).toHaveLength(1)
      render(5, false, true)
      expect(buttons()).toHaveLength(0)
      render(5)
      expect(buttons()).toHaveLength(2)
      expect(buttons()[0].previousElementSibling?.getAttribute('data-quickforge-action')).toBe('fork')
      fetcher.mockClear()
      buttons()[0].click()
      await vi.waitFor(() => expect(click).toHaveBeenCalledTimes(1))
      expect(click.mock.instances[0].download).toMatch(/^QuickForge-answer-\d+\.html$/)
      const html = await readHtml(save.mock.calls[0][0])
      expect(html).toContain('TARGET_ANSWER')
      expect(html).toContain('<strong>bold</strong>')
      expect(html).not.toMatch(/SENTINEL|NEXT_QUESTION|LAST_PART/)
      expect(new DOMParser().parseFromString(html, 'text/html').querySelectorAll('article')).toHaveLength(1)
      buttons()[1].click()
      await vi.waitFor(() => expect(click).toHaveBeenCalledTimes(2))
      const second = await readHtml(save.mock.calls[1][0])
      expect(second).toContain('LATEST_SENTINEL')
      expect(second).toContain('LAST_PART')
      expect(second).not.toMatch(/PRIVATE_SENTINEL|TARGET_ANSWER/)
      expect(fork).not.toHaveBeenCalled()
      expect(fetcher).not.toHaveBeenCalled()
    } finally {
      root.unmount()
    }
  })

  it('renders the first, middle and last messages with passive native rich content and no hidden fields', async () => {
    document.documentElement.className = 'dark'
    vi.stubGlobal('Image', class { decode = async () => {} })
    const fetcher = mockLog([
      { role: 'user-with-attachments', content: 'FIRST', timestamp: 1770000000000, attachments: [{ type: 'image', mimeType: 'image/png', content: pixel, path: secret, assetUrl: 'file:///etc/passwd' }, { type: 'image', mimeType: 'image/svg+xml', content: secret }] },
      { role: 'system', content: secret }, { role: 'user', metadata: { quickforgeGoalRun: 'execution' }, content: secret },
      { role: 'user', details: { quickforgeBackgroundCommand: true }, content: secret }, { role: 'user', content: `<compact_summary>${secret}</compact_summary>` },
      { role: 'assistant', content: [{ type: 'thinking', thinking: secret }, { type: 'toolCall', name: 'run_command', arguments: { command: secret } }] },
      { role: 'toolResult', toolName: 'run_command', content: secret, details: { apiKey: secret } },
      ...Array.from({ length: 258 }, (_, i) => ({ role: 'assistant', content: [{ type: 'text', text: `Message-${i}.` }] })),
      { role: 'assistant', content: [{ type: 'text', text: rich }, { type: 'text', text: `token=${secret}\n\nLAST` }] },
    ])
    const { blob, visible, warnings } = await buildTranscript('workspace')
    const html = await readHtml(blob)
    expect(visible).toBe(261)
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(warnings).toBeGreaterThanOrEqual(3)
    expect(html).not.toContain(secret)
    expect(html).not.toMatch(/untrusted\.invalid|file:\/\/|javascript:|<script|<link|<form\b/i)
    expect(html).toContain('data:font/woff2;base64,')
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const rows = doc.querySelectorAll('article')
    expect(rows[0].textContent).toContain('FIRST')
    expect(rows[130].textContent).toContain('Message-128.')
    expect(rows[260].textContent).toContain('LAST')
    expect(doc.documentElement.className).toBe('dark')
    expect(doc.querySelector('time')?.dateTime).toBeTruthy()
    expect(doc.querySelectorAll('img')).toHaveLength(1)
    expect(doc.querySelector('img')?.src).toBe(`data:image/png;base64,${pixel}`)
    for (const selector of ['.katex', 'table', '.qf-hl-keyword', '.hc-stat', '.hc-trend svg', '.hc-bars', '.tool', '.hc details summary', 'button:disabled']) expect(doc.querySelector(selector), selector).not.toBeNull()
    expect(doc.querySelector('.hc details')?.textContent).toContain('展开内容')
    expect(doc.querySelector('a[href],button:enabled,script,iframe,object')).toBeNull()
    expect(doc.querySelector('meta[http-equiv]')?.getAttribute('content')).toContain("default-src 'none'")
  })

  it('has no 128-page ceiling and refuses unauthorized, empty, stale or discontinuous pages before downloading', async () => {
    const make = (from: number) => ({ sessionId: 'workspace', version: 'a', from, total: 130, messages: [{ role: 'user', seq: from, parts: [{ type: 'text', text: 'sample' }] }] })
    vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(make(Number(url.split('=')[1])))))
    expect(await Array.fromAsync(historyPages('workspace'))).toHaveLength(130)
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click')
    for (const patch of [{ version: 'b' }, { total: 1 }, { from: 0 }, { messages: [] }, { messages: [{ seq: 2 }] }, { sessionId: 'elsewhere' }, null]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(make(0))).mockResolvedValueOnce(patch ? Response.json({ ...make(1), ...patch }) : new Response('', { status: 403 })))
      await expect(downloadTranscript('workspace')).rejects.toThrow()
    }
    expect(click).not.toHaveBeenCalled()
  })

  it('does not save a late previous conversation after a switch', async () => {
    const late = Promise.withResolvers<Response>()
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(late.promise))
    const controller = new AbortController()
    const first = downloadTranscript('old', controller.signal)
    controller.abort()
    mockLog([{ role: 'user', content: 'new' }])
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:export', revokeObjectURL: vi.fn() })
    await downloadTranscript('workspace')
    late.resolve(Response.json({ sessionId: 'old', version: 'a', total: 1, from: 0, messages: [{ seq: 0, role: 'user', parts: [{ type: 'text', text: 'old' }] }] }))
    await expect(first).rejects.toThrow()
    expect(click).toHaveBeenCalledTimes(1)
  })

  it('removes active markup, including SVG links, image handlers and preload hints', async () => {
    const { html } = await freezeMarkup('<link rel="preload" href="https://evil"><svg><use href="/evil"/><foreignObject><iframe srcdoc="evil"></iframe></foreignObject></svg><a href="file:///evil">OK</a><img src="https://evil" onerror="evil()"><form action="/evil"><button onclick="evil()">Go</button></form>')
    expect(html).not.toContain('evil')
    expect(html).toContain('OK')
    expect(html).toContain('disabled')
  })
})
