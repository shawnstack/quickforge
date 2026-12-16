// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type MockPdfPage = {
  getViewport: ReturnType<typeof vi.fn>
  render: ReturnType<typeof vi.fn>
}

type MockPdfDoc = {
  tag: string
  numPages: number
  getPage: ReturnType<typeof vi.fn>
  pages: MockPdfPage[]
}

const mocks = vi.hoisted(() => ({
  pdfDocs: [] as MockPdfDoc[],
  pdfGetDocument: vi.fn(),
  docxRenderAsync: vi.fn(),
  xlsxRead: vi.fn(),
}))

function encodeText(value: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(value)
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
}

function decodeBytes(value: ArrayBuffer | Uint8Array): string {
  const view = value instanceof Uint8Array ? value : new Uint8Array(value)
  return new TextDecoder().decode(view)
}

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: (params: { data: Uint8Array }) => {
    mocks.pdfGetDocument(params)
    const tag = decodeBytes(params.data)
    if (tag.startsWith('PDF-BAD')) {
      return {
        promise: Promise.reject(new Error(`Invalid PDF: ${tag}`)),
        destroy: vi.fn(),
      }
    }
    const page: MockPdfPage = {
      getViewport: vi.fn(({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale })),
      render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
    }
    const doc: MockPdfDoc = {
      tag,
      numPages: 1,
      pages: [page],
      getPage: vi.fn(async () => page),
    }
    mocks.pdfDocs.push(doc)
    return {
      promise: Promise.resolve(doc),
      destroy: vi.fn(),
    }
  },
}))

vi.mock('docx-preview', () => ({
  renderAsync: async (data: ArrayBuffer, body: HTMLElement) => {
    const tag = decodeBytes(data)
    mocks.docxRenderAsync(tag)
    if (!tag.startsWith('DOCX:')) {
      throw new Error(`Invalid DOCX zip: ${tag}`)
    }
    const el = document.createElement('div')
    el.textContent = tag
    body.appendChild(el)
  },
}))

vi.mock('xlsx', () => ({
  read: (data: ArrayBuffer) => {
    const tag = decodeBytes(data)
    mocks.xlsxRead(tag)
    if (!tag.startsWith('XLSX:')) {
      throw new Error(`Invalid XLSX workbook: ${tag}`)
    }
    return {
      SheetNames: ['Sheet1'],
      Sheets: { Sheet1: { tag } },
    }
  },
  utils: {
    sheet_to_json: (worksheet: { tag: string }) => [[worksheet.tag]],
  },
}))

import { WorkspaceDocumentContent } from '@/components/workspace/WorkspaceDocumentContent'
import { t } from '@/lib/i18n'

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function okCheckResponse(): Response {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    json: async () => ({ ok: true }),
  } as Response
}

function okBinaryResponse(text: string): Response {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    arrayBuffer: async () => encodeText(text),
  } as Response
}

async function flushAsync() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

