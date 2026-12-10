import { ArrowLeft, Edit3, Trash2, Zap } from 'lucide-react'
import { cn } from '@/lib/utils'
import { modelDisplayLabel as modelLabel } from '@/lib/model-display-label'
import { t } from '@/lib/i18n'
import {
  THINKING_OPTIONS,
  canRunTaskNow,
  executionModeLabel,
  formatDateTime,
  runConversationAction,
  statusBadgeClass,
  statusLabel,
  taskHasRunningRuns,
  type TaskDetailViewContext,
} from './shared'

export function renderTaskDetailView(ctx: TaskDetailViewContext) {
  const {
    detailTask,
    pendingTaskIds,
    agentProfiles,
    setDetailTaskId,
    taskAction,
    startEdit,
    onOpenSession,
  } = ctx

  function agentLabel(agentId?: string | null) {
    if (!agentId) return t('defaultAgent')
    return agentProfiles.find((agent) => agent.id === agentId || agent.name === agentId)?.label ?? agentId
  }

  return (
    <section className="quickforge-settings-section" aria-label={detailTask.title}>
      <div className="quickforge-settings-toolbar">
        <button
          className="quickforge-settings-button quickforge-settings-button-secondary"
          type="button"
          onClick={() => setDetailTaskId(null)}
        >
          <ArrowLeft className="mr-2 size-4" />{t('back')}
        </button>
        <div className="quickforge-settings-row-main">
          <div className="quickforge-settings-row-title">{detailTask.title}</div>
          <div className="quickforge-settings-row-description">{detailTask.scheduleRule}</div>
          <div className="quickforge-settings-meta">
            <span className={cn('quickforge-settings-badge', statusBadgeClass(detailTask.status))}>{statusLabel(detailTask.status)}</span>
            <span className="quickforge-settings-badge quickforge-settings-badge-muted">{executionModeLabel(detailTask.executionMode)}</span>
          </div>
        </div>
      </div>
      <div className="p-5">
        <div className="space-y-4 text-sm">
          <div>
            <div className="mb-1 font-medium text-foreground">{t('taskContent')}</div>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-muted-foreground">{detailTask.instruction}</pre>
          </div>
          <div className="grid gap-y-1.5 sm:grid-cols-2">
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">{t('executionRule')}</span>
              <span className="truncate text-sm text-foreground">{detailTask.scheduleRule}</span>
            </div>
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">{t('taskExecutionMode')}</span>
              <span className="truncate text-sm text-foreground">{executionModeLabel(detailTask.executionMode)}</span>
            </div>
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">{t('taskCronExpression')}</span>
              <span className="truncate quickforge-settings-mono text-sm text-foreground">{detailTask.cronExpression ?? '-'}</span>
            </div>
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">{t('lastExecution')}</span>
              <span className="truncate text-sm text-foreground">{formatDateTime(detailTask.lastRunAt)}</span>
            </div>
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">{t('nextExecution')}</span>
              <span className="truncate text-sm text-foreground">{formatDateTime(detailTask.nextRunAt)}</span>
            </div>
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">{t('executionAgent')}</span>
              <span className="truncate text-sm text-foreground">{agentLabel(detailTask.agentId)}</span>
            </div>
            {detailTask.projectName ? <div className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">{t('taskProject')}</span>
              <span className="truncate text-sm text-foreground">{detailTask.projectName}</span>
            </div> : null}
            {detailTask.model ? <div className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">{t('taskModel')}</span>
              <span className="truncate text-sm text-foreground">{modelLabel(detailTask.model)}</span>
            </div> : null}
            {detailTask.thinkingLevel ? <div className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">{t('taskThinkingLevel')}</span>
              <span className="truncate text-sm text-foreground">{THINKING_OPTIONS.find((option) => option.value === detailTask.thinkingLevel)?.label() ?? detailTask.thinkingLevel}</span>
            </div> : null}
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 text-xs text-muted-foreground">{t('createdAt')}</span>
              <span className="truncate text-sm text-foreground">{formatDateTime(detailTask.createdAt)}</span>
            </div>
          </div>
          {detailTask.runs?.length > 0 ? (
            <div>
              <div className="mb-2 font-medium text-foreground">{t('recentExecutions')}</div>
              <div className="space-y-2">
                {detailTask.runs.slice(0, 5).map((run) => (
                  <div key={`${detailTask.id}:${run.id}`} className="flex items-center justify-between gap-3 rounded-lg bg-muted px-3 py-2 text-sm">
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="text-muted-foreground">{formatDateTime(run.startedAt)}</span>
                      <span className={cn('quickforge-settings-badge', statusBadgeClass(run.status))}>{statusLabel(run.status)}</span>
                    </span>
                    {runConversationAction(run, onOpenSession)}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
      <div className="quickforge-settings-row">
        <div className="quickforge-settings-row-main" />
        <div className="quickforge-settings-row-control flex-wrap">
          {detailTask.lastSessionId ? <button className="quickforge-settings-button quickforge-settings-button-secondary" type="button" onClick={() => onOpenSession?.(detailTask.lastSessionId!)}>{t('viewConversation')}</button> : null}
          <button className="quickforge-settings-button quickforge-settings-button-secondary" type="button" disabled={pendingTaskIds.has(detailTask.id) || !canRunTaskNow(detailTask)} onClick={() => taskAction(detailTask.id, 'run')}><Zap className="mr-2 size-4" />{t('executeNow')}</button>
          <button className="quickforge-settings-button quickforge-settings-button-secondary" type="button" disabled={pendingTaskIds.has(detailTask.id) || taskHasRunningRuns(detailTask)} onClick={() => startEdit(detailTask)}><Edit3 className="mr-2 size-4" />{t('editTask')}</button>
          <button className="quickforge-settings-button quickforge-settings-button-danger" type="button" disabled={pendingTaskIds.has(detailTask.id) || taskHasRunningRuns(detailTask)} onClick={() => taskAction(detailTask.id, 'delete')}><Trash2 className="mr-2 size-4" />{t('deleteTask')}</button>
        </div>
      </div>
    </section>
  )
}
