import { Clock, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { InfoTip } from '@/components/ui/info-tip'
import { renderTaskCardsList } from './sections/TaskCardsSection'
import { renderTaskHistorySection } from './sections/TaskHistorySection'
import type { TaskListViewContext } from './sections/shared'

export { canRunTaskNow, taskHasRunningRuns } from './sections/shared'
export type { TaskDetailViewContext, TaskEditorViewContext, TaskListViewContext } from './sections/shared'
export { renderTaskEditorView } from './sections/TaskEditorSection'
export { renderTaskDetailView } from './sections/TaskDetailSection'

function renderTaskHistoryPagination(ctx: Pick<TaskListViewContext, 'historyPayload' | 'totalHistoryPages' | 'changeHistoryPage' | 'changeHistoryPageSize'>) {
  const { historyPayload, totalHistoryPages, changeHistoryPage, changeHistoryPageSize } = ctx
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm text-muted-foreground">
      <span>{t('paginationSummary', { page: historyPayload.page, pages: totalHistoryPages, total: historyPayload.total })}</span>
      <div className="flex items-center gap-2">
        <div className="w-24">
          <select className="quickforge-settings-select" aria-label={t('rowsPerPage')} value={historyPayload.pageSize} onChange={(event) => changeHistoryPageSize(Number(event.target.value))}>
            {[10, 20, 50, 100].map((size) => <option key={size} value={size}>{t('pageSize', { size })}</option>)}
          </select>
        </div>
        <button className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact" type="button" disabled={historyPayload.page <= 1} onClick={() => changeHistoryPage(historyPayload.page - 1)}>{t('previousPage')}</button>
        <button className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact" type="button" disabled={historyPayload.page >= totalHistoryPages} onClick={() => changeHistoryPage(historyPayload.page + 1)}>{t('nextPage')}</button>
      </div>
    </div>
  )
}

export function renderTaskListView(ctx: TaskListViewContext) {
  const {
    tasks,
    activeTab,
    enabledCount,
    error,
    loading,
    appliedHistoryFilters,
    setActiveTab,
    openCreateDialog,
    loadHistory,
  } = ctx

  return (
    <section className="quickforge-settings-section" aria-label={t('scheduledTasks')}>
      <div className="quickforge-settings-toolbar">
        <div className="quickforge-settings-row-main">
          <div className="quickforge-settings-row-title">
            <Clock className="size-4 text-primary" />
            {t('scheduledTasks')}
            <InfoTip label={t('scheduledTasksDescription')} />
          </div>
          <div className="quickforge-settings-meta">
            <span className="quickforge-settings-badge quickforge-settings-badge-muted">{t('tasksCount', { total: tasks.length, enabled: enabledCount })}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="quickforge-settings-segmented">
            <button
              className={cn('quickforge-settings-segmented-option', activeTab === 'tasks' && 'quickforge-settings-segmented-option-active')}
              type="button"
              aria-pressed={activeTab === 'tasks'}
              onClick={() => setActiveTab('tasks')}
            >
              {t('taskListTab')}
            </button>
            <button
              className={cn('quickforge-settings-segmented-option', activeTab === 'history' && 'quickforge-settings-segmented-option-active')}
              type="button"
              aria-pressed={activeTab === 'history'}
              onClick={() => { setActiveTab('history'); void loadHistory(appliedHistoryFilters) }}
            >
              {t('executionHistoryTab')}
            </button>
          </div>
          <button
            className="quickforge-settings-button quickforge-settings-button-primary"
            type="button"
            onClick={openCreateDialog}
            disabled={loading}
          >
            <Plus className="mr-2 size-4" />{t('createTask')}
          </button>
        </div>
      </div>

      {error ? <div className="quickforge-settings-alert quickforge-settings-warning-attached">{error}</div> : null}

      {activeTab === 'tasks'
        ? renderTaskCardsList(ctx)
        : renderTaskHistorySection(ctx, renderTaskHistoryPagination(ctx))}
    </section>
  )
}
