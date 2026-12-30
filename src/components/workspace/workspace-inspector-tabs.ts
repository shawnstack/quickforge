import type { DocumentFormat } from './artifact-preview-utils'
import type { GitFileDiffResponse, WorkspaceFileResponse } from './workspace-types'
import type { SubagentRunPayload } from '@/lib/subagent-run-detail'
import type { WorkflowRunPayload } from '@/lib/workflow-run-payload'
import type { BotProcessTabPayload } from '@/lib/bot-process-turn'
import {
  normalizePersistedBotProcess,
  normalizePersistedGoal,
  normalizePersistedSubagentRun,
  normalizePersistedWorkflowRun,
} from './workspace-inspector-tab-payloads'

export type ReaderMode = 'file' | 'diff' | 'browser'

export type ReaderSource = 'workspace' | 'command-log'

export type ReaderTab = {
  id: string
  mode: ReaderMode
  path: string
  source?: ReaderSource
  sessionId?: string
  label?: string
  file?: WorkspaceFileResponse
  diff?: GitFileDiffResponse
  loading: boolean
  error?: string | { kind: 'file-not-found' }
  noChanges?: boolean
  targetLine?: number
  targetLineNonce?: number
}

export type WorkspacePanelPrimaryTabKind = 'files' | 'review' | 'terminal' | 'background-tasks' | 'browser' | 'side-chat'
export type WorkspacePanelTabKind = WorkspacePanelPrimaryTabKind | 'reader' | 'document' | 'subagent' | 'workflow' | 'goal' | 'bot-process'

export type WorkspacePanelTab = {
  id: string
  kind: WorkspacePanelTabKind
  url?: string
  browserSessionId?: string
  reviewView?: 'review' | 'changes'
  readerTabs?: ReaderTab[]
  activeReaderTabId?: string
  terminalSessionId?: string
  document?: {
    path: string
    format: DocumentFormat
  }
  goal?: { sessionId: string; goalId: string; view: 'progress' | 'edit' }
  subagentRun?: SubagentRunPayload
  workflowRun?: WorkflowRunPayload
  botProcess?: BotProcessTabPayload
  reloadNonce?: number
}

export function resolveDefaultBrowserSessionId(
  tabs: readonly WorkspacePanelTab[],
  sessionId: string | undefined,
  options?: { url?: string; browserSessionId?: string },
): string {
  if (options?.browserSessionId) return options.browserSessionId
  if (options?.url) return 'user-browser'
  if (!sessionId) return 'user-browser'
  const sessionBrowserId = `agent-browser:${sessionId}`
  const hasSessionBrowser = tabs.some((tab) => tab.kind === 'browser' && tab.browserSessionId === sessionBrowserId)
  return hasSessionBrowser ? 'user-browser' : sessionBrowserId
}

export function upsertGoalTab(tabs: WorkspacePanelTab[], goal: NonNullable<WorkspacePanelTab['goal']>) {
  const existing = tabs.find((tab) => tab.kind === 'goal' && tab.goal?.sessionId === goal.sessionId && tab.goal.goalId === goal.goalId)
  const id = existing?.id ?? `goal:${encodeURIComponent(goal.sessionId)}:${encodeURIComponent(goal.goalId)}`
  const tab: WorkspacePanelTab = { id, kind: 'goal', goal }
  return { tabs: existing ? tabs.map((entry) => entry.id === id ? tab : entry) : [...tabs, tab], activePanelTabId: id }
}

type PersistedWorkspacePanelTab = Pick<
  WorkspacePanelTab,
  'id' | 'kind' | 'url' | 'browserSessionId' | 'reviewView' | 'terminalSessionId' | 'document' | 'goal' | 'subagentRun' | 'workflowRun' | 'botProcess'
> & {
  reader?: {
    mode: 'file'
    path: string
    source?: ReaderSource
    sessionId?: string
    label?: string
  }
}

export type PersistedWorkspaceInspectorTabs = {
  tabs: PersistedWorkspacePanelTab[]
  activePanelTabId?: string
  readerNavigationVisible?: boolean
  open?: boolean
}

export type WorkspaceInspectorTabsStorage = Pick<Storage, 'getItem' | 'setItem'>

export type WorkspaceInspectorProjectToken = Readonly<{
  projectId: string
  epoch: number
}>

export type WorkspaceInspectorProjectGuard = {
  token: (projectId: string) => WorkspaceInspectorProjectToken
  isCurrent: (token: WorkspaceInspectorProjectToken) => boolean
  invalidate: () => number
}

