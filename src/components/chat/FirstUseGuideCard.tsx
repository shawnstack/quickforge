import { useEffect } from 'react'
import { Check, FolderPlus, MessageSquareText, Settings2, X } from 'lucide-react'
import { t } from '@/lib/i18n'

type FirstUseGuideCardProps = {
  modelLabel?: string
  hasProject: boolean
  projectName?: string
  onConfigureModel: () => void
  onAddProject: () => void
  onFillExamplePrompt: () => void
  onDismiss: () => void
}

/** 嵌入新对话空态的轻量化 3 步上手清单，随模型与项目状态实时更新并支持一键填入示例。 */
export function FirstUseGuideCard({
  modelLabel,
  hasProject,
  projectName,
  onConfigureModel,
  onAddProject,
  onFillExamplePrompt,
  onDismiss,
}: FirstUseGuideCardProps) {
  useEffect(() => {
    if (typeof document === 'undefined') return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const active = document.activeElement
      if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) return
      onDismiss()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onDismiss])

  const completedSteps = hasProject ? 2 : 1

  return (
    <aside className="quickforge-first-use-guide" aria-label={t('firstUseGuideTitle')}>
      <div className="quickforge-first-use-guide-head">
        <div className="quickforge-first-use-guide-heading">
          <span className="quickforge-first-use-guide-title">{t('firstUseGuideTitle')}</span>
          <span className="quickforge-first-use-guide-progress">
            {t('firstUseGuideProgress', { done: completedSteps, total: 3 })}
          </span>
        </div>
        <button
          type="button"
          className="quickforge-first-use-guide-dismiss"
          onClick={onDismiss}
          aria-label={t('firstUseGuideDismiss')}
        >
          <span>{t('firstUseGuideDismiss')}</span>
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </div>

      <ol className="quickforge-first-use-guide-steps">
        <li className="quickforge-first-use-guide-step quickforge-first-use-guide-step-done" data-step="model">
          <button type="button" className="quickforge-first-use-guide-step-btn" onClick={onConfigureModel}>
            <span className="quickforge-first-use-guide-badge quickforge-first-use-guide-badge-done" aria-hidden="true">
              <Check className="size-3" />
            </span>
            <span className="quickforge-first-use-guide-step-copy">
              <span className="quickforge-first-use-guide-step-title">{t('firstUseGuideStepModelTitle')}</span>
              <span className="quickforge-first-use-guide-step-meta">
                {modelLabel || t('firstUseGuideStepModel')}
              </span>
            </span>
            <span className="quickforge-first-use-guide-step-action">
              <Settings2 className="size-3.5" aria-hidden="true" />
              {t('firstUseGuideSwitchModel')}
            </span>
          </button>
        </li>

        <li
          className={`quickforge-first-use-guide-step${hasProject ? ' quickforge-first-use-guide-step-done' : ''}`}
          data-step="project"
        >
          <button type="button" className="quickforge-first-use-guide-step-btn" onClick={onAddProject}>
            <span
              className={`quickforge-first-use-guide-badge${hasProject ? ' quickforge-first-use-guide-badge-done' : ''}`}
              aria-hidden="true"
            >
              {hasProject ? <Check className="size-3" /> : '2'}
            </span>
            <span className="quickforge-first-use-guide-step-copy">
              <span className="quickforge-first-use-guide-step-title">
                {hasProject ? t('firstUseGuideStepProjectDoneTitle') : t('firstUseGuideStepProjectTitle')}
              </span>
              <span className="quickforge-first-use-guide-step-meta">
                {hasProject && projectName ? projectName : t('firstUseGuideStepProject')}
              </span>
            </span>
            <span className="quickforge-first-use-guide-step-action">
              <FolderPlus className="size-3.5" aria-hidden="true" />
              {hasProject ? t('firstUseGuideSwitchProject') : t('firstUseGuideAddProject')}
            </span>
          </button>
        </li>

        <li className="quickforge-first-use-guide-step" data-step="prompt">
          <button type="button" className="quickforge-first-use-guide-step-btn" onClick={onFillExamplePrompt}>
            <span className="quickforge-first-use-guide-badge" aria-hidden="true">3</span>
            <span className="quickforge-first-use-guide-step-copy">
              <span className="quickforge-first-use-guide-step-title">{t('firstUseGuideStepPlanTitle')}</span>
              <span className="quickforge-first-use-guide-step-meta">{t('firstUseGuideStepPlan')}</span>
            </span>
            <span className="quickforge-first-use-guide-step-action quickforge-first-use-guide-step-action-primary">
              <MessageSquareText className="size-3.5" aria-hidden="true" />
              {t('firstUseGuideFillPrompt')}
            </span>
          </button>
        </li>
      </ol>
    </aside>
  )
}
