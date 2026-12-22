import { Fragment } from 'react'
import { artifactFileName, artifactPreviewMode, isPresentationPath, type ArtifactKind } from '@/components/workspace/artifact-preview-utils'
import { FileIcon } from '@/components/workspace/file-icon'
import { useUIStore } from '@/stores/ui-store'
import { isRecord } from './helpers'

type PreviewableArtifact = {
  path: string
  kind?: ArtifactKind
}

function previewableArtifact(path: string, kind?: string): PreviewableArtifact | undefined {
  const normalizedKind = kind === 'html' || kind === 'image' || kind === 'markdown' || kind === 'code' || kind === 'pdf' || kind === 'docx' || kind === 'excel' || kind === 'pptx' || kind === 'unknown'
    ? kind
    : undefined
  return isPresentationPath(path) || artifactPreviewMode(path, normalizedKind) ? { path, kind: normalizedKind } : undefined
}

/** read_file 与 present_files 摘要点击预览的绝对路径护栏，避免向仅认工作区相对路径的预览 API 传越界路径。 */
function isNonWorkspaceClickablePath(path: string) {
  return path.startsWith('~') || path.startsWith('/') || path.startsWith('\\') || /^[a-zA-Z]:[\\/]/.test(path)
}

/** 从工具参数解析可预览的单文件；read_file 绝对路径一律视为不可预览以防 403。 */
function resolvePreviewableArtifact(toolName: string, params: Record<string, unknown> | undefined): PreviewableArtifact | undefined {
  const path = params && 'path' in params && typeof params.path === 'string' ? params.path : ''
  if (toolName === 'write_file' || toolName === 'edit_file') {
    return path ? previewableArtifact(path) : undefined
  }
  if (toolName === 'read_file') {
    if (!path || isNonWorkspaceClickablePath(path)) return undefined
    return previewableArtifact(path)
  }
  return undefined
}

/** 预览点击桥接：阻断 summary 折叠开关后，经 ui-store 发起产物预览请求。 */
function previewArtifactClickHandler(artifact: PreviewableArtifact) {
  return (event: { preventDefault(): void; stopPropagation(): void }) => {
    event.preventDefault()
    event.stopPropagation()
    useUIStore.getState().requestArtifactPreview(artifact.path, artifact.kind)
  }
}

type PresentedFileEntry = {
  path: string
  kind?: string
}

/** 归一化 present_files 的 files 参数，兼容字符串与 { path, kind } 两种写法。 */
function presentedFileEntries(params: Record<string, unknown> | undefined): PresentedFileEntry[] {
  const files = params && Array.isArray(params.files) ? params.files : []
  return files
    .map((item): PresentedFileEntry | undefined => {
      if (typeof item === 'string') return item ? { path: item } : undefined
      if (!isRecord(item) || typeof item.path !== 'string' || !item.path) return undefined
      return { path: item.path, kind: typeof item.kind === 'string' ? item.kind : undefined }
    })
    .filter((entry): entry is PresentedFileEntry => Boolean(entry))
}

/** 渲染 present_files 摘要区的文件列表，可预览项直接挂点击预览（保持静态 span 以满足 summary a11y 约束）。 */
export function renderPresentedFilesSummary(params: Record<string, unknown> | undefined) {
  const entries = presentedFileEntries(params)
  if (!entries.length) return null
  return (
    <>
      {entries.map((entry, index) => {
        const artifact = isNonWorkspaceClickablePath(entry.path)
          ? undefined
          : previewableArtifact(entry.path, entry.kind)
        const content = (
          <>
            <FileIcon path={entry.path} className="size-3.5 shrink-0" />
            <span className={`quickforge-command-summary${artifact ? ' underline-offset-4 hover:underline' : ''}`}>{artifactFileName(entry.path)}</span>
          </>
        )
        const className = 'quickforge-tool-file-summary inline-flex min-w-0 max-w-full items-center gap-1'
        return (
          <Fragment key={`${index}:${entry.path}`}>
            {index > 0 ? ', ' : null}
            {artifact
              ? (
                  <span
                    className={`${className} cursor-pointer`}
                    title={entry.path}
                    onClick={previewArtifactClickHandler(artifact)}
                  >{content}</span>
                )
              : <span className={className} title={entry.path}>{content}</span>}
          </Fragment>
        )
      })}
    </>
  )
}

/** 渲染 write_file / edit_file / read_file 摘要区的单文件元素（图标 + basename，可预览时支持点击预览）。 */
export function renderToolFileSummary(toolName: 'write_file' | 'edit_file' | 'read_file', params: Record<string, unknown> | undefined) {
  const path = params && typeof params.path === 'string' && params.path ? params.path : ''
  if (!path) return null
  const artifact = resolvePreviewableArtifact(toolName, params)
  const content = (
    <>
      <FileIcon path={path} className="size-3.5 shrink-0" />
      <span className={`quickforge-command-summary${artifact ? ' underline-offset-4 hover:underline' : ''}`}>{artifactFileName(path)}</span>
    </>
  )
  const className = 'quickforge-tool-file-summary inline-flex min-w-0 max-w-full items-center gap-1'
  if (!artifact) {
    return <span className={className} title={path}>{content}</span>
  }
  return (
    <span
      className={`${className} cursor-pointer`}
      title={path}
      onClick={previewArtifactClickHandler(artifact)}
    >{content}</span>
  )
}
