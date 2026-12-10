import type { ThinkingLevel } from '@earendil-works/pi-agent-core'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { MessageSquare } from 'lucide-react'
import { sameModelIdentity } from '@/lib/model-identity'
import { t } from '@/lib/i18n'
import type {
  ActiveTab,
  AgentProfile,
  AnyModel,
  ExecutionMode,
  FormState,
  HistoryFilters,
  HistoryPayload,
  ParsedTask,
  ProjectOption,
  RunStatus,
  ScheduledTask,
  ScheduledTaskRun,
  TaskStatus,
} from '../scheduled-tasks-types'

export const THINKING_OPTIONS: { value: ThinkingLevel; label: () => string }[] = [
  { value: 'off', label: () => t('thinkingOff') },
  { value: 'low', label: () => t('thinkingLow') },
  { value: 'medium', label: () => t('thinkingMedium') },
  { value: 'high', label: () => t('thinkingHigh') },
  { value: 'xhigh', label: () => t('thinkingXHigh') },
]

export function modelsEqual(left?: AnyModel, right?: AnyModel) {
  return sameModelIdentity(left, right)
}

function pad(value: number) {
  return String(value).padStart(2, '0')
}

export function formatDateTime(value?: string) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function truncateContent(value: string, max = 20) {
  const text = String(value || '').trim()
  return text.length > max ? `${text.slice(0, max)}...` : text
}

export function statusLabel(status: TaskStatus | RunStatus) {
  if (status === 'enabled') return t('taskEnabled')
  if (status === 'running') return t('taskRunning')
  if (status === 'paused') return t('taskPaused')
  if (status === 'completed') return t('taskFinished')
  if (status === 'success') return t('executionSuccess')
  return t('taskFailed')
}

export function statusBadgeClass(status: TaskStatus | RunStatus) {
  if (status === 'enabled' || status === 'success') return 'quickforge-settings-badge-success'
  if (status === 'running') return 'quickforge-settings-badge-info'
  if (status === 'paused') return 'quickforge-settings-badge-warning'
  if (status === 'failed') return 'quickforge-settings-badge-danger'
  return 'quickforge-settings-badge-muted'
}

export function executionModeLabel(mode?: ExecutionMode) {
  return mode === 'parallel' ? t('taskExecutionModeParallel') : t('taskExecutionModeSerial')
}

export function taskHasRunningRuns(task: ScheduledTask) {
  return Boolean(task.currentRunId || task.currentRunIds?.length)
}

export function canRunTaskNow(task: ScheduledTask) {
  return (task.executionMode ?? 'serial') === 'parallel' || !taskHasRunningRuns(task)
}

export function runConversationAction(run: ScheduledTaskRun, onOpenSession?: (sessionId: string) => void) {
  return (
    <button
      className="quickforge-settings-icon-action"
      type="button"
      disabled={!run.sessionId}
      title={run.sessionId ? t('viewConversation') : t('runNoSession')}
      aria-label={run.sessionId ? t('viewConversation') : t('runNoSession')}
      onClick={() => { if (run.sessionId) onOpenSession?.(run.sessionId) }}
    >
      <MessageSquare className="size-4" />
    </button>
  )
}

export type TaskEditorViewContext = {
  editingTask?: ScheduledTask
  form: FormState
  question: string
  parsedTask: ParsedTask | null
  loading: boolean
  error: string
  selectedModel?: AnyModel
  modelOptions: AnyModel[]
  thinkingLevel: ThinkingLevel
  projects: ProjectOption[]
  selectedProjectId: string
  agentProfiles: AgentProfile[]
  updateForm: <K extends keyof FormState>(key: K, value: FormState[K]) => void
  setSelectedModel: (model?: AnyModel) => void
  setThinkingLevel: (level: ThinkingLevel) => void
  setSelectedProjectId: (projectId: string) => void
  handleParse: () => Promise<void>
  handleSave: () => Promise<void>
  closeDialog: () => void
}

export type TaskDetailViewContext = {
  detailTask: ScheduledTask
  pendingTaskIds: Set<string>
  agentProfiles: AgentProfile[]
  setDetailTaskId: (taskId: string | null) => void
  taskAction: (taskId: string, action: 'run' | 'pause' | 'resume' | 'delete') => Promise<void>
  startEdit: (task: ScheduledTask) => void
  onOpenSession?: (sessionId: string) => void
}

export type TaskListViewContext = {
  tasks: ScheduledTask[]
  activeTab: ActiveTab
  enabledCount: number
  error: string
  loading: boolean
  openMenuTaskId: string | null
  pendingTaskIds: Set<string>
  historyFilters: HistoryFilters
  historyPayload: HistoryPayload
  historyLoading: boolean
  totalHistoryPages: number
  appliedHistoryFilters: HistoryFilters
  setActiveTab: (tab: ActiveTab) => void
  setDetailTaskId: (taskId: string | null) => void
  openCreateDialog: () => void
  loadHistory: (filters?: HistoryFilters) => Promise<void>
  updateHistoryFilter: <K extends keyof HistoryFilters>(key: K, value: HistoryFilters[K]) => void
  resetHistoryFilters: () => void
  applyHistoryFilters: () => void
  changeHistoryPage: (page: number) => void
  changeHistoryPageSize: (pageSize: number) => void
  toggleTaskMenu: (event: ReactMouseEvent<HTMLButtonElement>, taskId: string) => void
  taskAction: (taskId: string, action: 'run' | 'pause' | 'resume' | 'delete') => Promise<void>
  onOpenSession?: (sessionId: string) => void
}
