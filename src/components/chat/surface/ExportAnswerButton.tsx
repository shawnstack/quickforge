import { useState, type MouseEvent } from 'react'
import { Download, Loader2 } from 'lucide-react'
import { t } from '@/lib/i18n'
import { useTaskToastsStore } from '@/stores/task-toasts-store'
import type { AgentMessage } from './ChatTypes'

export type FinalAnswer = { sessionId: string; texts: string[]; question?: AgentMessage }

type Props = {
  answer: FinalAnswer
  timestamp: number
  title?: string
  className: string
  disabled: boolean
}

export function ExportAnswerButton({ answer, timestamp, title, className, disabled }: Props) {
  const [exporting, setExporting] = useState(false)
  const label = exporting ? t('exportBusy') : t('exportFinalAnswer')

  const handleExport = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (disabled || exporting) return
    setExporting(true)
    const toast = { sessionId: answer.sessionId, title: t('exportFinalAnswer') }
    try {
      const { downloadFinalAnswer } = await import('../export/download')
      const result = await downloadFinalAnswer(answer.texts, timestamp || undefined, answer.question, title)
      useTaskToastsStore.getState().addToast({ ...toast, status: 'idle', message: t('exportRequested', result) })
    } catch {
      useTaskToastsStore.getState().addToast({ ...toast, status: 'error', message: t('exportAnswerFailed') })
    } finally {
      setExporting(false)
    }
  }

  return (
    <button
      type="button"
      data-quickforge-action="export-answer"
      title={label}
      aria-label={label}
      className={className}
      disabled={disabled || exporting}
      onClick={handleExport}
    >
      {exporting ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
    </button>
  )
}
