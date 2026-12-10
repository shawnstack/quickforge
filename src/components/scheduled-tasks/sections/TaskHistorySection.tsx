import type { ReactNode } from 'react'
import { Loader2, Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import type { HistoryFilters } from '../scheduled-tasks-types'
import {
  formatDateTime,
  runConversationAction,
  statusBadgeClass,
  statusLabel,
  type TaskListViewContext,
} from './shared'

type TaskHistoryContext = Pick<
  TaskListViewContext,
  | 'tasks'
  | 'historyFilters'
  | 'historyPayload'
  | 'historyLoading'
  | 'updateHistoryFilter'
  | 'resetHistoryFilters'
  | 'applyHistoryFilters'
  | 'onOpenSession'
>

export function renderTaskHistorySection(ctx: TaskHistoryContext, pagination: ReactNode) {
  const {
    tasks,
    historyFilters,
    historyPayload,
    historyLoading,
    updateHistoryFilter,
    resetHistoryFilters,
    applyHistoryFilters,
    onOpenSession,
  } = ctx

  return (
    <>
      <div className="quickforge-settings-form-grid sm:grid-cols-2 md:grid-cols-3">
        <div className="quickforge-settings-form-label sm:col-span-2 md:col-span-3">
          <Search className="size-4" />
          {t('historyFilters')}
        </div>
        <label className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">{t('taskName')}</span>
          <select className="quickforge-settings-select" value={historyFilters.taskId} onChange={(event) => updateHistoryFilter('taskId', event.target.value)}>
            <option value="">{t('allTasks')}</option>
            {tasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
          </select>
        </label>
        <label className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">{t('status')}</span>
          <select className="quickforge-settings-select" value={historyFilters.status} onChange={(event) => updateHistoryFilter('status', event.target.value as HistoryFilters['status'])}>
            <option value="">{t('allStatuses')}</option>
            <option value="running">{t('executionRunning')}</option>
            <option value="success">{t('executionSuccess')}</option>
            <option value="failed">{t('taskFailed')}</option>
          </select>
        </label>
        <label className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">{t('triggerType')}</span>
          <select className="quickforge-settings-select" value={historyFilters.trigger} onChange={(event) => updateHistoryFilter('trigger', event.target.value as HistoryFilters['trigger'])}>
            <option value="">{t('allTriggers')}</option>
            <option value="schedule">{t('autoRun')}</option>
            <option value="manual">{t('manualRun')}</option>
          </select>
        </label>
        <label className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">{t('startTime')}</span>
          <input type="datetime-local" className="quickforge-settings-input" value={historyFilters.startedFrom} onChange={(event) => updateHistoryFilter('startedFrom', event.target.value)} />
        </label>
        <label className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">{t('endTime')}</span>
          <input type="datetime-local" className="quickforge-settings-input" value={historyFilters.startedTo} onChange={(event) => updateHistoryFilter('startedTo', event.target.value)} />
        </label>
        <label className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">{t('keyword')}</span>
          <input className="quickforge-settings-input" value={historyFilters.keyword} onChange={(event) => updateHistoryFilter('keyword', event.target.value)} placeholder={t('keywordPlaceholder')} />
        </label>
      </div>

      <div className="quickforge-settings-row">
        <div className="quickforge-settings-row-main" />
        <div className="quickforge-settings-row-control">
          <button className="quickforge-settings-button quickforge-settings-button-secondary" type="button" onClick={resetHistoryFilters}>{t('reset')}</button>
          <button className="quickforge-settings-button quickforge-settings-button-primary" type="button" onClick={applyHistoryFilters}>{t('query')}</button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <div className="grid min-w-[600px] grid-cols-[1.3fr_0.7fr_0.7fr_1fr_0.7fr_auto] gap-3 border-b border-border px-5 py-2.5 text-xs font-medium text-muted-foreground">
          <span>{t('taskName')}</span>
          <span>{t('status')}</span>
          <span>{t('triggerType')}</span>
          <span>{t('startTime')}</span>
          <span>{t('runDuration')}</span>
          <span />
        </div>
        {historyLoading ? (
          <div className="quickforge-settings-empty-row inline-flex items-center gap-2">
            <Loader2 className="size-4 animate-spin" />
            {t('loading')}
          </div>
        ) : historyPayload.runs.length === 0 ? (
          <div className="quickforge-settings-empty-row">{t('noExecutionHistory')}</div>
        ) : historyPayload.runs.map((run) => (
          <div key={`${run.taskId}:${run.id}`} className="grid min-w-[600px] grid-cols-[1.3fr_0.7fr_0.7fr_1fr_0.7fr_auto] items-center gap-3 border-b border-border px-5 py-3 text-left text-sm transition-colors last:border-b-0 hover:bg-muted">
            <span className="min-w-0 truncate text-foreground">{run.taskTitle}</span>
            <span><span className={cn('quickforge-settings-badge', statusBadgeClass(run.status))}>{statusLabel(run.status)}</span></span>
            <span className="text-muted-foreground">{run.trigger === 'manual' ? t('manualRun') : t('autoRun')}</span>
            <span className="text-muted-foreground">{formatDateTime(run.startedAt)}</span>
            <span className="text-muted-foreground">{run.durationMs ? `${run.durationMs}ms` : '-'}</span>
            <span className="flex justify-end">
              {runConversationAction(run, onOpenSession)}
            </span>
          </div>
        ))}
        {pagination}
      </div>
    </>
  )
}
