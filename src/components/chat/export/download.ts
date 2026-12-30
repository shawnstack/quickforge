import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { getAppLanguage, t } from '@/lib/i18n'
import { sessionTitle } from '@/lib/types'
import { projectExportMessage } from '../../../../server/utils/project-export-message.mjs'
import { redactExportText } from '../../../../server/utils/redact-sensitive-text.mjs'
import { historyPages, type ExportRow } from './history'
import { freezeMarkup, renderRow } from './render'
import { exportStyles } from './styles'

const policy = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none'"
const MAX_FILENAME_BASE_CHARS = 60
const WINDOWS_RESERVED_FILENAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

type TranscriptPage = { from: number; title: string; messages: ExportRow[] }

export type ExportTranscriptOptions = {
  includeQuestions?: boolean
}

export type DownloadMessagesOptions = {
  suffix?: string
  signal?: AbortSignal
  includeQuestions?: boolean
}

function formatFilenameTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

function sanitizeFilenameSegment(raw: string, maxChars: number): string {
  let cleaned = ''
  for (const ch of raw) {
    const code = ch.charCodeAt(0)
    if (code < 0x20 || code === 0x7f) continue
    cleaned += /[<>:"/\\|?*]/.test(ch) ? ' ' : ch
  }
  const normalized = cleaned
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
  const truncated = Array.from(normalized).slice(0, maxChars).join('').trim().replace(/[. ]+$/, '')
  if (!truncated) return ''
  return WINDOWS_RESERVED_FILENAME.test(truncated) ? `QuickForge-${truncated}` : truncated
}

/** 构造跨平台安全的离线 HTML 导出文件名，优先包含脱敏后的会话标题与本地时间戳。 */
export function buildExportFilename(title: string, options?: { suffix?: string; now?: Date }): string {
  const normalizedTitle = sessionTitle(redactExportText(title).trim())
  const safeBase = sanitizeFilenameSegment(normalizedTitle, MAX_FILENAME_BASE_CHARS) || 'QuickForge'
  const safeSuffix = options?.suffix ? sanitizeFilenameSegment(options.suffix, 24) : ''
  const stem = safeSuffix && safeSuffix.toLowerCase() !== safeBase.toLowerCase()
    ? `${safeBase}-${safeSuffix}`
    : safeBase
  return `${stem}-${formatFilenameTimestamp(options?.now ?? new Date())}.html`
}

async function renderTranscript(
  pages: AsyncIterable<TranscriptPage> | TranscriptPage[],
  options?: { signal?: AbortSignal; includeQuestions?: boolean },
) {
  const signal = options?.signal
  const includeQuestions = options?.includeQuestions ?? true
  const chunks: BlobPart[] = []
  let warnings = 0
  let visible = 0
  let math = false
  let cards = false
  let title = ''
  const dark = document.documentElement.classList.contains('dark')
  for await (const page of pages) {
    if (!page.from) title = sessionTitle(page.title.trim()) || 'QuickForge'
    const rows = includeQuestions ? page.messages : page.messages.filter(row => row.role !== 'user')
    for (let i = 0; i < rows.length; i += 24) {
      signal?.throwIfAborted()
      const batch = await freezeMarkup(rows.slice(i, i + 24).map(renderRow).join(''))
      warnings += batch.warnings
      visible += batch.visible
      math ||= batch.math
      cards ||= batch.cards
      chunks.push(new Blob([batch.html]))
      await new Promise(resolve => setTimeout(resolve, 0))
    }
  }
  signal?.throwIfAborted()
  if (!visible) throw new Error('No visible messages')
  const heading = renderToStaticMarkup(createElement('h1', null, title))
  const label = renderToStaticMarkup(createElement('title', null, title))
  const styles = exportStyles(math, cards)
  if (/<\/style|@import\s|url\((?!["']?data:)/i.test(styles)) throw new Error('Unexpected offline resource')
  const head = `<!doctype html><html lang="${getAppLanguage()}" class="${dark ? 'dark' : ''}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1">${label}<style>${styles}</style></head><body><main><header>${heading}</header>`
  const blob = new Blob([head, ...chunks, '</main></body></html>'], { type: 'text/html;charset=utf-8' })
  return { blob, visible, warnings, title }
}

export function buildTranscript(sessionId: string, signal?: AbortSignal, options?: ExportTranscriptOptions) {
  return renderTranscript(historyPages(sessionId, signal), { signal, includeQuestions: options?.includeQuestions })
}

export async function downloadTranscript(sessionId: string, signal?: AbortSignal, options?: ExportTranscriptOptions) {
  const result = await buildTranscript(sessionId, signal, options)
  signal?.throwIfAborted()
  return download(result)
}

export async function downloadFinalAnswer(
  texts: string[],
  timestamp?: number,
  question?: unknown,
  title?: string,
  options?: ExportTranscriptOptions,
) {
  const messages: ExportRow[] = []
  if (question && options?.includeQuestions !== false) {
    const projected = projectExportMessage(question, 0)
    if (projected.role === 'user' && projected.parts?.length) {
      messages.push({ ...projected, timestamp: projected.timestamp ?? undefined })
    }
  }
  const parts = texts.map(text => ({ type: 'text' as const, text: redactExportText(text) }))
  messages.push({ seq: messages.length, role: 'assistant', timestamp, parts })
  const resolvedTitle = redactExportText(title?.trim() ?? '') || t('finalAnswerTitle')
  const result = await renderTranscript([{ from: 0, title: resolvedTitle, messages }])
  return download(result)
}

export async function downloadMessages(
  rawMessages: readonly unknown[],
  title?: string,
  optionsOrSuffix?: string | DownloadMessagesOptions,
  signalArg?: AbortSignal,
) {
  const options: DownloadMessagesOptions = typeof optionsOrSuffix === 'string'
    ? { suffix: optionsOrSuffix, signal: signalArg }
    : (optionsOrSuffix ?? { signal: signalArg })
  const signal = options.signal ?? signalArg
  const messages: ExportRow[] = rawMessages.map((message, seq) => {
    const projected = projectExportMessage(message, seq)
    return { ...projected, timestamp: projected.timestamp ?? undefined }
  })
  const resolvedTitle = redactExportText(title?.trim() ?? '') || t('sideChatTitle')
  const result = await renderTranscript(
    [{ from: 0, title: resolvedTitle, messages }],
    { signal, includeQuestions: options.includeQuestions },
  )
  signal?.throwIfAborted()
  return download(result, options.suffix)
}

function download({ blob, visible, warnings, title }: Awaited<ReturnType<typeof buildTranscript>>, suffix?: string) {
  const anchor = document.createElement('a')
  if (!('download' in anchor)) throw new Error('Downloads unsupported')
  const url = URL.createObjectURL(blob)
  try {
    anchor.href = url
    anchor.download = buildExportFilename(title, { suffix })
    document.body.appendChild(anchor)
    anchor.click()
    return { visible, warnings }
  } finally {
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }
}
