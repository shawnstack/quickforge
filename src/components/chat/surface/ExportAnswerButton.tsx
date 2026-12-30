import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import { Download, Loader2 } from 'lucide-react'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { useTaskToastsStore } from '@/stores/task-toasts-store'
import { ExportOptionsPopover } from '../export/ExportMenuPopover'
import type { AgentMessage } from './ChatTypes'

export type FinalAnswer = { sessionId: string; texts: string[]; question?: AgentMessage }

type Props = {
  answer: FinalAnswer
  timestamp: number
  title?: string
  className: string
  disabled: boolean
  onMenuOpenChange?: (open: boolean) => void
}

export function ExportAnswerButton({ answer, timestamp, title, className, disabled, onMenuOpenChange }: Props) {
  const [exporting, setExporting] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const hasQuestion = Boolean(answer.question)
  const label = exporting ? t('exportBusy') : t('exportFinalAnswer')

  const updateMenuOpen = useCallback((next: boolean) => {
    setMenuOpen(next)
    onMenuOpenChange?.(next)
  }, [onMenuOpenChange])

  useEffect(() => () => {
    onMenuOpenChange?.(false)
  }, [onMenuOpenChange])

  const runExport = useCallback(async (includeQuestions: boolean) => {
    if (disabled || exporting) return
    setExporting(true)
    const toast = { sessionId: answer.sessionId, title: t('exportFinalAnswer') }
    try {
      const { downloadFinalAnswer } = await import('../export/download')
      const result = await downloadFinalAnswer(
        answer.texts,
        timestamp || undefined,
        includeQuestions ? answer.question : undefined,
        title,
        { includeQuestions },
      )
      useTaskToastsStore.getState().addToast({ ...toast, status: 'idle', message: t('exportRequested', result) })
    } catch {
      useTaskToastsStore.getState().addToast({ ...toast, status: 'error', message: t('exportAnswerFailed') })
    } finally {
      setExporting(false)
    }
  }, [answer.question, answer.sessionId, answer.texts, disabled, exporting, timestamp, title])

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (disabled || exporting) return
    if (hasQuestion) {
      updateMenuOpen(!menuOpen)
      return
    }
    void runExport(false)
  }

  const closeMenu = useCallback(() => updateMenuOpen(false), [updateMenuOpen])

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-quickforge-action="export-answer"
        title={label}
        aria-label={label}
        aria-haspopup={hasQuestion ? 'menu' : undefined}
        aria-expanded={hasQuestion ? menuOpen : undefined}
        className={cn(className, menuOpen && 'text-foreground')}
        disabled={disabled || exporting}
        onClick={handleClick}
      >
        {exporting
          ? <Loader2 className="size-4 animate-spin" strokeWidth={2} />
          : <Download className="size-4" strokeWidth={2} />}
      </button>
      {hasQuestion ? (
        <ExportOptionsPopover
          open={menuOpen && !disabled && !exporting}
          anchorRef={buttonRef}
          align="start"
          ariaLabel={t('exportFinalAnswer')}
          onClose={closeMenu}
          onSelect={(includeQuestions) => void runExport(includeQuestions)}
        />
      ) : null}
    </>
  )
}
