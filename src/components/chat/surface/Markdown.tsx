/* eslint-disable react-refresh/only-export-components -- exports the MarkdownBlock component plus the pure image-scheme guard covered by tests. */
import { Fragment, isValidElement, memo, useMemo, type MouseEvent, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { preprocessLatexDelimiters, rehypeQfMath } from '@/lib/chat-math'
import { ContentCache, memoizeContent } from '@/lib/render-cache'
import { cn } from '@/lib/utils'
import { CodeBlock, codeBlockLanguage } from './CodeBlock'
import { KatexMath } from './KatexMath'
import { LocalFilePathLink } from './LocalFilePathLink'
import { classifyMarkdownLinkHref } from './markdown-links'
import { splitStableMarkdown } from './markdown-stream-chunks'
import { rehypeQfLocalFilePaths } from './rehype-local-file-paths'

type MarkdownBlockProps = {
  content: string
  isThinking?: boolean
  finalized?: boolean
  processFinalSummary?: boolean
  processFolded?: boolean
}

/**
 * Text of a react-markdown `code` element. `react-markdown` passes fenced code
 * as a plain string (sometimes a string array), so flatten both.
 */
function codeText(children: ReactNode): string {
  if (typeof children === 'string') return children
  if (Array.isArray(children)) return children.map((child) => (typeof child === 'string' ? child : '')).join('')
  return ''
}

/**
 * Markdown image sources come from untrusted chat/model output. Allow only
 * http(s), `data:image/*`, `blob:` and scheme-less (relative) sources;
 * everything else (`javascript:`, `vbscript:`, `data:text/html`, …) is
 * blocked. Defense in depth on top of react-markdown's URL transform.
 */
export function isSafeMarkdownImageSrc(src: string): boolean {
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(src)
  if (!schemeMatch) return true
  const scheme = schemeMatch[1].toLowerCase()
  if (scheme === 'http' || scheme === 'https' || scheme === 'blob') return true
  return scheme === 'data' && /^image\//i.test(src.slice(schemeMatch[0].length))
}

function handleHashLinkClick(event: MouseEvent<HTMLAnchorElement>, href: string): void {
  const rawId = href.slice(1)
  let targetId: string
  try {
    targetId = decodeURIComponent(rawId)
  } catch {
    targetId = rawId
  }
  const target = targetId ? document.getElementById(targetId) : null
  event.preventDefault()
  target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

const markdownComponents: Components = {
  a: ({ href, children }) => {
    const link = classifyMarkdownLinkHref(href)
    if (link.kind === 'external' || link.kind === 'internal') {
      return (
        <a className="text-primary underline" href={link.href} target="_blank" rel="noopener noreferrer">
          {children}
        </a>
      )
    }
    if (link.kind === 'protocol') {
      return (
        <a className="text-primary underline" href={link.href} rel="noopener noreferrer">
          {children}
        </a>
      )
    }
    if (link.kind === 'hash') {
      return (
        <a
          className="text-primary underline"
          href={link.href}
          onClick={(event) => handleHashLinkClick(event, link.href)}
        >
          {children}
        </a>
      )
    }
    return <span>{children}</span>
  },
  img: ({ src, alt, title }) => (
    <img
      className="my-2 max-w-full rounded-lg"
      src={src && isSafeMarkdownImageSrc(src) ? src : undefined}
      alt={alt ?? ''}
      title={title}
      loading="lazy"
    />
  ),
  blockquote: ({ children }) => <blockquote className="my-4 border-l-4 border-border pl-4 text-muted-foreground">{children}</blockquote>,
  ul: ({ children }) => <ul className="my-4 list-disc space-y-2 pl-6">{children}</ul>,
  ol: ({ children }) => <ol className="my-4 list-decimal space-y-2 pl-6">{children}</ol>,
  li: ({ children, className }) => <li className={className}>{children}</li>,
  hr: () => <hr className="my-8 border-border" />,
  // 旧 `markdown-block` 渲染器把表格包进 `overflow-x-auto my-2 border
  // border-border rounded` 滚动容器（宽表格横向滚动，不再撑破消息列）。
  table: ({ children }) => (
    <div className="overflow-x-auto my-2 border border-border rounded">
      <table>{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead>{children}</thead>,
  tbody: ({ children }) => <tbody>{children}</tbody>,
  tr: ({ children }) => <tr>{children}</tr>,
  th: ({ children }) => <th>{children}</th>,
  td: ({ children }) => <td>{children}</td>,
  pre: ({ children }) => {
    const codeElement = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children : undefined
    if (!codeElement) return <pre className="overflow-auto px-3 pb-3 text-xs">{children}</pre>
    return (
      <CodeBlock
        language={codeBlockLanguage(codeElement.props.className) ?? 'text'}
        source={codeText(codeElement.props.children).replace(/\n$/, '')}
      />
    )
  },
  code: ({ className, children }) => (
    <code className={`${className ?? ''} rounded bg-muted px-1.5 py-0.5 font-mono text-sm`}>{children}</code>
  ),
  input: ({ type, checked, disabled }) =>
    type === 'checkbox' ? (
      <input className="mr-2 align-middle accent-primary" type="checkbox" checked={checked} disabled={disabled ?? true} readOnly />
    ) : null,
}

const markdownComponentsWithMath: Components = {
  ...markdownComponents,
  'qf-math': KatexMath,
  'qf-file-path': ({
    node,
    children,
  }: {
    node?: { properties?: Record<string, unknown> }
    children?: ReactNode
  }) => {
    const path = node?.properties?.['data-path']
    if (typeof path !== 'string') return null
    const rawLine = node?.properties?.['data-line']
    const parsedLine = typeof rawLine === 'string' || typeof rawLine === 'number' ? Number(rawLine) : undefined
    const line = parsedLine && Number.isInteger(parsedLine) && parsedLine > 0 ? parsedLine : undefined
    const isLink = node?.properties?.['data-link'] === 'true'
    return isLink
      ? <LocalFilePathLink path={path} line={line}>{children}</LocalFilePathLink>
      : <LocalFilePathLink path={path} line={line} />
  },
} as Components

const markdownRemarkPlugins = [remarkGfm]

const markdownElementCache = new ContentCache<ReactNode>(300, 8 * 1024 * 1024)

const streamingBlockCache = new ContentCache<ReactNode>(200, 4 * 1024 * 1024)

/** 清空 Markdown 元素缓存（测试隔离与内存回收）。 */
export function clearMarkdownElementCache(): void {
  markdownElementCache.clear()
  streamingBlockCache.clear()
}

function renderMarkdownTree(content: string, cacheable: boolean): ReactNode {
  const { content: mathContent, tokens } = preprocessLatexDelimiters(content, cacheable)
  return ReactMarkdown({
    children: mathContent,
    remarkPlugins: markdownRemarkPlugins,
    rehypePlugins: [[rehypeQfMath, { tokens }], [rehypeQfLocalFilePaths]],
    components: markdownComponentsWithMath,
    skipHtml: true,
  })
}

/**
 * Markdown block for chat message content.
 *
 * Empty/whitespace content renders nothing (callers skip empty text chunks,
 * but the guard keeps the component safe for standalone use).
 */
export const MarkdownBlock = memo(function MarkdownBlock({
  content,
  isThinking = false,
  finalized = true,
  processFinalSummary = false,
  processFolded = false,
}: MarkdownBlockProps) {
  const streamingChunks = useMemo(
    () => (finalized ? null : splitStableMarkdown(content)),
    [content, finalized],
  )
  if (!content.trim()) return null
  const body = finalized
    ? memoizeContent(markdownElementCache, [content], () => renderMarkdownTree(content, true))
    : streamingChunks
      ? (
        <>
          {streamingChunks.blocks.map((block, index) => (
            <Fragment key={index}>
              {memoizeContent(streamingBlockCache, [block], () => renderMarkdownTree(block, true))}
            </Fragment>
          ))}
          {renderMarkdownTree(streamingChunks.tail, false)}
        </>
      )
      : renderMarkdownTree(content, false)
  return (
    <div
      className={cn(
        'qf-markdown-block max-w-none break-words [&>*:last-child]:!mb-0',
        isThinking ? 'text-sm italic text-muted-foreground' : 'text-foreground',
      )}
      data-qf-thinking={isThinking ? 'true' : undefined}
      data-quickforge-process-final-summary={processFinalSummary ? 'true' : undefined}
      data-quickforge-process-folded={processFolded ? 'true' : undefined}
    >
      {body}
    </div>
  )
})
