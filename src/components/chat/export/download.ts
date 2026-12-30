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

type TranscriptPage = { from: number; title: string; messages: ExportRow[] }

async function renderTranscript(pages: AsyncIterable<TranscriptPage> | TranscriptPage[], signal?: AbortSignal) {
  const chunks: BlobPart[] = []
  let warnings = 0
  let visible = 0
  let math = false
  let cards = false
  let title = ''
  const dark = document.documentElement.classList.contains('dark')
  for await (const page of pages) {
    if (!page.from) title = sessionTitle(page.title.trim()) || 'QuickForge'
    for (let i = 0; i < page.messages.length; i += 24) {
      signal?.throwIfAborted()
      const batch = await freezeMarkup(page.messages.slice(i, i + 24).map(renderRow).join(''))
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
  return { blob, visible, warnings }
}

export function buildTranscript(sessionId: string, signal?: AbortSignal) {
  return renderTranscript(historyPages(sessionId, signal), signal)
}

export async function downloadTranscript(sessionId: string, signal?: AbortSignal) {
  const result = await buildTranscript(sessionId, signal)
  signal?.throwIfAborted()
  return download(result, 'QuickForge')
}

export async function downloadFinalAnswer(texts: string[], timestamp?: number, question?: unknown, title?: string) {
  const messages: ExportRow[] = []
  if (question) {
    const projected = projectExportMessage(question, 0)
    if (projected.role === 'user' && projected.parts?.length) {
      messages.push({ ...projected, timestamp: projected.timestamp ?? undefined })
    }
  }
  const parts = texts.map(text => ({ type: 'text' as const, text: redactExportText(text) }))
  messages.push({ seq: messages.length, role: 'assistant', timestamp, parts })
  const resolvedTitle = redactExportText(title?.trim() ?? '') || t('finalAnswerTitle')
  const result = await renderTranscript([{ from: 0, title: resolvedTitle, messages }])
  return download(result, 'QuickForge-answer')
}

export async function downloadMessages(
  rawMessages: readonly unknown[],
  title?: string,
  prefix = 'QuickForge-side-chat',
  signal?: AbortSignal,
) {
  const messages: ExportRow[] = rawMessages.map((message, seq) => {
    const projected = projectExportMessage(message, seq)
    return { ...projected, timestamp: projected.timestamp ?? undefined }
  })
  const resolvedTitle = redactExportText(title?.trim() ?? '') || t('sideChatTitle')
  const result = await renderTranscript([{ from: 0, title: resolvedTitle, messages }], signal)
  signal?.throwIfAborted()
  return download(result, prefix)
}

function download({ blob, visible, warnings }: Awaited<ReturnType<typeof buildTranscript>>, prefix: string) {
  const anchor = document.createElement('a')
  if (!('download' in anchor)) throw new Error('Downloads unsupported')
  const url = URL.createObjectURL(blob)
  try {
    anchor.href = url
    anchor.download = `${prefix}-${Date.now()}.html`
    document.body.appendChild(anchor)
    anchor.click()
    return { visible, warnings }
  } finally {
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }
}