export const WORKSPACE_INSPECTOR_TABS_STORAGE_PREFIX = 'quickforge:workspace-inspector-tabs:v2:'

function storagePart(value: string) {
  return encodeURIComponent(value)
}

export function workspaceInspectorTabsStorageKey(projectId: string, sessionId: string) {
  return `${WORKSPACE_INSPECTOR_TABS_STORAGE_PREFIX}${storagePart(projectId)}:${storagePart(sessionId)}`
}

function readerTabId(mode: ReaderMode, path: string) {
  return mode === 'browser' ? 'browser' : `${mode}:${path}`
}

function isWorkspacePanelTabKind(value: unknown): value is WorkspacePanelTabKind {
  return (
    value === 'files'
    || value === 'review'
    || value === 'terminal'
    || value === 'background-tasks'
    || value === 'browser'
    || value === 'side-chat'
    || value === 'reader'
    || value === 'document'
    || value === 'subagent'
    || value === 'workflow'
    || value === 'goal'
    || value === 'bot-process'
  )
}

function isDocumentFormat(value: unknown): value is DocumentFormat {
  return value === 'pdf' || value === 'docx' || value === 'excel' || value === 'pptx'
}

function defaultStorage(): WorkspaceInspectorTabsStorage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

function isPersistableAgentBrowserSessionId(browserSessionId: string, expectedSessionId?: string): boolean {
  if (!browserSessionId.startsWith('agent-browser:')) return false
  const rest = browserSessionId.slice('agent-browser:'.length)
  if (!rest || rest.includes(':subagent:')) return false
  if (expectedSessionId && rest !== expectedSessionId) return false
  return true
}

export function normalizePersistedPanelTabs(value: unknown, expectedSessionId?: string): WorkspacePanelTab[] {
  if (!Array.isArray(value)) return []
  const seenKeys = new Set<string>()
  const tabs: WorkspacePanelTab[] = []
  const claim = (key: string) => (seenKeys.has(key) ? false : (seenKeys.add(key), true))
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const raw = item as Partial<PersistedWorkspacePanelTab>
    if (typeof raw.id !== 'string' || !raw.id || !isWorkspacePanelTabKind(raw.kind)) continue
    if ((raw.kind === 'review' || raw.kind === 'side-chat' || raw.kind === 'background-tasks') && !claim(`singleton:${raw.kind}`)) continue
    if (raw.kind === 'reader') {
      const reader = raw.reader
      if (!reader || reader.mode !== 'file' || typeof reader.path !== 'string' || !reader.path) continue
      const source: ReaderSource | undefined = reader.source === 'command-log' ? 'command-log' : reader.source === 'workspace' ? 'workspace' : undefined
      if (source === 'command-log' && (typeof reader.sessionId !== 'string' || !reader.sessionId.trim())) continue
      const readerId = readerTabId(reader.mode, reader.path)
      tabs.push({
        id: raw.id,
        kind: raw.kind,
        readerTabs: [{ id: readerId, mode: reader.mode, path: reader.path, ...(source ? { source } : {}), ...(source === 'command-log' && typeof reader.sessionId === 'string' ? { sessionId: reader.sessionId.trim() } : {}), ...(source === 'command-log' && typeof reader.label === 'string' && reader.label ? { label: reader.label } : {}), loading: true }],
        activeReaderTabId: readerId,
      })
      continue
    }
    if (raw.kind === 'document') {
      const document = raw.document
      if (!document || typeof document.path !== 'string' || !document.path || !isDocumentFormat(document.format)) continue
      tabs.push({ id: raw.id, kind: raw.kind, document: { path: document.path, format: document.format } })
      continue
    }
    if (raw.kind === 'goal') {
      const goal = normalizePersistedGoal(raw.goal, expectedSessionId)
      if (goal && claim(`goal:${goal.sessionId}:${goal.goalId}`)) tabs.push({ id: raw.id, kind: raw.kind, goal })
      continue
    }
    if (raw.kind === 'bot-process') {
      const botProcess = normalizePersistedBotProcess(raw.botProcess)
      if (botProcess && claim(`bot:${botProcess.turnKey}`)) tabs.push({ id: raw.id, kind: raw.kind, botProcess })
      continue
    }
    if (raw.kind === 'subagent') {
      const subagentRun = normalizePersistedSubagentRun(raw.subagentRun)
      if (subagentRun && claim(`subagent:${subagentRun.runId}`)) tabs.push({ id: raw.id, kind: raw.kind, subagentRun })
      continue
    }
    if (raw.kind === 'workflow') {
      const workflowRun = normalizePersistedWorkflowRun(raw.workflowRun)
      if (workflowRun && claim(`workflow:${workflowRun.runId}`)) tabs.push({ id: raw.id, kind: raw.kind, workflowRun })
      continue
    }
    if (raw.kind === 'browser' && typeof raw.browserSessionId === 'string' && raw.browserSessionId.startsWith('agent-browser:')) {
      if (!isPersistableAgentBrowserSessionId(raw.browserSessionId, expectedSessionId) || !claim(`browser:${raw.browserSessionId}`)) continue
    }
    tabs.push({
      id: raw.id,
      kind: raw.kind,
      ...(raw.kind === 'browser' ? { url: typeof raw.url === 'string' ? raw.url : '', browserSessionId: typeof raw.browserSessionId === 'string' && raw.browserSessionId ? raw.browserSessionId : 'user-browser' } : {}),
      ...(raw.kind === 'review' ? { reviewView: raw.reviewView === 'review' ? 'review' as const : 'changes' as const } : {}),
      ...(raw.kind === 'terminal' && typeof raw.terminalSessionId === 'string' ? { terminalSessionId: raw.terminalSessionId } : {}),
      ...(raw.kind === 'files' || raw.kind === 'review' ? { readerTabs: [], activeReaderTabId: undefined } : {}),
    })
  }
  return tabs
}

