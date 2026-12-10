import { MoreHorizontal } from 'lucide-react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import {
  formatDateTime,
  statusBadgeClass,
  statusLabel,
  truncateContent,
  type TaskListViewContext,
} from './shared'

type TaskCardsContext = Pick<
  TaskListViewContext,
  'tasks' | 'openMenuTaskId' | 'pendingTaskIds' | 'setDetailTaskId' | 'toggleTaskMenu' | 'taskAction'
>

export function renderTaskCardsList(ctx: TaskCardsContext) {
  const {
    tasks,
    openMenuTaskId,
    pendingTaskIds,
    setDetailTaskId,
    toggleTaskMenu,
    taskAction,
  } = ctx

  if (tasks.length === 0) {
    return <div className="quickforge-settings-empty-row">{t('noScheduledTasks')}</div>
  }

  return tasks.map((task) => {
    const taskEnabled = task.status === 'enabled'
    const taskPending = pendingTaskIds.has(task.id)
    const switchDisabled = taskPending || task.status === 'completed'
    return (
      <div key={task.id} className="quickforge-settings-list-item cursor-pointer" onClick={() => setDetailTaskId(task.id)}>
        <div
          className="quickforge-settings-list-item-main"
          role="button"
          tabIndex={0}
          onClick={(event) => {
            event.stopPropagation()
            setDetailTaskId(task.id)
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            event.stopPropagation()
            setDetailTaskId(task.id)
          }}
        >
          <div className="quickforge-settings-row-title" title={task.title}>{task.title}</div>
          <div className="quickforge-settings-row-description" title={task.instruction}>{truncateContent(task.instruction, 20)}</div>
          <div className="quickforge-settings-meta">
            <span className={cn('quickforge-settings-badge', statusBadgeClass(task.status))}>{statusLabel(task.status)}</span>
            <span className="quickforge-settings-badge quickforge-settings-badge-muted quickforge-settings-mono">{task.scheduleRule}</span>
            <span className="quickforge-settings-badge quickforge-settings-badge-muted">{t('lastExecution')}{formatDateTime(task.lastRunAt)}</span>
            <span className="quickforge-settings-badge quickforge-settings-badge-muted">{t('nextExecution')}{formatDateTime(task.nextRunAt)}</span>
          </div>
        </div>
        <div className="quickforge-settings-list-item-actions quickforge-settings-icon-actions" onClick={(event) => event.stopPropagation()}>
          <label
            className="quickforge-settings-switch"
            aria-disabled={switchDisabled ? 'true' : 'false'}
            title={task.status === 'paused' ? t('enable') : t('pauseTask')}
          >
            <input
              type="checkbox"
              checked={taskEnabled}
              aria-label={t('taskEnabledSwitch')}
              disabled={switchDisabled}
              onChange={() => taskAction(task.id, task.status === 'paused' ? 'resume' : 'pause')}
            />
            <span aria-hidden="true" />
          </label>
          <button
            className="quickforge-settings-icon-action"
            type="button"
            disabled={taskPending}
            onClick={(event) => toggleTaskMenu(event, task.id)}
            title={t('moreActions')}
            aria-label={t('moreActions')}
            aria-haspopup="menu"
            aria-expanded={openMenuTaskId === task.id}
          >
            <MoreHorizontal className="size-4" />
          </button>
        </div>
      </div>
    )
  })
}
