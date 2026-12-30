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
import { buildExportFilename, buildTranscript, downloadMessages, downloadTranscript } from '../../src/components/chat/export/download'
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

function selectExportMenuMode(mode: 'with-questions' | 'answers-only') {
  const item = document.body.querySelector<HTMLButtonElement>(`[data-quickforge-export-mode="${mode}"]`)
  expect(item).not.toBeNull()
  flushSync(() => item!.click())
}

describe('offline conversation HTML', () => {
  it('builds safe session-titled filenames across platforms', () => {
    const fixed = new Date(2026, 11, 30, 16, 20, 5)
    expect(buildExportFilename('接口设计 / 评审: v2?*', { now: fixed })).toBe('接口设计 评审 v2-20261230-162005.html')
    expect(buildExportFilename('CON', { now: fixed })).toBe('QuickForge-CON-20261230-162005.html')
    expect(buildExportFilename('   ...   ', { now: fixed })).toBe('QuickForge-20261230-162005.html')
    expect(buildExportFilename('会话 token=PRIVATE_SENTINEL', { suffix: '侧边聊天', now: fixed })).toBe('会话 token=[REDACTED]-侧边聊天-20261230-162005.html')
    expect(buildExportFilename('侧边聊天', { suffix: '侧边聊天', now: fixed })).toBe('侧边聊天-20261230-162005.html')
    expect(buildExportFilename('长'.repeat(90), { now: fixed })).toBe(`${'长'.repeat(60)}-20261230-162005.html`)
  })

  it('lets the clicked turn export choose question+answer or answer-only with session-titled filename and aligned 16px icon', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    const save = vi.fn<(blob: Blob) => string>(() => 'blob:answer')
    vi.stubGlobal('URL', class extends URL { static createObjectURL = save })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const fork = vi.fn()
    const config = { readOnly: false, disableFork: false, historyActionsDisabled: false, allowRollback: false, allowRetry: false, sessionTitle: 'Export Session Title', onCopyAnswer: vi.fn(), onForkFromMessage: fork, onRollbackFromMessage: vi.fn(), onRetryFromMessage: vi.fn() }
    const messages = [
      { role: 'user', timestamp: 1, content: 'QUESTION_SENTINEL token=PRIVATE_SENTINEL' },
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
      expect(buttons()[0].querySelector('svg')?.getAttribute('class')).toContain('size-4')
      fetcher.mockClear()

      // 1) 选「导出提问与回答」
      flushSync(() => buttons()[0].click())
      selectExportMenuMode('with-questions')
      await vi.waitFor(() => expect(click).toHaveBeenCalledTimes(1))
      expect(click.mock.instances[0].download).toMatch(/^Export Session Title-\d{8}-\d{6}\.html$/)
      const html = await readHtml(save.mock.calls[0][0])
      expect(html).toContain('QUESTION_SENTINEL')
      expect(html).toContain('TARGET_ANSWER')
      expect(html).toContain('<strong>bold</strong>')
      expect(html).not.toMatch(/PROCESS_SENTINEL|FOLDED_SENTINEL|PRIVATE_SENTINEL|NEXT_QUESTION|LAST_PART/)
      const firstDoc = new DOMParser().parseFromString(html, 'text/html')
      expect(firstDoc.title).toBe('Export Session Title')
      expect(firstDoc.querySelector('main > header > h1')?.textContent).toBe('Export Session Title')
      expect(firstDoc.querySelector('main > header small')).toBeNull()
      const firstArticles = firstDoc.querySelectorAll('article')
      expect(firstArticles).toHaveLength(2)
      expect(firstDoc.querySelector('article > header')).toBeNull()
      expect(firstArticles[0].className).toContain('qf-user-message')
      expect(firstArticles[0].textContent).toContain('QUESTION_SENTINEL')
      expect(firstArticles[1].className).toContain('qf-assistant-message')
      expect(firstArticles[1].textContent).toContain('TARGET_ANSWER')
      expect(firstArticles[1].textContent).not.toContain('QuickForge')

      // 2) 选「仅导出回答」
      flushSync(() => buttons()[1].click())
      selectExportMenuMode('answers-only')
      await vi.waitFor(() => expect(click).toHaveBeenCalledTimes(2))
      expect(click.mock.instances[1].download).toMatch(/^Export Session Title-\d{8}-\d{6}\.html$/)
      const second = await readHtml(save.mock.calls[1][0])
      expect(second).toContain('LATEST_SENTINEL')
      expect(second).toContain('LAST_PART')
      expect(second).not.toMatch(/NEXT_QUESTION|PRIVATE_SENTINEL|QUESTION_SENTINEL|TARGET_ANSWER/)
      expect(new DOMParser().parseFromString(second, 'text/html').querySelectorAll('article')).toHaveLength(1)
      expect(fork).not.toHaveBeenCalled()
      expect(fetcher).not.toHaveBeenCalled()
    } finally {
      root.unmount()
    }
  })

  it('resolves windowed and compacted turn questions safely without leaking across system boundaries', async () => {
    vi.stubGlobal('Image', class { decode = async () => {} })
    const save = vi.fn<(blob: Blob) => string>(() => 'blob:turn')
    vi.stubGlobal('URL', class extends URL { static createObjectURL = save })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const config = { readOnly: false, disableFork: false, historyActionsDisabled: false, allowRollback: false, allowRetry: false, onCopyAnswer: vi.fn(), onForkFromMessage: vi.fn(), onRollbackFromMessage: vi.fn(), onRetryFromMessage: vi.fn() }
    const pasted = '/private/dir/spec.md'
    const fullMessages = [
      {
        role: 'user-with-attachments',
        timestamp: 10,
        content: `${pasted} check this`,
        details: { pastedFilePaths: [{ start: 0, end: pasted.length }] },
        attachments: [{ type: 'image', mimeType: 'image/png', content: pixel, path: secret, fileName: '/private/shot.png' }],
      },
      { role: 'user', timestamp: 11, details: { quickforgeCompaction: { kind: 'summary' } }, content: `<compact_summary>${secret}</compact_summary>` },
      { role: 'assistant', timestamp: 12, content: [{ type: 'text', text: 'WINDOWED_ANSWER' }], stopReason: 'stop' },
      { role: 'user', timestamp: 13, details: { quickforgeBackgroundCommand: { status: 'completed' } }, content: `<task-notification>${secret}</task-notification>` },
      { role: 'assistant', timestamp: 14, content: [{ type: 'text', text: 'BACKGROUND_REPORT' }], stopReason: 'stop' },
      { role: 'user', timestamp: 15, details: { quickforgeBotHeartbeat: { version: 1 } }, content: `[心跳] ${secret}` },
      { role: 'assistant', timestamp: 16, content: [{ type: 'text', text: 'HEARTBEAT_REPORT' }], stopReason: 'stop' },
    ] as unknown as AgentMessage[]
    const host = document.createElement('div')
    const root = createRoot(host)
    try {
      // 模拟窗口化：可见消息从 index=2 的 assistant 开始，提问在 fullMessages 的 index=0 且中间隔着 compaction
      flushSync(() => root.render(createElement(
        MessageActionsContext.Provider,
        { value: config },
        createElement(MessageList, {
          messages: fullMessages.slice(2),
          fullMessages,
          messageIndexOffset: 2,
          processScopeKey: 'workspace',
          enableNativeProcessFolding: true,
        }),
      )))
      const buttons = host.querySelectorAll<HTMLButtonElement>('[data-quickforge-action="export-answer"]')
      expect(buttons).toHaveLength(3)

      // 1) 窗口化 + 跨 compaction：仍能找到原用户提问并脱敏路径与附件
      flushSync(() => buttons[0].click())
      selectExportMenuMode('with-questions')
      await vi.waitFor(() => expect(click).toHaveBeenCalledTimes(1))
      const html0 = await readHtml(save.mock.calls[0][0])
      expect(html0).toContain('spec.md check this')
      expect(html0).toContain('WINDOWED_ANSWER')
      expect(html0).toContain(`data:image/png;base64,${pixel}`)
      expect(html0).not.toContain('/private/dir')
      expect(html0).not.toContain(secret)
      expect(new DOMParser().parseFromString(html0, 'text/html').querySelectorAll('article')).toHaveLength(2)

      // 2) 后台命令回调轮：无用户提问时直接导出回答，不弹菜单、不越界误带
      flushSync(() => buttons[1].click())
      expect(document.body.querySelector('[data-quickforge-export-mode]')).toBeNull()
      await vi.waitFor(() => expect(click).toHaveBeenCalledTimes(2))
      const html1 = await readHtml(save.mock.calls[1][0])
      expect(html1).toContain('BACKGROUND_REPORT')
      expect(html1).not.toContain('spec.md')
      expect(html1).not.toContain(secret)
      expect(new DOMParser().parseFromString(html1, 'text/html').querySelectorAll('article')).toHaveLength(1)

      // 3) Bot 心跳轮：同样直接导出回答、不越界误带用户提问
      flushSync(() => buttons[2].click())
      await vi.waitFor(() => expect(click).toHaveBeenCalledTimes(3))
      const html2 = await readHtml(save.mock.calls[2][0])
      expect(html2).toContain('HEARTBEAT_REPORT')
      expect(html2).not.toContain('spec.md')
      expect(html2).not.toContain(secret)
      expect(new DOMParser().parseFromString(html2, 'text/html').querySelectorAll('article')).toHaveLength(1)
    } finally {
      root.unmount()
    }
  })

  it('supports side-chat per-turn export when history actions are disabled and full side-chat export via downloadMessages', async () => {
    const save = vi.fn<(blob: Blob) => string>(() => 'blob:side-chat')
    vi.stubGlobal('URL', class extends URL { static createObjectURL = save })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const sideChatConfig = {
      readOnly: false,
      disableFork: true,
      historyActionsDisabled: true,
      allowRollback: false,
      allowRetry: false,
      sessionTitle: 'Side Chat Session token=PRIVATE_SENTINEL',
      onCopyAnswer: vi.fn(),
      onForkFromMessage: vi.fn(),
      onRollbackFromMessage: vi.fn(),
      onRetryFromMessage: vi.fn(),
    }
    const messages = [
      { role: 'user', timestamp: 101, content: 'SIDE_Q1' },
      { role: 'assistant', timestamp: 102, content: [{ type: 'text', text: 'SIDE_A1' }], stopReason: 'stop' },
      { role: 'user', timestamp: 103, content: 'SIDE_Q2' },
      { role: 'assistant', timestamp: 104, content: [{ type: 'text', text: 'SIDE_A2' }], stopReason: 'stop' },
    ] as unknown as AgentMessage[]
    const host = document.createElement('div')
    const root = createRoot(host)
    try {
      flushSync(() => root.render(createElement(
        MessageActionsContext.Provider,
        { value: sideChatConfig },
        createElement(MessageList, { messages, fullMessages: messages, processScopeKey: 'side-chat', enableNativeProcessFolding: true }),
      )))
      const forkButtons = host.querySelectorAll<HTMLButtonElement>('[data-quickforge-action="fork"]')
      const exportButtons = host.querySelectorAll<HTMLButtonElement>('[data-quickforge-action="export-answer"]')
      expect(forkButtons).toHaveLength(2)
      expect(forkButtons[0].disabled).toBe(true)
      expect(exportButtons).toHaveLength(2)
      expect(exportButtons[0].disabled).toBe(false)

      flushSync(() => exportButtons[1].click())
      selectExportMenuMode('with-questions')
      await vi.waitFor(() => expect(click).toHaveBeenCalledTimes(1))
      expect(click.mock.instances[0].download).toMatch(/^Side Chat Session token=\[REDACTED\]-\d{8}-\d{6}\.html$/)
      const turnHtml = await readHtml(save.mock.calls[0][0])
      const turnDoc = new DOMParser().parseFromString(turnHtml, 'text/html')
      expect(turnDoc.title).toBe('Side Chat Session token=[REDACTED]')
      expect(turnDoc.querySelector('main > header > h1')?.textContent).toBe('Side Chat Session token=[REDACTED]')
      expect(turnDoc.querySelector('main > header small')).toBeNull()
      expect(turnHtml).toContain('SIDE_Q2')
      expect(turnHtml).toContain('SIDE_A2')
      expect(turnHtml).not.toMatch(/PRIVATE_SENTINEL|SIDE_Q1|SIDE_A1/)

      const result = await downloadMessages(messages, sideChatConfig.sessionTitle, { suffix: 'Side chat' })
      expect(result.visible).toBe(4)
      expect(click).toHaveBeenCalledTimes(2)
      expect(click.mock.instances[1].download).toMatch(/^Side Chat Session token=\[REDACTED\]-Side chat-\d{8}-\d{6}\.html$/)
      const fullHtml = await readHtml(save.mock.calls[1][0])
      const fullDoc = new DOMParser().parseFromString(fullHtml, 'text/html')
      expect(fullDoc.title).toBe('Side Chat Session token=[REDACTED]')
      expect(fullDoc.querySelector('main > header small')).toBeNull()
      expect(fullDoc.querySelectorAll('article')).toHaveLength(4)
      expect(fullHtml).toContain('SIDE_Q1')
      expect(fullHtml).toContain('SIDE_A2')
      expect(fullHtml).not.toContain('PRIVATE_SENTINEL')

      const answersOnly = await downloadMessages(messages, sideChatConfig.sessionTitle, { suffix: 'Side chat', includeQuestions: false })
      expect(answersOnly.visible).toBe(2)
      expect(click).toHaveBeenCalledTimes(3)
      const answersOnlyHtml = await readHtml(save.mock.calls[2][0])
      expect(answersOnlyHtml).toContain('SIDE_A1')
      expect(answersOnlyHtml).toContain('SIDE_A2')
      expect(answersOnlyHtml).not.toMatch(/SIDE_Q1|SIDE_Q2/)

      const aborted = new AbortController()
      aborted.abort()
      await expect(downloadMessages(messages, 'Aborted', { suffix: 'Side chat', signal: aborted.signal })).rejects.toThrow()
      expect(click).toHaveBeenCalledTimes(3)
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
    expect(doc.querySelector('main > header small')).toBeNull()
    expect(doc.querySelector('.tool')?.textContent).not.toMatch(/privacy|隐私/i)
    expect(doc.querySelector('a[href],button:enabled,script,iframe,object')).toBeNull()
    expect(doc.querySelector('meta[http-equiv]')?.getAttribute('content')).toContain("default-src 'none'")

    const answersOnly = await buildTranscript('workspace', undefined, { includeQuestions: false })
    const answersOnlyHtml = await readHtml(answersOnly.blob)
    expect(answersOnly.visible).toBe(260)
    expect(answersOnlyHtml).not.toContain('FIRST')
    expect(answersOnlyHtml).toContain('LAST')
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
