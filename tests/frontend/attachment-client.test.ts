import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  resolveAttachmentPayload,
  resolveAttachmentsForDraft,
  resolveMessagesForUpload,
} from '../../src/components/chat/surface/attachment-client'
import type { Attachment } from '../../src/components/chat/surface/ChatTypes'

const fetchMock = vi.fn()

function projected(overrides: Partial<Attachment> = {}): Attachment {
  return {
    id: 'image_1',
    type: 'image',
    fileName: 'image.png',
    mimeType: 'image/png',
    size: 3,
    assetUrl: '/api/sessions/s/attachments/image_1',
    ...overrides,
  }
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('attachment client resolution', () => {
  it('returns local attachments without a request', async () => {
    const local = projected({ content: 'AAAA' })
    await expect(resolveAttachmentPayload(local)).resolves.toBe(local)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('materializes content and extracted text from the asset endpoint', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ content: 'BBBB', preview: 'BBBB', extractedText: 'hello' }),
    })

    const resolved = await resolveAttachmentPayload(projected())
    expect(fetchMock).toHaveBeenCalledWith('/api/sessions/s/attachments/image_1', { credentials: 'same-origin' })
    expect(resolved).toMatchObject({ content: 'BBBB', extractedText: 'hello' })
  })

  it('rejects a failed fetch', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 404 })
    await expect(resolveAttachmentPayload(projected())).rejects.toThrow('HTTP 404')
  })

  it('resolves every attachment in a draft', async () => {
    fetchMock.mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => ({ content: url.endsWith('a') ? 'AAAA' : 'BBBB' }),
    }))

    const resolved = await resolveAttachmentsForDraft([
      projected({ id: 'a', assetUrl: '/attachments/a' }),
      projected({ id: 'b', assetUrl: '/attachments/b' }),
    ])
    expect(resolved?.map((attachment) => attachment.content)).toEqual(['AAAA', 'BBBB'])
  })

  it('rehydrates only user-with-attachments messages for upload', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ content: 'CCCC' }) })
    const assistant = { role: 'assistant', content: [{ type: 'text', text: 'hi' }], timestamp: 1 } as never
    const user = {
      role: 'user-with-attachments',
      content: 'look',
      timestamp: 2,
      attachments: [projected()],
    } as never

    const resolved = await resolveMessagesForUpload([assistant, user])
    expect(resolved[0]).toBe(assistant)
    expect((resolved[1] as { attachments: Attachment[] }).attachments[0].content).toBe('CCCC')
  })
})

/**
 * 大工具结果按需加载：出站投影截断正文，fork 前必须还原——新会话不能把
 * 「…[输出过长，已截断]」占位当成真内容写进去。取不到时保留占位、不丢消息。
 */
describe('truncated tool result resolution (fork upload)', () => {
  function truncatedToolResult(url = '/api/sessions/s/messages/7/tool-result') {
    return {
      role: 'toolResult',
      toolCallId: 'c1',
      toolName: 't',
      timestamp: 0,
      content: [{ type: 'text', text: 'head…', truncated: true, originalLength: 90000, fullTextUrl: url }],
    } as never
  }
  const blockText = (message: unknown) => (message as { content: { text: string }[] }).content[0].text

  it('is a no-op for messages that carry no truncated block (same references, no request)', async () => {
    const plain = { role: 'toolResult', toolCallId: 'c', timestamp: 0, content: [{ type: 'text', text: 'small' }] } as never
    const resolved = await resolveMessagesForUpload([plain])
    expect(resolved[0]).toBe(plain)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('replaces the placeholder with the full text fetched from the URL it pointed at', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ seq: 7, text: 'FULL'.repeat(20000) }) })
    const resolved = await resolveMessagesForUpload([truncatedToolResult()])
    expect(fetchMock).toHaveBeenCalledWith('/api/sessions/s/messages/7/tool-result', { credentials: 'same-origin' })
    expect(blockText(resolved[0])).toBe('FULL'.repeat(20000))
    expect((resolved[0] as { content: { truncated?: boolean }[] }).content[0].truncated).toBeUndefined()
  })

  it('keeps the placeholder when the full text cannot be fetched (never drops the message, never fabricates)', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    const original = truncatedToolResult('/api/sessions/s/messages/501/tool-result')
    const resolved = await resolveMessagesForUpload([original])
    expect(blockText(resolved[0])).toBe('head…')
    expect((resolved[0] as { content: { truncated?: boolean }[] }).content[0].truncated).toBe(true)
  })

  it('keeps the placeholder when the request throws', async () => {
    fetchMock.mockRejectedValue(new TypeError('network down'))
    const resolved = await resolveMessagesForUpload([truncatedToolResult('/api/sessions/s/messages/502/tool-result')])
    expect(blockText(resolved[0])).toBe('head…')
  })

  it('caches the full text per URL so repeated expansions do not re-fetch', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ text: 'once' }) })
    const url = '/api/sessions/s/messages/42/tool-result'
    await resolveMessagesForUpload([truncatedToolResult(url)])
    await resolveMessagesForUpload([truncatedToolResult(url)])
    expect(fetchMock.mock.calls.filter(([u]) => u === url)).toHaveLength(1)
  })

  it('leaves other blocks in the same message untouched', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ text: 'full' }) })
    const message = {
      role: 'toolResult', toolCallId: 'c', timestamp: 0,
      content: [{ type: 'image', data: 'img' }, { type: 'text', text: 'head', truncated: true, fullTextUrl: '/api/sessions/s/messages/1/tool-result' }],
    } as never
    const resolved = await resolveMessagesForUpload([message])
    const content = (resolved[0] as { content: unknown[] }).content
    expect(content[0]).toEqual({ type: 'image', data: 'img' })
    expect(content[1]).toEqual({ type: 'text', text: 'full' })
  })
})
