// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sessionExportPage } from '../../server/routes/session-export.mjs'
import { historyPages } from '../../src/components/chat/export/history'
import { buildTranscript, downloadTranscript } from '../../src/components/chat/export/download'
import { freezeMarkup } from '../../src/components/chat/export/render'

vi.mock('katex/dist/katex.min.css?raw', async () => ({ default: (await import('node:fs')).readFileSync('node_modules/katex/dist/katex.min.css', 'utf8') }))

const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const secret = 'PRIVATE_SENTINEL'
const rich = `| x | y |\n|---|---|\n| 1 | 2 |\n\n\`\`\`js\nconst answer = 42\n\`\`\`\n\n$\\frac{1}{2}$\n\n<card title="图表"><stat label="结果" value="42"/><trend values="3,5,4"/><bars><part label="甲" value="25"/><part label="乙" value="40"/></bars><details title="更多">展开内容</details><button submit>确认</button></card>\n\n![external](https://untrusted.invalid/b) [link](javascript:alert(1)) <script>alert(1)</script>\n\n<next>${secret}</next>`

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
    const html = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = reject
      reader.readAsText(blob)
    })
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