export function readPersistedPanelTabs(
  projectId: string,
  sessionId: string | undefined,
  storage: WorkspaceInspectorTabsStorage | undefined = defaultStorage(),
): PersistedWorkspaceInspectorTabs {
  if (!sessionId || !storage) return { tabs: [], readerNavigationVisible: true }
  try {
    const raw = storage.getItem(workspaceInspectorTabsStorageKey(projectId, sessionId))
    if (!raw) return { tabs: [], readerNavigationVisible: true }
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceInspectorTabs> | null
    const tabs = normalizePersistedPanelTabs(parsed?.tabs, sessionId)
    const activePanelTabId = typeof parsed?.activePanelTabId === 'string' && tabs.some((tab) => tab.id === parsed.activePanelTabId)
      ? parsed.activePanelTabId
      : tabs[0]?.id
    const readerNavigationVisible = parsed?.readerNavigationVisible !== false
    const open = typeof parsed?.open === 'boolean' ? parsed.open : undefined
    return {
      tabs,
      ...(activePanelTabId ? { activePanelTabId } : {}),
      readerNavigationVisible,
      ...(open !== undefined ? { open } : {}),
    }
  } catch {
    return { tabs: [], readerNavigationVisible: true }
  }
}

export function serializePanelTabs(
  tabs: WorkspacePanelTab[],
  activePanelTabId: string | undefined,
  readerNavigationVisible = true,
  open?: boolean,
): PersistedWorkspaceInspectorTabs {
  const persistedTabs = tabs.flatMap((tab): PersistedWorkspacePanelTab[] => {
    if (tab.kind === 'browser' && tab.browserSessionId?.startsWith('agent-browser:') && !isPersistableAgentBrowserSessionId(tab.browserSessionId)) return []
    if (tab.kind === 'reader') {
      const reader = tab.readerTabs?.find((item) => item.id === tab.activeReaderTabId) ?? tab.readerTabs?.[0]
      if (!reader || reader.mode !== 'file' || !reader.path) return []
      if (reader.source === 'command-log') {
        if (!reader.sessionId) return []
        return [{
          id: tab.id,
          kind: tab.kind,
          reader: {
            mode: reader.mode,
            path: reader.path,
            source: 'command-log',
            sessionId: reader.sessionId,
            ...(reader.label ? { label: reader.label } : {}),
          },
        }]
      }
      return [{ id: tab.id, kind: tab.kind, reader: { mode: reader.mode, path: reader.path } }]
    }
    if (tab.kind === 'document') {
      if (!tab.document) return []
      return [{ id: tab.id, kind: tab.kind, document: { path: tab.document.path, format: tab.document.format } }]
    }
    if (tab.kind === 'goal') {
      const goal = normalizePersistedGoal(tab.goal)
      return goal ? [{ id: tab.id, kind: tab.kind, goal }] : []
    }
    if (tab.kind === 'bot-process') {
      const botProcess = normalizePersistedBotProcess(tab.botProcess)
      return botProcess ? [{ id: tab.id, kind: tab.kind, botProcess }] : []
    }
    if (tab.kind === 'subagent') {
      const subagentRun = normalizePersistedSubagentRun(tab.subagentRun)
      return subagentRun ? [{ id: tab.id, kind: tab.kind, subagentRun }] : []
    }
    if (tab.kind === 'workflow') {
      const workflowRun = normalizePersistedWorkflowRun(tab.workflowRun)
      return workflowRun ? [{ id: tab.id, kind: tab.kind, workflowRun }] : []
    }
    return [{
      id: tab.id,
      kind: tab.kind,
      ...(tab.kind === 'browser' ? { url: tab.url || '', browserSessionId: tab.browserSessionId || 'user-browser' } : {}),
      ...(tab.kind === 'review' ? { reviewView: tab.reviewView || 'changes' } : {}),
      ...(tab.kind === 'terminal' && tab.terminalSessionId ? { terminalSessionId: tab.terminalSessionId } : {}),
    }]
  })
  return {
    tabs: persistedTabs,
    activePanelTabId: activePanelTabId && persistedTabs.some((tab) => tab.id === activePanelTabId)
      ? activePanelTabId
      : persistedTabs[0]?.id,
    readerNavigationVisible,
    ...(typeof open === 'boolean' ? { open } : {}),
  }
}

