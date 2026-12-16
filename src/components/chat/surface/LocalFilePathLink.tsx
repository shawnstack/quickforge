import { Children, type ReactNode } from 'react'
import { t } from '@/lib/i18n'
import { artifactFileName } from '@/components/workspace/artifact-preview-utils'
import { fileIconUrl } from '@/components/workspace/file-icon-assets'
import { splitLocalFilePaths } from '../panel-decoration/local-file-path-links'
import { useLocalFilePathHandler } from './surface-context'

/**
 * Local file path links inside Markdown text.
 *
 * The decoration layer walked the rendered DOM after every pass, replacing text
 * nodes with `<button class="quickforge-file-path-link">` elements and stamping
 * a signature on the message element to avoid re-walking. React renders them
 * during the Markdown pass instead (`rehypeQfLocalFilePaths` splits the text
 * nodes, this component renders the segments), so:
 * - no post-render DOM mutation and no per-message signature bookkeeping;
 * - a link exists in the very first paint, not only after a decorate pass;
 * - the opener comes from context, so read-only/shared views render plain text.
 *
 * The button markup and classes are unchanged: `src/styles/chat/markdown-content.css` styles this and
 * `tests/frontend/local-file-path-links.test.ts` pins the contract.
 */

function hasRenderableChildren(children: ReactNode): boolean {
  return Children.toArray(children).some((child) => {
    if (typeof child === 'string') return child.trim().length > 0
    return child !== null && child !== undefined && typeof child !== 'boolean'
  })
}

/** One inline path button; `title`/`aria-label` carry the full path text. */
export function LocalFilePathLink({ path, line, children }: { path: string; line?: number; children?: ReactNode }) {
  const onOpen = useLocalFilePathHandler()
  const hasCustomLabel = hasRenderableChildren(children)
  const fallbackText = line ? `${path}:${line}` : path
  const displayLabel = hasCustomLabel ? children : (line ? `${artifactFileName(path)}:${line}` : artifactFileName(path))
  if (!onOpen) return <>{hasCustomLabel ? children : fallbackText}</>
  return (
    <button
      type="button"
      className="quickforge-file-path-link"
      data-quickforge-file-path={path}
      data-quickforge-file-line={line ? String(line) : undefined}
      title={path}
      aria-label={t('openLocalFileWithPath', { path })}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (line) onOpen(path, line)
        else onOpen(path)
      }}
    >
      <img src={fileIconUrl(path)} alt="" draggable={false} aria-hidden="true" />
      <span>{displayLabel}</span>
    </button>
  )
}

/**
 * Render a plain text run, turning detected local paths into links.
 *
 * Returns the text unchanged when no handler is available, so a surface without
 * a file opener never renders dead buttons.
 */
export function LocalFilePathText({ text }: { text: string }) {
  const onOpen = useLocalFilePathHandler()
  if (!onOpen) return <>{text}</>
  const segments = splitLocalFilePaths(text)
  if (segments.length === 1 && segments[0].kind === 'text') return <>{text}</>
  return (
    <>
      {segments.map((segment, index) => (
        segment.kind === 'path'
          ? <LocalFilePathLink key={`${index}:${segment.path}:${segment.line ?? ''}`} path={segment.path} line={segment.line} />
          : <span key={`${index}:text`}>{segment.value}</span>
      ))}
    </>
  )
}
