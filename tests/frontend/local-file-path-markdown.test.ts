// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { clearMarkdownElementCache, MarkdownBlock } from '../../src/components/chat/surface/Markdown'
import { resolveMarkdownLocalFileTarget } from '../../src/components/chat/surface/markdown-links'
import { LocalFilePathHandlerContext } from '../../src/components/chat/surface/surface-context'

describe('local file path markdown integration', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    clearMarkdownElementCache()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  function render(content: string, onOpen: ((path: string) => void) | null = () => {}) {
    act(() => {
      root.render(createElement(LocalFilePathHandlerContext.Provider, { value: onOpen },
        createElement(MarkdownBlock, { content })))
    })
  }

  it('renders one link per path without nesting or infinite recursion', () => {
    render('see src/App.tsx and D:\\repo\\index.css now')

    const links = Array.from(container.querySelectorAll('.quickforge-file-path-link'))
    expect(links).toHaveLength(2)
    expect(links.map((link) => link.dataset.quickforgeFilePath)).toEqual(['src/App.tsx', 'D:\\repo\\index.css'])
    expect(container.querySelector('.quickforge-file-path-link .quickforge-file-path-link')).toBeNull()
    expect(container.textContent).toBe('see App.tsx and index.css now')
  })

  it('leaves inline code and fenced code untouched', () => {
    render('use `src/App.tsx` or:\n\n```\nD:\\repo\\index.css\n```\n')

    expect(container.querySelectorAll('.quickforge-file-path-link')).toHaveLength(0)
  })

  it('keeps link text literal inside an anchor', () => {
    render('[src/App.tsx](https://example.com)')

    expect(container.querySelectorAll('.quickforge-file-path-link')).toHaveLength(0)
    expect(container.querySelector('a')!.textContent).toBe('src/App.tsx')
  })

  it('renders plain text when the surface has no opener', () => {
    render('see src/App.tsx', null)

    expect(container.querySelectorAll('.quickforge-file-path-link')).toHaveLength(0)
    expect(container.textContent).toBe('see src/App.tsx')
  })

  it('opens file://, OS absolute, and workspace-relative markdown links via LocalFilePathLink instead of empty href anchors', () => {
    const onOpen = vi.fn()
    render([
      '[配置说明](file:///D:/quickforge/docs/config.md#L10-L20)',
      '[Space Notes](file:///Users/dev/my%20docs/notes.md)',
      '[Localhost](file://localhost/D:/quickforge/src/App.tsx)',
      '[TwoSlash](file://D:/quickforge/src/main.ts)',
      '[WinAbs](D:/quickforge/src/util.ts:42:5)',
      '[WinBackslash](D:\\quickforge\\AGENTS.md)',
      '[WinFileUriBackslash](file:///D:\\quickforge\\README.md)',
      '[WinRelBackslash](src\\components\\chat\\surface\\Markdown.tsx)',
      '[WinDotBackslash](.\\README.md)',
      '[HashInFileName](file:///D:/quickforge/docs/a%231.md#L10)',
      '[UnixAbs](/workspace/notes.md)',
      '[Relative](src/components/chat/surface/Markdown.tsx#L49-L53)',
      '[DotRel](./README.md)',
      '[RootFile](AGENTS.md)',
      '[](file:///D:/quickforge/src/fallback.ts)',
    ].join(' '), onOpen)

    expect(container.querySelectorAll('a')).toHaveLength(0)

    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('.quickforge-file-path-link'))
    expect(buttons.map((button) => button.dataset.quickforgeFilePath)).toEqual([
      'D:/quickforge/docs/config.md',
      '/Users/dev/my docs/notes.md',
      'D:/quickforge/src/App.tsx',
      'D:/quickforge/src/main.ts',
      'D:/quickforge/src/util.ts',
      'D:\\quickforge\\AGENTS.md',
      'D:\\quickforge\\README.md',
      'src\\components\\chat\\surface\\Markdown.tsx',
      '.\\README.md',
      'D:/quickforge/docs/a#1.md',
      '/workspace/notes.md',
      'src/components/chat/surface/Markdown.tsx',
      './README.md',
      'AGENTS.md',
      'D:/quickforge/src/fallback.ts',
    ])
    expect(buttons[0].textContent).toBe('配置说明')
    expect(buttons[5].textContent).toBe('WinBackslash')
    expect(buttons[14].textContent).toBe('fallback.ts')

    act(() => {
      buttons[0].click()
      buttons[4].click()
      buttons[5].click()
      buttons[9].click()
      buttons[11].click()
    })
    expect(buttons[0].dataset.quickforgeFileLine).toBe('10')
    expect(buttons[4].dataset.quickforgeFileLine).toBe('42')
    expect(buttons[5].dataset.quickforgeFileLine).toBeUndefined()
    expect(buttons[9].dataset.quickforgeFileLine).toBe('10')
    expect(buttons[11].dataset.quickforgeFileLine).toBe('49')
    expect(onOpen).toHaveBeenNthCalledWith(1, 'D:/quickforge/docs/config.md', 10)
    expect(onOpen).toHaveBeenNthCalledWith(2, 'D:/quickforge/src/util.ts', 42)
    expect(onOpen).toHaveBeenNthCalledWith(3, 'D:\\quickforge\\AGENTS.md')
    expect(onOpen).toHaveBeenNthCalledWith(4, 'D:/quickforge/docs/a#1.md', 10)
    expect(onOpen).toHaveBeenNthCalledWith(5, 'src/components/chat/surface/Markdown.tsx', 49)
  })

  it('degrades local file markdown links to plain label text when read-only without opener', () => {
    render('[配置说明](file:///D:/quickforge/docs/config.md#L10)', null)

    expect(container.querySelectorAll('a')).toHaveLength(0)
    expect(container.querySelectorAll('.quickforge-file-path-link')).toHaveLength(0)
    expect(container.textContent).toBe('配置说明')
  })

  it('degrades sanitized, unsafe, remote file://, and empty href links instead of rendering href=""', () => {
    render([
      '[RemoteUNC](file://attacker.example/share/a.txt)',
      '[XSS](javascript:alert(1))',
      '[Conv](conversation://405e9b4d)',
      '[Tel](tel:12345)',
      '[Empty]()',
      '[BareDomain](example.com)',
    ].join(' '))

    expect(container.querySelectorAll('a')).toHaveLength(0)
    expect(container.querySelectorAll('.quickforge-file-path-link')).toHaveLength(0)
    expect(container.textContent).toBe('RemoteUNC XSS Conv Tel Empty BareDomain')
  })

  it('keeps external, protocol, internal route, and in-page hash links properly separated', () => {
    const target = document.createElement('div')
    target.id = 'section-1'
    target.scrollIntoView = vi.fn()
    document.body.appendChild(target)

    try {
      render([
        '[Docs](https://example.com/docs)',
        '[Preview](/api/workspace/preview/1/image.png)',
        '[Mail](mailto:hi@example.com)',
        '[Jump](#section-1)',
      ].join(' '))

      const anchors = Array.from(container.querySelectorAll<HTMLAnchorElement>('a'))
      expect(anchors).toHaveLength(4)

      expect(anchors[0].getAttribute('href')).toBe('https://example.com/docs')
      expect(anchors[0].getAttribute('target')).toBe('_blank')
      expect(anchors[0].getAttribute('rel')).toBe('noopener noreferrer')

      expect(anchors[1].getAttribute('href')).toBe('/api/workspace/preview/1/image.png')
      expect(anchors[1].getAttribute('target')).toBe('_blank')

      expect(anchors[2].getAttribute('href')).toBe('mailto:hi@example.com')
      expect(anchors[2].getAttribute('target')).toBeNull()

      expect(anchors[3].getAttribute('href')).toBe('#section-1')
      expect(anchors[3].getAttribute('target')).toBeNull()

      const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true })
      act(() => {
        anchors[3].dispatchEvent(clickEvent)
      })
      expect(clickEvent.defaultPrevented).toBe(true)
      expect(target.scrollIntoView).toHaveBeenCalledTimes(1)
    } finally {
      target.remove()
    }
  })

  it('preserves line numbers for percent-encoded colon hrefs without breaking anchors, plain colons, invalid escapes, or external URLs', () => {
    expect(resolveMarkdownLocalFileTarget('src/foo.ts%3A42')).toEqual({ path: 'src/foo.ts', line: 42 })
    expect(resolveMarkdownLocalFileTarget('src/foo.ts%3a42')).toEqual({ path: 'src/foo.ts', line: 42 })
    expect(resolveMarkdownLocalFileTarget('src/foo.ts%3A42%3A7')).toEqual({ path: 'src/foo.ts', line: 42 })
    expect(resolveMarkdownLocalFileTarget('src/foo.ts%3a42:7')).toEqual({ path: 'src/foo.ts', line: 42 })
    expect(resolveMarkdownLocalFileTarget('file:///D:/quickforge/src/util.ts%3A18')).toEqual({ path: 'D:/quickforge/src/util.ts', line: 18 })
    expect(resolveMarkdownLocalFileTarget('src/foo.ts#L42')).toEqual({ path: 'src/foo.ts', line: 42 })
    expect(resolveMarkdownLocalFileTarget('src/foo.ts:42')).toEqual({ path: 'src/foo.ts', line: 42 })
    expect(resolveMarkdownLocalFileTarget('src/foo.ts%3A42#L99')).toEqual({ path: 'src/foo.ts', line: 99 })
    expect(resolveMarkdownLocalFileTarget('src/foo%ZZ.ts:12')).toEqual({ path: 'src/foo%ZZ.ts', line: 12 })
    expect(resolveMarkdownLocalFileTarget('https://example.com/src/foo.ts%3A42')).toBeNull()
  })
})
