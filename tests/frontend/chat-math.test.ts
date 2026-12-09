import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { KatexOptions } from 'katex'

import { KatexMath, clearKatexHtmlCache } from '../../src/components/chat/surface/KatexMath'
import { MarkdownBlock, clearMarkdownElementCache } from '../../src/components/chat/surface/Markdown'

vi.mock('@/lib/i18n', () => ({
  t: (key: string) => key,
}))

const markdownRenderCalls: unknown[] = vi.hoisted(() => [] as unknown[])
vi.mock('react-markdown', async (importOriginal) => {
  const actual = await importOriginal<{ default: (options: unknown) => unknown }>()
  const real = actual.default
  const wrapped = (options: unknown) => {
    markdownRenderCalls.push(options)
    return real(options)
  }
  return { default: wrapped }
})

const katexStub = vi.hoisted(() => ({ fail: false }))
vi.mock('katex', async (importOriginal) => {
  const actual = await importOriginal<typeof import('katex')>()
  const real = actual.default
  return {
    default: {
      renderToString: (expression: string, options?: KatexOptions) => {
        if (katexStub.fail) throw new Error('katex stub failure')
        return real.renderToString(expression, options)
      },
    },
  }
})

function renderMarkdown(content: string) {
  return renderToStaticMarkup(createElement(MarkdownBlock, { content }))
}

describe('chat math parity with the legacy markdown-block renderer', () => {
  it('renders inline dollar math with KaTeX', () => {
    const markup = renderMarkdown('value $x^2$ here')

    expect(markup).toContain('class="katex"')
    expect(markup).not.toContain('katex-display')
    expect(markup).toContain('<p>')
  })

  it('renders a lone double-dollar paragraph as display math in a my-4 container', () => {
    const markup = renderMarkdown('$$\\int_0^1 x\\,dx$$')

    expect(markup).toContain('katex-display')
    expect(markup).toContain('class="quickforge-katex-scroll my-4"')
    expect(markup).not.toContain('<p><div')
  })

  it('renders backslash-paren inline and backslash-bracket display math via placeholder tokens', () => {
    const inline = renderMarkdown('mass \\(E=mc^2\\) energy')
    expect(inline).toContain('class="katex"')
    expect(inline).not.toContain('katex-display')
    expect(inline).not.toContain('\\(')

    const display = renderMarkdown('前文\n\n\\[E=mc^2\\]\n\n后文')
    expect(display).toContain('katex-display')
    expect(display).toContain('class="quickforge-katex-scroll my-4"')
    expect(display).not.toContain('<p><div')
  })

  it('renders mid-line double-dollar as display math between paragraphs', () => {
    const markup = renderMarkdown('a $$E=mc^2$$ b')

    expect(markup).toContain('katex-display')
    expect(markup).toContain('class="quickforge-katex-scroll my-4"')
    expect(markup).toContain('<p>a </p>')
    expect(markup).toContain('<p> b</p>')
    expect(markup).not.toContain('<p>a <div')
  })

  it('keeps an unclosed mid-line double-dollar literal', () => {
    const markup = renderMarkdown('a $$x b')

    expect(markup).not.toContain('katex')
    expect(markup).toContain('$$x b')
  })

  it('does not treat double-dollar as display math when the content holds a dollar', () => {
    const markup = renderMarkdown('a $$a$b$$ c')

    expect(markup).not.toContain('katex-display')
  })

  it('does not render math inside fenced, indented or inline code', () => {
    const markup = renderMarkdown('```\n$x$ and \\(x\\)\n```\n\n    $x$ indented\n\ninline `$x$` and `\\(x\\)` stay code')

    expect(markup).not.toContain('katex')
    expect(markup).toContain('$x$')
    expect(markup).toContain('\\(x\\)')
  })

  it('keeps currency-like dollar text literal', () => {
    const markup = renderMarkdown('价格 $5 和 $6 之间')

    expect(markup).not.toContain('katex')
    expect(markup).toContain('$5')
    expect(markup).toContain('$6')
  })

  it('falls back visibly when KaTeX cannot parse the latex', () => {
    const markup = renderMarkdown('$x^$')

    expect(markup).toContain('katex-error')
    expect(markup).toContain('katex')
  })

  it('shows the raw latex fallback when renderToString throws', () => {
    katexStub.fail = true
    clearKatexHtmlCache()
    try {
      const markup = renderToStaticMarkup(createElement(KatexMath, { latex: 'x^2' }))

      expect(markup).toContain('text-red-500')
      expect(markup).toContain('font-mono')
      expect(markup).toContain('x^2')
      expect(markup).not.toContain('katex')
    } finally {
      katexStub.fail = false
      clearKatexHtmlCache()
    }
  })
})

describe('markdown element tree cache', () => {
  it('reuses the parsed element tree for identical content', () => {
    clearMarkdownElementCache()
    const first = renderToStaticMarkup(createElement(MarkdownBlock, { content: '# Heading\n\nbody text' }))

    const second = renderToStaticMarkup(createElement(MarkdownBlock, { content: '# Heading\n\nbody text' }))
    expect(second).toBe(first)
    expect(second).toContain('<h1')
    expect(second).toContain('body text')
  })

  it('actually skips parsing on a cache hit (not just produces equal markup)', () => {
    clearMarkdownElementCache()
    const content = 'cache-hit proof'
    const first = renderToStaticMarkup(createElement(MarkdownBlock, { content }))
    const callsAfterFirst = markdownRenderCalls.length
    const second = renderToStaticMarkup(createElement(MarkdownBlock, { content }))

    expect(second).toBe(first)
    expect(markdownRenderCalls.length).toBe(callsAfterFirst)
  })

  it('parses again after the cache is cleared', () => {
    clearMarkdownElementCache()
    const content = 'cleared proof'
    renderToStaticMarkup(createElement(MarkdownBlock, { content }))
    const before = markdownRenderCalls.length
    clearMarkdownElementCache()
    renderToStaticMarkup(createElement(MarkdownBlock, { content }))

    expect(markdownRenderCalls.length).toBeGreaterThan(before)
  })

  it('keeps different content on separate cache entries', () => {
    clearMarkdownElementCache()
    const a = renderToStaticMarkup(createElement(MarkdownBlock, { content: 'first **bold**' }))
    const b = renderToStaticMarkup(createElement(MarkdownBlock, { content: 'second *italic*' }))

    expect(a).toContain('<strong>bold</strong>')
    expect(b).toContain('<em>italic</em>')
    expect(a).not.toContain('italic')
    expect(b).not.toContain('bold')
  })

  it('keeps math rendering intact on a cached element tree', () => {
    clearMarkdownElementCache()
    const content = 'value $x^2$ here'
    const first = renderToStaticMarkup(createElement(MarkdownBlock, { content }))
    const second = renderToStaticMarkup(createElement(MarkdownBlock, { content }))

    expect(second).toBe(first)
    expect(second).toContain('class="katex"')
  })
})
