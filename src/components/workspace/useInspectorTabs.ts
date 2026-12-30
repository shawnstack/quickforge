import { useEffect, useRef, useState } from 'react'
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core'
import type { DocumentFormat } from './artifact-preview-utils'
import type { WorkspacePanelView } from './workspace-types'
import { subagentRunStore, type SubagentRunPayload } from '@/lib/subagent-run-detail'
import { workflowRunStore, type WorkflowRunPayload } from '@/lib/workflow-run-payload'
import { findBrowserTabToReuse } from './workspace-tab-file-path'
import { nextPanelTabIndexFromTabs, readPersistedPanelTabs, reorderPanelTabs, resolveDefaultBrowserSessionId, serializePanelTabs, updateSubagentRunTab, updateWorkflowRunTab, upsertBotProcessTab, upsertSubagentRunTab, upsertWorkflowRunTab, writePersistedPanelTabs } from './workspace-inspector-tabs'
import { sessionInspectorStateStore } from './inspector-state-client'
import type { BotProcessTabPayload } from '@/lib/bot-process-turn'
import type { PersistedWorkspaceInspectorTabs, ReaderTab, WorkspacePanelPrimaryTabKind, WorkspacePanelTab, WorkspacePanelTabKind } from './workspace-inspector-tabs'

export function viewFromPanelKind(kind: WorkspacePanelPrimaryTabKind): WorkspacePanelView {
  return kind === 'review' ? 'changes' : kind === 'side-chat' ? 'files' : kind
}

function filterAvailablePanelTabs(
  tabs: WorkspacePanelTab[],
  options: { canUseTerminal: boolean; hideFileChanges?: boolean; sideChatEnabled?: boolean },
): WorkspacePanelTab[] {
  return tabs.filter((tab) => (
    (options.canUseTerminal || tab.kind !== 'terminal')
    && (options.sideChatEnabled !== false || tab.kind !== 'side-chat')
    && (!options.hideFileChanges || (tab.kind !== 'files' && tab.kind !== 'review'))
  ))
}

function tabsPersistSignature(
  tabs: WorkspacePanelTab[],
  activePanelTabId: string | undefined,
  readerNavigationVisible: boolean,
): string {
  return JSON.stringify(serializePanelTabs(tabs, activePanelTabId, readerNavigationVisible))
}

// Preserve the original mount-only storage snapshot and ref-based counter initialization.
/* eslint-disable react-hooks/refs */
export function useInspectorTabsState({ project, sessionId, canUseTerminal, hideFileChanges = false, sideChatEnabled = true }: { project?: { id: string }; sessionId?: string; canUseTerminal: boolean; hideFileChanges?: boolean; sideChatEnabled?: boolean }) {
  const initialPanelTabStateRef = useRef<PersistedWorkspaceInspectorTabs | undefined>(undefined)

  if (!initialPanelTabStateRef.current) {
    const storageProjectId = project?.id ?? 'global-workspace'
    initialPanelTabStateRef.current = sessionId ? readPersistedPanelTabs(storageProjectId, sessionId) : { tabs: [], readerNavigationVisible: true }
  }

  const [panelTabs, setPanelTabs] = useState<WorkspacePanelTab[]>(() => {
    const tabs = initialPanelTabStateRef.current?.tabs ?? []
    return filterAvailablePanelTabs(tabs, { canUseTerminal, hideFileChanges, sideChatEnabled })
  })

  const [activePanelTabId, setActivePanelTabId] = useState<string | undefined>(() => initialPanelTabStateRef.current?.activePanelTabId)

  const [draggingPanelTabId, setDraggingPanelTabId] = useState<string>()

  const [menuOpen, setMenuOpen] = useState(false)

  const [tabListOpen, setTabListOpen] = useState(false)

  const [readerNavigationVisible, setReaderNavigationVisible] = useState(() => initialPanelTabStateRef.current?.readerNavigationVisible !== false)

  const nextPanelTabIndexRef = useRef(nextPanelTabIndexFromTabs(initialPanelTabStateRef.current?.tabs ?? []))

  const openPanelTabRef = useRef<((kind: WorkspacePanelPrimaryTabKind, nextView?: WorkspacePanelView, options?: { url?: string; browserSessionId?: string; readerTab?: ReaderTab; reuseExistingBrowser?: boolean; focusIfExisting?: boolean }) => WorkspacePanelTab) | undefined>(undefined)

  const openSubagentRunTabRef = useRef<((payload: SubagentRunPayload) => void) | undefined>(undefined)
  const openWorkflowRunTabRef = useRef<((payload: WorkflowRunPayload) => void) | undefined>(undefined)
  const openBotProcessTabRef = useRef<((payload: BotProcessTabPayload) => void) | undefined>(undefined)
  return { initialPanelTabStateRef, panelTabs, setPanelTabs, activePanelTabId, setActivePanelTabId, draggingPanelTabId, setDraggingPanelTabId, menuOpen, setMenuOpen, tabListOpen, setTabListOpen, readerNavigationVisible, setReaderNavigationVisible, nextPanelTabIndexRef, openPanelTabRef, openSubagentRunTabRef, openWorkflowRunTabRef, openBotProcessTabRef }
}

