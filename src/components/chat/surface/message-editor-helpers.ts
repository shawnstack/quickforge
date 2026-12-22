export const DEFAULT_MAX_FILES = 10
export const DEFAULT_MAX_PATH_REFERENCES = 50
export const DEFAULT_MAX_FILE_SIZE = 20 * 1024 * 1024
export const DEFAULT_MAX_TOTAL_FILE_SIZE = 32 * 1024 * 1024
export const DEFAULT_ACCEPTED_TYPES =
  'image/*,application/pdf,.docx,.pptx,.xlsx,.xls,.txt,.md,.json,.xml,.html,.css,.js,.ts,.jsx,.tsx,.yml,.yaml,.py,.go,.rs,.java,.c,.cpp,.h,.hpp,.cs,.rb,.php,.sh,.bash,.zsh,.ps1,.bat,.cmd,.sql,.csv,.tsv,.log,.toml,.ini,.cfg,.conf,.vue,.svelte,.kt,.swift,.r,.graphql,.proto'

/** 在当前选区插入路径文本，并返回新的光标位置。 */
export function insertPastedText(textarea: HTMLTextAreaElement, text: string): string {
  const start = textarea.selectionStart ?? textarea.value.length
  const end = textarea.selectionEnd ?? start
  const next = `${textarea.value.slice(0, start)}${text}${textarea.value.slice(end)}`
  const cursor = start + text.length
  textarea.value = next
  textarea.setSelectionRange(cursor, cursor)
  return next
}

export interface EditorKeyEventLike {
  key: string
  shiftKey?: boolean
  isComposing?: boolean
}

export interface EditorKeyDownContext {
  isStreaming: boolean
  processingFiles: boolean
  canSend: boolean
  enterInsertsNewline?: boolean
}

export interface EditorKeyDownDecision {
  action: 'none' | 'send' | 'abort'
  preventDefault: boolean
}

/** 根据按键和编辑状态计算输入框的发送/中断决策。 */
export function resolveEditorKeyDown(event: EditorKeyEventLike, context: EditorKeyDownContext): EditorKeyDownDecision {
  if (event.isComposing || event.key === 'Process') {
    return { action: 'none', preventDefault: false }
  }

  if (event.key === 'Enter' && !event.shiftKey) {
    if (context.enterInsertsNewline) {
      return { action: 'none', preventDefault: false }
    }
    const canSendNow = !context.isStreaming && !context.processingFiles && context.canSend
    return { action: canSendNow ? 'send' : 'none', preventDefault: true }
  }

  if (event.key === 'Escape' && context.isStreaming) {
    return { action: 'abort', preventDefault: true }
  }

  return { action: 'none', preventDefault: false }
}

export interface EditorFileLike {
  size: number
}

export interface FileLimitDecision<TFile extends EditorFileLike> {
  accepted: TFile[]
  countExceeded: boolean
  oversized: TFile[]
  totalSizeExceeded?: boolean
}

/** 按数量、单文件大小与总大小上限过滤待添加的附件批次。 */
export function filterFilesByLimits<TFile extends EditorFileLike>(
  files: TFile[],
  currentCount: number,
  maxFiles: number,
  maxFileSize: number,
  currentTotalBytes = 0,
  maxTotalBytes = Number.POSITIVE_INFINITY,
): FileLimitDecision<TFile> {
  if (files.length === 0) {
    return { accepted: [], countExceeded: false, oversized: [] }
  }
  if (files.length + currentCount > maxFiles) {
    return { accepted: [], countExceeded: true, oversized: [] }
  }
  const accepted: TFile[] = []
  const oversized: TFile[] = []
  let runningBytes = Math.max(0, currentTotalBytes)
  let totalSizeExceeded = false
  for (const file of files) {
    if (file.size > maxFileSize) {
      oversized.push(file)
      continue
    }
    if (runningBytes + file.size > maxTotalBytes) {
      totalSizeExceeded = true
      continue
    }
    runningBytes += file.size
    accepted.push(file)
  }
  return totalSizeExceeded
    ? { accepted, countExceeded: false, oversized, totalSizeExceeded: true }
    : { accepted, countExceeded: false, oversized }
}
