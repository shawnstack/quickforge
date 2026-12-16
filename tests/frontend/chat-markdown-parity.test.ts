import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { MarkdownBlock } from '../../src/components/chat/surface/Markdown'

vi.mock('@/lib/i18n', () => ({
  t: (key: string) => key,
}))

function renderMarkdown(content: string) {
  return renderToStaticMarkup(createElement(MarkdownBlock, { content }))
}

describe('markdown link handling', () => {
  it('opens external and app-route links in a new tab with the safe rel pair', () => {
    const markup = renderMarkdown('[docs](https://example.com/docs) and [preview](/api/workspace/preview/1/a.png)')
    const anchors = markup.match(/<a[^>]*>/g) ?? []

    expect(anchors).toHaveLength(2)
    for (const anchor of anchors) {
      expect(anchor).toContain('target="_blank"')
      expect(anchor).toContain('rel="noopener noreferrer"')
    }
  })

  it('keeps in-page hash links on the current page without target="_blank"', () => {
    const markup = renderMarkdown('[section](#anchor)')
    const anchor = markup.match(/<a[^>]*>/)?.[0] ?? ''

    expect(anchor).toContain('href="#anchor"')
    expect(anchor).not.toContain('target="_blank"')
  })

  it('never renders empty href anchors for file:// or sanitized protocols', () => {
    const markup = renderMarkdown('[notes](file:///D:/quickforge/notes.md) and [bad](javascript:alert(1))')

    expect(markup).not.toContain('<a ')
    expect(markup).not.toContain('href=""')
  })
})

describe('markdown table parity with the legacy markdown-block renderer', () => {
  it('wraps the table in the legacy scroll container', () => {
    const markup = renderMarkdown('| a | b |\n| --- | --- |\n| 1 | 2 |')

    expect(markup).toContain('<div class="overflow-x-auto my-2 border border-border rounded"><table>')
    expect(markup).toContain('</tbody></table></div>')
  })

  it('keeps the wrapper around every table in a message', () => {
    const markup = renderMarkdown('| a |\n| --- |\n| 1 |\n\n| b |\n| --- |\n| 2 |')

    expect(markup.match(/<div class="overflow-x-auto my-2 border border-border rounded">/g)).toHaveLength(2)
  })
})