/* eslint-enable react-hooks/refs */

type TabState = ReturnType<typeof useInspectorTabsState>

export function useInspectorTabsEffects({ panelTabs, setPanelTabs, activePanelTabId, setActivePanelTabId, readerNavigationVisible, setReaderNavigationVisible, nextPanelTabIndexRef, projectId = 'global-workspace', sessionId, canUseTerminal = true, hideFileChanges = false, sideChatEnabled = true }: TabState & { projectId?: string; sessionId?: string; canUseTerminal?: boolean; hideFileChanges?: boolean; sideChatEnabled?: boolean }) {
  const lastPersistedSignatureRef = useRef<string | null>(null)
  const prevSessionIdRef = useRef<string | undefined>(sessionId)
  const localMutatedRef = useRef(false)

  useEffect(() => {
    return subagentRunStore.subscribe((payload) => {
      setPanelTabs((current) => updateSubagentRunTab(current, payload))
    })
  }, [setPanelTabs])

  useEffect(() => {
    return workflowRunStore.subscribe((payload) => {
      setPanelTabs((current) => updateWorkflowRunTab(current, payload))
    })
  }, [setPanelTabs])

  // 订阅并拉取服务端落盘的右侧面板标签页，跨浏览器/重启无损恢复；若本地已修改则不覆盖。
  useEffect(() => {
    if (!sessionId) return undefined
    let active = true
    const applyRemoteSnapshot = (remoteSessionId: string, snapshot: { tabs: WorkspacePanelTab[]; activePanelTabId?: string; readerNavigationVisible: boolean }) => {
      if (!active || remoteSessionId !== sessionId || localMutatedRef.current) return
      const filtered = filterAvailablePanelTabs(snapshot.tabs, { canUseTerminal, hideFileChanges, sideChatEnabled })
      const nextActive = snapshot.activePanelTabId && filtered.some((tab) => tab.id === snapshot.activePanelTabId)
        ? snapshot.activePanelTabId
        : filtered[0]?.id
      const nextReaderNav = snapshot.readerNavigationVisible !== false
      nextPanelTabIndexRef.current = Math.max(nextPanelTabIndexRef.current, nextPanelTabIndexFromTabs(filtered))
      lastPersistedSignatureRef.current = tabsPersistSignature(filtered, nextActive, nextReaderNav)
      setPanelTabs(filtered)
      setActivePanelTabId(nextActive)
      setReaderNavigationVisible(nextReaderNav)
    }
    const unsubscribe = sessionInspectorStateStore.subscribe(applyRemoteSnapshot)
    void sessionInspectorStateStore.hydrateSession(projectId, sessionId).then((snapshot) => {
      if (snapshot) applyRemoteSnapshot(sessionId, snapshot)
    })
    return () => {
      active = false
      unsubscribe()
      void sessionInspectorStateStore.flushSession(sessionId, true)
    }
  }, [canUseTerminal, hideFileChanges, nextPanelTabIndexRef, projectId, sessionId, setActivePanelTabId, setPanelTabs, setReaderNavigationVisible, sideChatEnabled])

  useEffect(() => {
    const prevSessionId = prevSessionIdRef.current
    prevSessionIdRef.current = sessionId
    if (!sessionId) return
    const signature = tabsPersistSignature(panelTabs, activePanelTabId, readerNavigationVisible)
    // 首次挂载仅同步初始快照签名，避免在服务端 hydrate 完成前把空数组回写覆盖服务端。
    if (lastPersistedSignatureRef.current === null && prevSessionId === sessionId) {
      lastPersistedSignatureRef.current = signature
      return
    }
    if (lastPersistedSignatureRef.current === signature && prevSessionId === sessionId) return
    lastPersistedSignatureRef.current = signature
    localMutatedRef.current = true
    writePersistedPanelTabs(projectId, sessionId, panelTabs, activePanelTabId, readerNavigationVisible)
    sessionInspectorStateStore.patchState(projectId, sessionId, {
      tabs: panelTabs,
      activePanelTabId,
      readerNavigationVisible,
    })
  }, [activePanelTabId, panelTabs, projectId, readerNavigationVisible, sessionId])

  useEffect(() => {
    if (!activePanelTabId || panelTabs.some((tab) => tab.id === activePanelTabId)) return
    setActivePanelTabId(panelTabs[0]?.id)
  }, [activePanelTabId, panelTabs, setActivePanelTabId])
}