export function writePersistedPanelTabs(
  projectId: string,
  sessionId: string | undefined,
  tabs: WorkspacePanelTab[],
  activePanelTabId: string | undefined,
  readerNavigationVisible: boolean,
  storage: WorkspaceInspectorTabsStorage | undefined = defaultStorage(),
  open?: boolean,
): boolean {
  if (!sessionId || !storage) return false
  try {
    const resolvedOpen = typeof open === 'boolean'
      ? open
      : readPersistedInspectorOpen(projectId, sessionId, storage)
    storage.setItem(
      workspaceInspectorTabsStorageKey(projectId, sessionId),
      JSON.stringify(serializePanelTabs(tabs, activePanelTabId, readerNavigationVisible, resolvedOpen)),
    )
    return true
  } catch {
    return false
  }
}

/** 读取本地缓存的右侧工作区面板展开态；无记录时返回 undefined。 */
export function readPersistedInspectorOpen(
  projectId: string,
  sessionId: string | undefined,
  storage: WorkspaceInspectorTabsStorage | undefined = defaultStorage(),
): boolean | undefined {
  if (!sessionId || !storage) return undefined
  try {
    const raw = storage.getItem(workspaceInspectorTabsStorageKey(projectId, sessionId))
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceInspectorTabs> | null
    return typeof parsed?.open === 'boolean' ? parsed.open : undefined
  } catch {
    return undefined
  }
}

/** 仅更新本地缓存中的展开态，保留已存标签页列表不覆盖。 */
export function writePersistedInspectorOpen(
  projectId: string,
  sessionId: string | undefined,
  open: boolean,
  storage: WorkspaceInspectorTabsStorage | undefined = defaultStorage(),
): boolean {
  if (!sessionId || !storage) return false
  try {
    const current = readPersistedPanelTabs(projectId, sessionId, storage)
    storage.setItem(
      workspaceInspectorTabsStorageKey(projectId, sessionId),
      JSON.stringify({
        tabs: serializePanelTabs(current.tabs, current.activePanelTabId, current.readerNavigationVisible !== false).tabs,
        ...(current.activePanelTabId ? { activePanelTabId: current.activePanelTabId } : {}),
        readerNavigationVisible: current.readerNavigationVisible !== false,
        open,
      }),
    )
    return true
  } catch {
    return false
  }
}

export function reorderPanelTabs(tabs: WorkspacePanelTab[], activeId: string, overId: string): WorkspacePanelTab[] {
  if (activeId === overId) return tabs
  const oldIndex = tabs.findIndex((tab) => tab.id === activeId)
  const newIndex = tabs.findIndex((tab) => tab.id === overId)
  if (oldIndex === -1 || newIndex === -1) return tabs
  const reordered = [...tabs]
  const [activeTab] = reordered.splice(oldIndex, 1)
  reordered.splice(newIndex, 0, activeTab)
  return reordered
}

function findSubagentRunTab(tabs: readonly WorkspacePanelTab[], runId: string) {
  return tabs.find((tab) => tab.kind === 'subagent' && tab.subagentRun?.runId === runId)
}

