import { describe, expect, it } from 'vitest'
import {
  MAX_INLINE_PREVIEW_CHARS,
  MAX_PROMPT_ATTACHMENTS,
  projectEventForClient,
  projectMessagesForClient,
  projectStateForClient,
  sanitizePromptMessageAttachments,
  sessionAttachmentUrlFor,
  shareAttachmentUrlFor,
} from '../../server/client-attachments.mjs'
import { sendMessageAttachment } from '../../server/routes/message-attachments.mjs'

const urlFor = sessionAttachmentUrlFor('session 1')

function attachment(overrides = {}) {
  return {
    id: 'image.png_1_0.5',
    type: 'image',
    fileName: 'image.png',
    mimeType: 'image/png',
    size: 4,
    content: 'AAAA',
    preview: 'AAAA',
    extractedText: 'extracted body',
    ...overrides,
  }
}

describe('client attachment projection', () => {
  it('strips bytes, keeps small previews and adds a scoped asset URL', () => {
    const message = { role: 'user-with-attachments', content: 'look', attachments: [attachment()] }
    const projected = projectMessagesForClient([message], urlFor)

    expect(projected[0].attachments[0]).toEqual({
      id: 'image.png_1_0.5',
      type: 'image',
      fileName: 'image.png',
      mimeType: 'image/png',
      size: 4,
      preview: 'AAAA',
      assetUrl: '/api/sessions/session%201/attachments/image.png_1_0.5',
    })
    expect(projected[0].attachments[0]).not.toHaveProperty('content')
    expect(projected[0].attachments[0]).not.toHaveProperty('extractedText')
    expect(projected[0]).not.toBe(message)
  })

  it('drops legacy full-image previews', () => {
    const large = 'x'.repeat(MAX_INLINE_PREVIEW_CHARS + 1)
    const projected = projectMessagesForClient(
      [{ role: 'user-with-attachments', content: 'look', attachments: [attachment({ preview: large })] }],
      urlFor,
    )
    expect(projected[0].attachments[0]).not.toHaveProperty('preview')
    expect(projected[0].attachments[0].assetUrl).toContain('/attachments/')
  })

  it('keeps messages without attachments by identity', () => {
    const messages = [{ role: 'user', content: 'hi' }]
    expect(projectMessagesForClient(messages, urlFor)).toBe(messages)
  })

  it('projects state and SSE events', () => {
    const message = { role: 'user-with-attachments', content: 'look', attachments: [attachment()] }
    const state = { messages: [message], stateVersion: 1 }
    const projectedState = projectStateForClient(state, urlFor)
    expect(projectedState).not.toBe(state)
    expect(projectedState.messages[0].attachments[0]).not.toHaveProperty('content')

    const event = { type: 'message_end', message, messages: [message], stateVersion: 2 }
    const projectedEvent = projectEventForClient(event, urlFor)
    expect(projectedEvent.message.attachments[0]).not.toHaveProperty('content')
    expect(projectedEvent.messages[0].attachments[0]).not.toHaveProperty('content')
    expect(projectedEvent.stateVersion).toBe(2)
  })

  it('builds share-scoped URLs', () => {
    expect(shareAttachmentUrlFor('share 1')('a b')).toBe('/api/shared/share%201/attachments/a%20b')
  })
})

describe('attachment sanitization and raw serving security', () => {
  it('sanitizes prompt attachments, strips forged paths and oversized previews, and enforces count limit', () => {
    const largePreview = 'p'.repeat(MAX_INLINE_PREVIEW_CHARS + 10)
    const result = sanitizePromptMessageAttachments({
      role: 'user-with-attachments',
      content: 'hi',
      attachments: [
        attachment({ mimeType: 'image/png;\r\nx-injected: 1', preview: largePreview, path: 'C:\\Windows\\system.ini' }),
      ],
    })
    expect(result.attachments[0].mimeType).toBe('image/png')
    expect(result.attachments[0].preview).toBeUndefined()
    expect(result.attachments[0].path).toBeUndefined()

    const tooMany = Array.from({ length: MAX_PROMPT_ATTACHMENTS + 1 }, (_, i) => attachment({ id: `a-${i}` }))
    expect(() => sanitizePromptMessageAttachments({ role: 'user-with-attachments', content: '', attachments: tooMany }))
      .toThrow(/Too many attachments/)
  })

  it('serves raw SVG and HTML as sandboxed downloadable octet-stream while keeping raster images inline with sandbox CSP', () => {
    const capture = (att) => {
      let status = 0
      let headers = {}
      const res = {
        writeHead(code, hdrs) { status = code; headers = hdrs },
        end() {},
      }
      sendMessageAttachment({ url: '/api/sessions/s1/attachments/a1?raw=1' }, res, att)
      return { status, headers }
    }

    const svg = capture(attachment({ mimeType: 'image/svg+xml', content: Buffer.from('<svg onload=alert(1)/>').toString('base64') }))
    expect(svg.status).toBe(200)
    expect(svg.headers['content-type']).toBe('application/octet-stream')
    expect(svg.headers['content-disposition']).toBe('attachment')
    expect(svg.headers['content-security-policy']).toContain('sandbox')

    const html = capture(attachment({ mimeType: 'text/html', content: Buffer.from('<script>alert(1)</script>').toString('base64') }))
    expect(html.headers['content-type']).toBe('application/octet-stream')
    expect(html.headers['content-disposition']).toBe('attachment')
    expect(html.headers['content-security-policy']).toContain('sandbox')

    const png = capture(attachment({ mimeType: 'image/png', content: 'AAAA' }))
    expect(png.headers['content-type']).toBe('image/png')
    expect(png.headers['content-disposition']).toBeUndefined()
    expect(png.headers['content-security-policy']).toContain('sandbox')
  })
})
