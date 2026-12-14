import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadSurfaceAttachment } from '../../src/components/chat/surface/attachment-loader'
import {
  DEFAULT_MAX_FILE_SIZE,
  DEFAULT_MAX_FILES,
  DEFAULT_MAX_TOTAL_FILE_SIZE,
  filterFilesByLimits,
} from '../../src/components/chat/surface/message-editor-helpers'
import {
  getAttachmentThumbnail,
  retainAttachmentThumbnail,
} from '../../src/components/chat/surface/attachment-client'
import { editMessageAndResend } from '../../src/components/chat/panel-host/helpers'

describe('attachments and commands hardening (frontend)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('omits duplicate preview base64 for large images above 128KB', async () => {
    const bytes = new Uint8Array(110 * 1024)
    bytes.fill(7)
    const file = new File([bytes], 'large.png', { type: 'image/png' })
    const attachment = await loadSurfaceAttachment(file)
    expect(attachment.type).toBe('image')
    expect(attachment.content.length).toBeGreaterThan(128 * 1024)
    expect(attachment.preview).toBeUndefined()
  })

  it('flags totalSizeExceeded when batch exceeds total attachment size cap', () => {
    const decision = filterFilesByLimits(
      [{ size: 18 * 1024 * 1024 }, { size: 18 * 1024 * 1024 }],
      0,
      DEFAULT_MAX_FILES,
      DEFAULT_MAX_FILE_SIZE,
      0,
      DEFAULT_MAX_TOTAL_FILE_SIZE,
    )
    expect(decision.countExceeded).toBe(false)
    expect(decision.oversized).toEqual([])
    expect(decision.accepted).toHaveLength(1)
    expect(decision.totalSizeExceeded).toBe(true)
  })

  it('defers ObjectURL revocation for retained thumbnails and cleans failed queue slots on retry', async () => {
    let urlSeq = 0
    const revoked: string[] = []
    vi.stubGlobal('URL', {
      createObjectURL: () => `blob:thumb-${++urlSeq}`,
      revokeObjectURL: (url: string) => { revoked.push(url) },
    })
    vi.stubGlobal('createImageBitmap', async () => ({ width: 100, height: 100, close: vi.fn() }))
    vi.stubGlobal('document', {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: vi.fn() }),
        toBlob: (cb: (blob: Blob | null) => void) => cb(new Blob(['ok'], { type: 'image/webp' })),
      }),
    })

    let failOnce = true
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('retry-item') && failOnce) {
        failOnce = false
        return { ok: false, status: 500 }
      }
      return { ok: true, blob: async () => new Blob(['img']) }
    }))

    await expect(getAttachmentThumbnail('/api/sessions/s/attachments/retry-item')).rejects.toThrow('HTTP 500')
    const retainedUrl = await getAttachmentThumbnail('/api/sessions/s/attachments/retry-item')
    const release = retainAttachmentThumbnail('/api/sessions/s/attachments/retry-item')

    for (let i = 0; i < 45; i += 1) {
      await getAttachmentThumbnail(`/api/sessions/s/attachments/fill-${i}`)
    }
    expect(revoked).not.toContain(retainedUrl)

    release()
    expect(revoked).toContain(retainedUrl)
  })

  it('rehydrates projected attachments before rollback and forwards them on editMessageAndResend', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ content: 'REAL_BYTES', extractedText: 'doc text' }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const sent: Array<{ text: string; attachments: unknown[] }> = []
    const editor = {
      onSend: (text: string, attachments: unknown[]) => { sent.push({ text, attachments }) },
    }
    const panel = {
      querySelector: (selector: string) => (selector === '.qf-message-editor' ? editor : null),
    } as unknown as HTMLElement

    const callOrder: string[] = []
    fetchMock.mockImplementationOnce(async () => {
      callOrder.push('fetch')
      return { ok: true, json: async () => ({ content: 'REAL_BYTES', extractedText: 'doc text' }) }
    })

    const setCaps = vi.fn()
    const setRefs = vi.fn()
    const agent = {
      state: {
        messages: [
          {
            role: 'user-with-attachments',
            content: 'old text',
            attachments: [
              {
                id: 'att-1',
                type: 'image',
                fileName: 'pic.png',
                mimeType: 'image/png',
                size: 10,
                assetUrl: '/api/sessions/s1/attachments/att-1',
              },
            ],
            details: {
              selectedCapabilities: [{ type: 'plugin', pluginName: 'documents', name: 'documents', label: 'Docs' }],
              contextReferences: [{ type: 'file', projectId: 'p1', path: 'src/a.ts' }],
            },
          },
        ],
      },
      setNextPromptCapabilities: setCaps,
      setNextPromptContextReferences: setRefs,
    } as never

    const ok = await editMessageAndResend({
      panel,
      agent,
      messageIndex: 0,
      text: 'edited text',
      rollback: async () => {
        callOrder.push('rollback')
        return true
      },
    })

    expect(ok).toBe(true)
    expect(callOrder).toEqual(['fetch', 'rollback'])
    expect(setCaps).toHaveBeenCalledWith([{ type: 'plugin', pluginName: 'documents', name: 'documents', label: 'Docs' }])
    expect(setRefs).toHaveBeenCalledWith([{ type: 'file', projectId: 'p1', path: 'src/a.ts' }])
    expect(sent).toHaveLength(1)
    expect(sent[0].text).toBe('edited text')
    expect(sent[0].attachments).toMatchObject([{ id: 'att-1', content: 'REAL_BYTES' }])
  })
})
