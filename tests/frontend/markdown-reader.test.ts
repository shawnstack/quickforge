import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const monacoViewerMock = vi.hoisted(() => vi.fn())

vi.mock('../../src/components/workspace/MermaidDiagram', () => ({
  MermaidDiagram: ({ source }: { source: string }) => createElement('pre', null, source),
}))

vi.mock('../../src/components/workspace/MonacoCodeViewer', () => ({
  MonacoCodeViewer: (props: Record<string, unknown>) => {
    monacoViewerMock(props)
    return null
  },
}))

import { MarkdownReader } from '../../src/components/workspace/MarkdownReader'

describe('MarkdownReader', () => {
  beforeEach(() => {
    monacoViewerMock.mockClear()
  })

  it('renders Markdown image syntax with a workspace-relative source', () => {
    const markup = renderToStaticMarkup(createElement(MarkdownReader, {
      projectId: 'project 1',
      path: 'docs/guide.md',
      content: '![数据流水线](docs_flow.svg)',
      language: 'markdown',
      mode: 'preview',
    }))

    expect(markup).toContain('<img')
    expect(markup).toContain('alt="数据流水线"')
    expect(markup).toContain('src="/api/workspace/preview/project%201/docs/docs_flow.svg"')
  })

  it('renders inline and display LaTeX math in workspace Markdown preview without emphasis corruption', () => {
    const markup = renderToStaticMarkup(createElement(MarkdownReader, {
      projectId: 'project',
      path: 'docs/formula.md',
      content: [
        '行内公式：$p,\\; F(p)$ 与 $\\mathcal{H}_u(c)$。',
        '',
        '$$',
        '\\mathcal{H}_u(c) = \\sum_{\\tau \\le t} \\gamma^{t-\\tau} c_{u,\\tau}, \\quad \\gamma \\in (0, 1)',
        '$$',
      ].join('\n'),
      language: 'markdown',
      mode: 'preview',
    }))

    expect(markup).toContain('class="katex"')
    expect(markup).toContain('katex-display')
    expect(markup).not.toContain('katex-error')
    expect(markup).not.toContain('<em>')
    expect(markup).not.toContain('$$')
    expect(markup).not.toContain('>;<')
  })

  it('does not render raw HTML from workspace Markdown', () => {
    const markup = renderToStaticMarkup(createElement(MarkdownReader, {
      projectId: 'project',
      path: 'README.md',
      content: '<script>alert(1)</script>',
      language: 'markdown',
      mode: 'preview',
    }))

    expect(markup).not.toContain('<script>')
  })

  it('forwards distinct projectId values to MonacoCodeViewer in source mode for same-named Markdown files', () => {
    renderToStaticMarkup(createElement(MarkdownReader, {
      projectId: 'project-alpha',
      path: 'README.md',
      content: '# Alpha',
      language: 'markdown',
      mode: 'source',
    }))

    renderToStaticMarkup(createElement(MarkdownReader, {
      projectId: 'project-beta',
      path: 'README.md',
      content: '# Beta',
      language: 'markdown',
      mode: 'source',
    }))

    expect(monacoViewerMock).toHaveBeenCalledTimes(2)
    expect(monacoViewerMock.mock.calls[0]?.[0]).toMatchObject({
      projectId: 'project-alpha',
      path: 'README.md',
      content: '# Alpha',
      language: 'markdown',
    })
    expect(monacoViewerMock.mock.calls[1]?.[0]).toMatchObject({
      projectId: 'project-beta',
      path: 'README.md',
      content: '# Beta',
      language: 'markdown',
    })
    expect(monacoViewerMock.mock.calls[0]?.[0]?.projectId).not.toBe(
      monacoViewerMock.mock.calls[1]?.[0]?.projectId,
    )
  })
})
