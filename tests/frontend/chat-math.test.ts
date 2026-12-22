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
    expect(display).toContain('前文')
    expect(display).toContain('后文')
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
    const markup = renderMarkdown('价格 $5 和 $6 之间，区间 $5-$6 或 $10/$20，以及转义 \\$x\\$')

    expect(markup).not.toContain('katex')
    expect(markup).toContain('$5')
    expect(markup).toContain('$6')
    expect(markup).toContain('$5-$6')
    expect(markup).toContain('$x$')
  })

  it('preserves multi-subscript display math without Markdown emphasis corruption', () => {
    const markup = renderMarkdown([
      '$$',
      '\\mathcal{H}_u(c) = \\sum_{\\tau \\le t} \\gamma^{t-\\tau} c_{u,\\tau}, \\quad \\gamma \\in (0, 1)',
      '$$',
      '',
      '$$',
      'G(\\pi) = \\sum_{u \\in \\mathcal{U}} \\mathbb{E}_{(p,c) \\sim \\pi} \\left[ \\sigma\\left(u, p, \\mathcal{H}_u(c)\\right) \\cdot F(p) \\cdot L(u, p) \\right]',
      '$$',
    ].join('\n'))

    expect(markup).toContain('katex-display')
    expect(markup).not.toContain('katex-error')
    expect(markup).not.toContain('<em>')
    expect(markup).not.toContain('$$')
    expect(markup).not.toContain('\\mathcal')
  })

  it('preserves backslash spacing, pipes, angle brackets, stars, and line breaks inside dollar math', () => {
    const tableMarkup = renderMarkdown([
      '| 维度 | 符号 |',
      '| :--- | :--- |',
      '| 产品 | $p,\\; F(p)$ |',
      '| 条件概率 | $P(A | B)$ |',
    ].join('\n'))

    expect(tableMarkup).toContain('class="katex"')
    expect(tableMarkup).not.toContain('katex-error')
    expect(tableMarkup).not.toContain('>;<')
    expect(tableMarkup.match(/<td>/g)?.length).toBe(4)

    const specialMarkup = renderMarkdown([
      '内积 $<u, v>$ 与乘法 $a * b * c$ 与美元 $\\$5 + \\$6$',
      '',
      '$$',
      '\\begin{aligned}',
      '    a_1 &= b_1 \\\\',
      '    a_2 &= b_2',
      '\\end{aligned}',
      '$$',
    ].join('\n'))

    expect(specialMarkup).toContain('katex-display')
    expect(specialMarkup).not.toContain('katex-error')
    expect(specialMarkup).not.toContain('<em>')
    expect(specialMarkup).not.toContain('$$')
    expect(specialMarkup).toContain('$5')
  })

  it('does not corrupt URLs containing dollars while keeping math after bracketed prose', () => {
    const urlMarkup = renderMarkdown('[doc](https://example.com/$a/$b) and [说明](公式 $x^2$ 的推导)')

    expect(urlMarkup).toContain('href="https://example.com/$a/$b"')
    expect(urlMarkup).toContain('class="katex"')
    expect(urlMarkup).not.toContain('katex-error')
  })

  it('prevents an unclosed inline double-dollar from swallowing a later display math block', () => {
    const markup = renderMarkdown('示例 $$x 未闭合\n\n$$\nE = mc^2\n$$')

    expect(markup).toContain('$$x 未闭合')
    expect(markup).toContain('katex-display')
    expect(markup).not.toContain('katex-error')
  })

  it('renders multi-line display math inside blockquotes without leaking > markers', () => {
    const markup = renderMarkdown('> $$\n> \\mathcal{H}_u(c) = \\sum_{\\tau \\le t} c_{u,\\tau}\n> $$')
    const quoteBody = markup.slice(markup.indexOf('<blockquote'))

    expect(markup).toContain('<blockquote')
    expect(markup).toContain('katex-display')
    expect(markup).not.toContain('katex-error')
    expect(quoteBody).not.toContain('&gt;')
  })

  it('preserves preceding inline and block siblings when a later sibling contains math', () => {
    const markup = renderMarkdown('# 标题\n\n**前置加粗** 后接 $x^2$\n\n$$\ny = z\n$$\n\n尾段')

    expect(markup).toContain('标题')
    expect(markup).toContain('<strong>前置加粗</strong>')
    expect(markup).toContain('class="katex"')
    expect(markup).toContain('katex-display')
    expect(markup).toContain('尾段')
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