export function useInspectorTabsActions({ panelTabs, setPanelTabs, activePanelTabId, setActivePanelTabId, setDraggingPanelTabId, setMenuOpen, setTabListOpen, nextPanelTabIndexRef, openPanelTabRef, openSubagentRunTabRef, openWorkflowRunTabRef, openBotProcessTabRef, sessionId, onClearSideChat, onOpenChange, updatePanelTab }: TabState & { sessionId?: string; onClearSideChat: () => void; onOpenChange: (open: boolean) => void; updatePanelTab: (id: string, updater: (tab: WorkspacePanelTab) => WorkspacePanelTab) => void }) {
  function createPanelTab(kind: WorkspacePanelTabKind, options?: { url?: string; browserSessionId?: string; readerTab?: ReaderTab; document?: { path: string; format: DocumentFormat }; reviewView?: 'review' | 'changes' }): WorkspacePanelTab {
    const id = `${kind}-${nextPanelTabIndexRef.current++}`
    if (kind === 'browser') return { id, kind, url: options?.url || '', browserSessionId: options?.browserSessionId || 'user-browser' }
    if (kind === 'document') return { id, kind, document: options?.document }
    if (kind === 'reader') return { id, kind, readerTabs: options?.readerTab ? [options.readerTab] : [], activeReaderTabId: options?.readerTab?.id }
    if (kind === 'files' || kind === 'review') {
      return { id, kind, ...(kind === 'review' ? { reviewView: options?.reviewView || 'changes' } : {}), readerTabs: options?.readerTab ? [options.readerTab] : [], activeReaderTabId: options?.readerTab?.id }
    }
    return { id, kind }
  }

  function createReaderPanelTab(readerTab: ReaderTab): WorkspacePanelTab {
    return createPanelTab('reader', { readerTab })
  }

  function openPanelTab(kind: WorkspacePanelPrimaryTabKind, nextView: WorkspacePanelView = viewFromPanelKind(kind), options?: { url?: string; browserSessionId?: string; readerTab?: ReaderTab; reuseExistingBrowser?: boolean; focusIfExisting?: boolean }) {
    const resolvedBrowserSessionId = kind === 'browser'
      ? resolveDefaultBrowserSessionId(panelTabs, sessionId, options)
      : undefined
    const resolvedOptions = kind === 'browser'
      ? { ...options, browserSessionId: resolvedBrowserSessionId }
      : options
    const existing = kind === 'review' || kind === 'side-chat' || kind === 'background-tasks'
      ? panelTabs.find((tab) => tab.kind === kind)
      : kind === 'browser' && resolvedOptions?.url
        ? findBrowserTabToReuse(panelTabs.filter((tab) => tab.kind !== 'browser' || (tab.browserSessionId || 'user-browser') === resolvedBrowserSessionId), resolvedOptions.url)
        : kind === 'browser' && resolvedOptions?.reuseExistingBrowser
          ? panelTabs.find((tab) => tab.kind === 'browser' && (tab.browserSessionId || 'user-browser') === resolvedBrowserSessionId)
          : undefined
    const targetTab = existing || createPanelTab(kind, { ...resolvedOptions, ...(kind === 'review' ? { reviewView: nextView === 'review' ? 'review' : 'changes' } : {}) })
    if (!existing) setPanelTabs((prev) => [...prev, targetTab])
    if (existing?.kind === 'review') {
      updatePanelTab(existing.id, (tab) => ({ ...tab, reviewView: nextView === 'review' ? 'review' : 'changes' }))
    }
    if (existing?.kind === 'browser' && resolvedOptions?.url) {
      updatePanelTab(existing.id, (tab) => ({ ...tab, reloadNonce: (tab.reloadNonce ?? 0) + 1 }))
    }
    if (!existing || resolvedOptions?.focusIfExisting !== false) {
      setActivePanelTabId(targetTab.id)
    }
    setMenuOpen(false)
    return targetTab
  }

  openPanelTabRef.current = openPanelTab

  function openSubagentRunTab(payload: SubagentRunPayload) {
    const nextId = `subagent-${nextPanelTabIndexRef.current}`
    const result = upsertSubagentRunTab(panelTabs, payload, nextId)
    if (result.created) nextPanelTabIndexRef.current += 1
    setPanelTabs(result.tabs)
    setActivePanelTabId(result.tabId)
    setMenuOpen(false)
  }

  openSubagentRunTabRef.current = openSubagentRunTab

  function openWorkflowRunTab(payload: WorkflowRunPayload) {
    const nextId = `workflow-${nextPanelTabIndexRef.current}`
    const result = upsertWorkflowRunTab(panelTabs, payload, nextId)
    if (result.created) nextPanelTabIndexRef.current += 1
    setPanelTabs(result.tabs)
    setActivePanelTabId(result.tabId)
    setMenuOpen(false)
  }

  openWorkflowRunTabRef.current = openWorkflowRunTab

  function openBotProcessTab(payload: BotProcessTabPayload) {
    const nextId = `bot-process-${nextPanelTabIndexRef.current}`
    const result = upsertBotProcessTab(panelTabs, payload, nextId)
    if (result.created) nextPanelTabIndexRef.current += 1
    setPanelTabs(result.tabs)
    setActivePanelTabId(result.tabId)
    setMenuOpen(false)
  }

  openBotProcessTabRef.current = openBotProcessTab

  function activatePanelTab(tab: WorkspacePanelTab) {
    setActivePanelTabId(tab.id)
  }

  function handlePanelTabDragStart(event: DragStartEvent) {
    setDraggingPanelTabId(event.active.id as string)
    setMenuOpen(false)
    setTabListOpen(false)
  }

  function finishPanelTabDrag() {
    setDraggingPanelTabId(undefined)
  }

  function handlePanelTabDragEnd(event: DragEndEvent) {
    finishPanelTabDrag()
    const { active, over } = event
    if (!over) return
    setPanelTabs((prev) => reorderPanelTabs(prev, active.id as string, over.id as string))
  }

  function clearSideChat() {
    onClearSideChat()
  }

  function closePanelTab(id: string) {
    setPanelTabs((prev) => {
      const index = prev.findIndex((tab) => tab.id === id)
      const next = prev.filter((tab) => tab.id !== id)
      if (next.length === 0) {
        setActivePanelTabId(undefined)
        onOpenChange(false)
        return next
      }
      if (activePanelTabId === id) {
        const nextActive = next[index] ?? next[index - 1]
        setActivePanelTabId(nextActive?.id)
      }
      return next
    })
  }

  function closeOtherPanelTabs() {
    const activeTab = panelTabs.find((tab) => tab.id === activePanelTabId) ?? panelTabs[0]
    if (!activeTab) return
    setPanelTabs([activeTab])
    setActivePanelTabId(activeTab.id)
    setTabListOpen(false)
  }

  function closeAllPanelTabs() {
    setPanelTabs([])
    setActivePanelTabId(undefined)
    setTabListOpen(false)
    onOpenChange(false)
  }
  return { createPanelTab, createReaderPanelTab, openPanelTab, openSubagentRunTab, openWorkflowRunTab, activatePanelTab, handlePanelTabDragStart, finishPanelTabDrag, handlePanelTabDragEnd, clearSideChat, closePanelTab, closeOtherPanelTabs, closeAllPanelTabs }
}