describe('WorkspaceDocumentContent switching, reload and race protection', () => {
  let container: HTMLDivElement
  let root: Root
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    mocks.pdfDocs.length = 0
    mocks.pdfGetDocument.mockClear()
    mocks.docxRenderAsync.mockClear()
    mocks.xlsxRead.mockClear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('re-renders getPage(1) when switching PDF path on the same WorkspaceDocumentContent', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('__quickforge_check=1')) return okCheckResponse()
      if (url.includes('/a.pdf')) return okBinaryResponse('PDF-A')
      if (url.includes('/b.pdf')) return okBinaryResponse('PDF-B')
      throw new Error(`Unexpected URL: ${url}`)
    }) as typeof fetch

    await act(async () => {
      root.render(createElement(WorkspaceDocumentContent, { projectId: 'p1', path: 'a.pdf', format: 'pdf' }))
    })
    await flushAsync()

    const pdfA = mocks.pdfDocs.find((doc) => doc.tag === 'PDF-A')
    expect(pdfA).toBeDefined()
    expect(pdfA?.getPage).toHaveBeenCalledWith(1)

    await act(async () => {
      root.render(createElement(WorkspaceDocumentContent, { projectId: 'p1', path: 'b.pdf', format: 'pdf' }))
    })
    await flushAsync()

    const pdfB = mocks.pdfDocs.find((doc) => doc.tag === 'PDF-B')
    expect(pdfB).toBeDefined()
    expect(pdfB?.getPage).toHaveBeenCalledWith(1)
  })

  it('re-renders getPage(1) when reloadNonce increments for the same PDF path', async () => {
    let fetchCount = 0
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('__quickforge_check=1')) return okCheckResponse()
      fetchCount += 1
      return okBinaryResponse(fetchCount === 1 ? 'PDF-V1' : 'PDF-V2')
    }) as typeof fetch

    await act(async () => {
      root.render(createElement(WorkspaceDocumentContent, { projectId: 'p1', path: 'a.pdf', format: 'pdf', reloadNonce: 0 }))
    })
    await flushAsync()

    const pdfV1 = mocks.pdfDocs.find((doc) => doc.tag === 'PDF-V1')
    expect(pdfV1?.getPage).toHaveBeenCalledWith(1)

    await act(async () => {
      root.render(createElement(WorkspaceDocumentContent, { projectId: 'p1', path: 'a.pdf', format: 'pdf', reloadNonce: 1 }))
    })
    await flushAsync()

    const pdfV2 = mocks.pdfDocs.find((doc) => doc.tag === 'PDF-V2')
    expect(pdfV2).toBeDefined()
    expect(pdfV2?.getPage).toHaveBeenCalledWith(1)
  })

  it('enters loading immediately on a.pdf -> b.docx switch, never feeds PDF bytes to DocxDocument, and renders b.docx cleanly', async () => {
    const docxCheckDeferred = createDeferred<Response>()
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/a.pdf') && url.includes('__quickforge_check=1')) return okCheckResponse()
      if (url.includes('/a.pdf')) return okBinaryResponse('PDF-A')
      if (url.includes('/b.docx') && url.includes('__quickforge_check=1')) return docxCheckDeferred.promise
      if (url.includes('/b.docx')) return okBinaryResponse('DOCX:valid-b')
      throw new Error(`Unexpected URL: ${url}`)
    }) as typeof fetch

    await act(async () => {
      root.render(createElement(WorkspaceDocumentContent, { projectId: 'p1', path: 'a.pdf', format: 'pdf' }))
    })
    await flushAsync()
    expect(mocks.pdfDocs.find((doc) => doc.tag === 'PDF-A')?.getPage).toHaveBeenCalledWith(1)

    await act(async () => {
      root.render(createElement(WorkspaceDocumentContent, { projectId: 'p1', path: 'b.docx', format: 'docx' }))
    })
    await flushAsync()

    expect(container.textContent).toContain(t('workspaceDocumentLoading'))
    expect(mocks.docxRenderAsync).not.toHaveBeenCalled()
    expect(container.textContent).not.toContain('Invalid DOCX zip')

    docxCheckDeferred.resolve(okCheckResponse())
    await flushAsync()

    expect(mocks.docxRenderAsync).toHaveBeenCalledTimes(1)
    expect(mocks.docxRenderAsync).toHaveBeenCalledWith('DOCX:valid-b')
    expect(container.textContent).toContain('DOCX:valid-b')
    expect(container.textContent).not.toContain('Invalid DOCX zip')
  })

  it('ignores late-arriving A arrayBuffer response after switching to B', async () => {
    const lateArrayBufferA = createDeferred<ArrayBuffer>()
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('__quickforge_check=1')) return okCheckResponse()
      if (url.includes('/a.pdf')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          arrayBuffer: () => lateArrayBufferA.promise,
        } as Response
      }
      if (url.includes('/b.pdf')) return okBinaryResponse('PDF-B')
      throw new Error(`Unexpected URL: ${url}`)
    }) as typeof fetch

    await act(async () => {
      root.render(createElement(WorkspaceDocumentContent, { projectId: 'p1', path: 'a.pdf', format: 'pdf' }))
    })
    await flushAsync()

    await act(async () => {
      root.render(createElement(WorkspaceDocumentContent, { projectId: 'p1', path: 'b.pdf', format: 'pdf' }))
    })
    await flushAsync()

    expect(mocks.pdfDocs.map((doc) => doc.tag)).toEqual(['PDF-B'])
    expect(mocks.pdfDocs[0]?.getPage).toHaveBeenCalledWith(1)

    lateArrayBufferA.resolve(encodeText('PDF-A-LATE'))
    await flushAsync()

    expect(mocks.pdfDocs.map((doc) => doc.tag)).toEqual(['PDF-B'])
  })

  it('ignores late-arriving A check error json response after switching to B', async () => {
    const lateJsonA = createDeferred<{ error: string }>()
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/a.pdf') && url.includes('__quickforge_check=1')) {
        return {
          ok: false,
          status: 500,
          statusText: 'Internal Server Error',
          json: () => lateJsonA.promise,
        } as Response
      }
      if (url.includes('/b.pdf') && url.includes('__quickforge_check=1')) return okCheckResponse()
      if (url.includes('/b.pdf')) return okBinaryResponse('PDF-B')
      throw new Error(`Unexpected URL: ${url}`)
    }) as typeof fetch

    await act(async () => {
      root.render(createElement(WorkspaceDocumentContent, { projectId: 'p1', path: 'a.pdf', format: 'pdf' }))
    })
    await flushAsync()

    await act(async () => {
      root.render(createElement(WorkspaceDocumentContent, { projectId: 'p1', path: 'b.pdf', format: 'pdf' }))
    })
    await flushAsync()

    expect(mocks.pdfDocs.map((doc) => doc.tag)).toEqual(['PDF-B'])

    lateJsonA.resolve({ error: 'late-a-error' })
    await flushAsync()

    expect(container.textContent).not.toContain('late-a-error')
    expect(mocks.pdfDocs.map((doc) => doc.tag)).toEqual(['PDF-B'])
  })

  it('clears previous parse error on reload for pdf, docx and excel', async () => {
    const payloads = [
      'PDF-BAD', 'PDF-GOOD',
      'BAD-DOCX', 'DOCX:recovered',
      'BAD-XLSX', 'XLSX:recovered',
    ]
    let index = 0
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('__quickforge_check=1')) return okCheckResponse()
      return okBinaryResponse(payloads[index++] ?? '')
    }) as typeof fetch

    await act(async () => {
      root.render(createElement(WorkspaceDocumentContent, { projectId: 'p1', path: 'a.pdf', format: 'pdf', reloadNonce: 0 }))
    })
    await flushAsync()
    expect(container.textContent).toContain('Invalid PDF: PDF-BAD')

    await act(async () => {
      root.render(createElement(WorkspaceDocumentContent, { projectId: 'p1', path: 'a.pdf', format: 'pdf', reloadNonce: 1 }))
    })
    await flushAsync()
    expect(container.textContent).not.toContain('Invalid PDF: PDF-BAD')
    expect(mocks.pdfDocs.find((doc) => doc.tag === 'PDF-GOOD')?.getPage).toHaveBeenCalledWith(1)

    await act(async () => {
      root.render(createElement(WorkspaceDocumentContent, { projectId: 'p1', path: 'a.docx', format: 'docx', reloadNonce: 0 }))
    })
    await flushAsync()
    expect(container.textContent).toContain('Invalid DOCX zip: BAD-DOCX')

    await act(async () => {
      root.render(createElement(WorkspaceDocumentContent, { projectId: 'p1', path: 'a.docx', format: 'docx', reloadNonce: 1 }))
    })
    await flushAsync()
    expect(container.textContent).not.toContain('Invalid DOCX zip')
    expect(container.textContent).toContain('DOCX:recovered')

    await act(async () => {
      root.render(createElement(WorkspaceDocumentContent, { projectId: 'p1', path: 'a.xlsx', format: 'excel', reloadNonce: 0 }))
    })
    await flushAsync()
    expect(container.textContent).toContain('Invalid XLSX workbook: BAD-XLSX')

    await act(async () => {
      root.render(createElement(WorkspaceDocumentContent, { projectId: 'p1', path: 'a.xlsx', format: 'excel', reloadNonce: 1 }))
    })
    await flushAsync()
    expect(container.textContent).not.toContain('Invalid XLSX workbook')
    expect(container.textContent).toContain('XLSX:recovered')
  })

  it('isolates WorkspaceDocumentContent instances by activePanelTab.id in WorkspaceInspector', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/components/workspace/WorkspaceInspector.tsx'), 'utf8')
    expect(source).toMatch(/<WorkspaceDocumentContent\s+key=\{activePanelTab\.id\}/)
  })
})
