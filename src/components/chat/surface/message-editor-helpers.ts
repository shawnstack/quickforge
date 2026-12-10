export const DEFAULT_MAX_FILES = 10
export const DEFAULT_MAX_FILE_SIZE = 20 * 1024 * 1024
export const DEFAULT_ACCEPTED_TYPES =
  'image/*,application/pdf,.docx,.pptx,.xlsx,.xls,.txt,.md,.json,.xml,.html,.css,.js,.ts,.jsx,.tsx,.yml,.yaml'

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
}

/** 按数量与单文件大小上限过滤待添加的附件批次。 */
export function filterFilesByLimits<TFile extends EditorFileLike>(
  files: TFile[],
  currentCount: number,
  maxFiles: number,
  maxFileSize: number,
): FileLimitDecision<TFile> {
  if (files.length === 0) {
    return { accepted: [], countExceeded: false, oversized: [] }
  }
  if (files.length + currentCount > maxFiles) {
    return { accepted: [], countExceeded: true, oversized: [] }
  }
  const accepted: TFile[] = []
  const oversized: TFile[] = []
  for (const file of files) {
    if (file.size > maxFileSize) oversized.push(file)
    else accepted.push(file)
  }
  return { accepted, countExceeded: false, oversized }
}