export function updateSubagentRunTab(
  tabs: WorkspacePanelTab[],
  payload: SubagentRunPayload,
): WorkspacePanelTab[] {
  const existing = findSubagentRunTab(tabs, payload.runId)
  if (!existing || existing.subagentRun?.fingerprint === payload.fingerprint) return tabs
  return tabs.map((tab) => tab.id === existing.id ? { ...tab, subagentRun: payload } : tab)
}

export function upsertSubagentRunTab(
  tabs: readonly WorkspacePanelTab[],
  payload: SubagentRunPayload,
  newTabId: string,
): { tabs: WorkspacePanelTab[]; tabId: string; created: boolean } {
  const existing = findSubagentRunTab(tabs, payload.runId)
  if (existing) {
    return {
      tabs: tabs.map((tab) => tab.id === existing.id ? { ...tab, subagentRun: payload } : tab),
      tabId: existing.id,
      created: false,
    }
  }
  return {
    tabs: [...tabs, { id: newTabId, kind: 'subagent', subagentRun: payload }],
    tabId: newTabId,
    created: true,
  }
}

function findWorkflowRunTab(tabs: readonly WorkspacePanelTab[], runId: string) {
  return tabs.find((tab) => tab.kind === 'workflow' && tab.workflowRun?.runId === runId)
}

export function updateWorkflowRunTab(
  tabs: WorkspacePanelTab[],
  payload: WorkflowRunPayload,
): WorkspacePanelTab[] {
  const existing = findWorkflowRunTab(tabs, payload.runId)
  if (!existing || existing.workflowRun?.fingerprint === payload.fingerprint) return tabs
  return tabs.map((tab) => tab.id === existing.id ? { ...tab, workflowRun: payload } : tab)
}

export function upsertWorkflowRunTab(
  tabs: readonly WorkspacePanelTab[],
  payload: WorkflowRunPayload,
  newTabId: string,
): { tabs: WorkspacePanelTab[]; tabId: string; created: boolean } {
  const existing = findWorkflowRunTab(tabs, payload.runId)
  if (existing) {
    return {
      tabs: tabs.map((tab) => tab.id === existing.id ? { ...tab, workflowRun: payload } : tab),
      tabId: existing.id,
      created: false,
    }
  }
  return {
    tabs: [...tabs, { id: newTabId, kind: 'workflow', workflowRun: payload }],
    tabId: newTabId,
    created: true,
  }
}

function findBotProcessTab(tabs: readonly WorkspacePanelTab[], turnKey: string, turnNumber?: number) {
  return tabs.find((tab) => tab.kind === 'bot-process' && tab.botProcess?.turnKey === turnKey)
    ?? (turnNumber !== undefined
      ? tabs.find((tab) => tab.kind === 'bot-process' && tab.botProcess?.turnNumber === turnNumber)
      : undefined)
}

export function upsertBotProcessTab(
  tabs: readonly WorkspacePanelTab[],
  payload: BotProcessTabPayload,
  newTabId: string,
): { tabs: WorkspacePanelTab[]; tabId: string; created: boolean } {
  const existing = findBotProcessTab(tabs, payload.turnKey, payload.turnNumber)
  if (existing) {
    return {
      tabs: tabs.map((tab) => tab.id === existing.id ? { ...tab, botProcess: payload } : tab),
      tabId: existing.id,
      created: false,
    }
  }
  return {
    tabs: [...tabs, { id: newTabId, kind: 'bot-process', botProcess: payload }],
    tabId: newTabId,
    created: true,
  }
}

export function nextPanelTabIndexFromTabs(tabs: WorkspacePanelTab[]) {
  const maxIndex = tabs.reduce((max, tab) => {
    const match = tab.id.match(/-(\d+)$/)
    if (!match) return max
    const value = Number(match[1])
    return Number.isFinite(value) ? Math.max(max, value) : max
  }, 0)
  return maxIndex + 1
}

export function createWorkspaceInspectorProjectGuard(): WorkspaceInspectorProjectGuard {
  let activeProjectId: string | undefined
  let epoch = 0
  return {
    token: (projectId) => {
      if (projectId !== activeProjectId) {
        activeProjectId = projectId
        epoch += 1
      }
      return { projectId, epoch }
    },
    isCurrent: (token) => token.projectId === activeProjectId && token.epoch === epoch,
    invalidate: () => {
      epoch += 1
      return epoch
    },
  }
}
