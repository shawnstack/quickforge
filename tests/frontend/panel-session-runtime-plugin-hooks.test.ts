// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const pluginApiMocks = vi.hoisted(() => ({
  loadPlugins: vi.fn(),
}))

vi.mock('@/components/plugins/plugin-api', () => ({
  loadPlugins: pluginApiMocks.loadPlugins,
}))

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('@/lib/slash-catalog', () => ({ fetchSlashCatalog: vi.fn().mockResolvedValue([]) }))
vi.mock('@/lib/composer-drafts', () => ({
  clearComposerDraft: vi.fn().mockResolvedValue(undefined),
  createComposerDraftRestoreGuard: () => ({ invalidate: vi.fn() }),
}))
vi.mock('@/lib/turn-summary-settings', () => ({
  getCachedTurnSummarySettings: () => ({ enabled: false }),
  subscribeTurnSummarySettings: () => () => {},
}))
vi.mock('@/lib/message-queue', () => ({
  loadStoredMessageQueueState: () => ({ items: [] }),
  saveStoredMessageQueueState: vi.fn(),
  clearStoredMessageQueueState: vi.fn(),
  subscribeMessageQueueStorage: () => () => {},
}))

import { createPanelSessionRuntime } from '../../src/components/chat/panel-host/panel-session-runtime'
import type { AgentLike, PropsRef, SurfaceSendHooks } from '../../src/components/chat/panel-host/types'
import type { ComposerDraftsController } from '../../src/components/chat/panel-host/use-composer-drafts'
import type { HostRuntimeRefs } from '../../src/components/chat/panel-host/use-host-refs'
import type { ComposerDraft, MessageEditorElement } from '../../src/components/chat/chat-utils'
import {
  ComposerPlusPopover,
  ComposerPlusTrigger,
  useComposerPlusMenu,
} from '../../src/components/chat/surface/ComposerPlusMenu'

function createTestRuntimeDeps(host: HTMLDivElement, panel: HTMLElement) {
  const surfaceSendHooksRef: { current: SurfaceSendHooks | null } = { current: null }
  const internalRefs = {
    surfaceSendHooksRef,
    artifactsSignatureRef: { current: '' },
    artifactsInputKeyRef: { current: '' },
    turnSummaryControllerRef: { current: null },
    decorateFnRef: { current: null },
    restoreSideChatDraftRef: { current: null },
    scrollSyncRef: { current: null },
    scheduleDecorateRef: { current: null },
    decorateInFlightRef: { current: false },
  }
  const runtimeRefs = {
    decorateFnRef: internalRefs.decorateFnRef,
    scheduleDecorateRef: internalRefs.scheduleDecorateRef,
    surfaceSendHooksRef,
    requestSurfaceDecorate: vi.fn(),
    requestSurfaceDecorateNow: vi.fn(),
    refreshTurnSummary: vi.fn(),
    confirmTurnSummary: vi.fn(),
    snoozeTurnSummary: vi.fn(),
    runDecorateAndRestoreSideChat: vi.fn(),
    setScrollSync: vi.fn(),
    getInternalRefs: () => internalRefs,
  } as unknown as HostRuntimeRefs

  const composerDraftsRef = { current: new Map<string, ComposerDraft>() }
  const schedulePersistDraft = vi.fn()
  const drafts = {
    cancelPendingDraftSave: vi.fn(),
    cancelRestoredDraftRestore: vi.fn(),
    consumeRestoredDraft: vi.fn(),
    schedulePersistDraft,
    persistCurrentComposerDraft: vi.fn(),
    restoreDraftForSession: vi.fn(),
    syncRestoredDraft: vi.fn(),
    tryRestorePendingDraft: vi.fn(),
    snapshotRuntimeRefs: () => ({
      currentDraftKey: 'session:sess-1',
      currentDraftContext: { sessionId: 'sess-1', scope: 'global' as const },
      draftRestoreGuard: { invalidate: vi.fn() },
      readyComposerPanels: new WeakSet<HTMLElement>(),
      composerDraftsRef,
      restoredDraftRef: { current: undefined },
      restoredDraftIdRef: { current: undefined },
      restoredDraftRestoreRef: { current: null },
      applyingRestoredDraftRef: { current: false },
    }),
  } as unknown as ComposerDraftsController

  const agent = {
    sessionId: 'sess-1',
    state: {
      isStreaming: false,
      messages: [],
    },
    subscribe: vi.fn(() => () => {}),
  } as unknown as AgentLike

  const propsRef = {
    current: {
      capabilities: {
        attachments: true,
        capabilitySuggestions: true,
        compaction: false,
        planMode: true,
        accessMode: true,
        rollback: true,
        retry: true,
        forkFromMessage: true,
        clientApiKeyCheck: false,
      },
      readOnly: false,
    } as unknown as PropsRef,
  }

  const scrollSync = {
    isEnabled: false,
    enable: vi.fn(),
    enableWithAnchor: vi.fn(),
    disable: vi.fn(),
    scheduleScrollToBottom: vi.fn(),
    beginProgrammaticScroll: vi.fn(),
    cleanup: vi.fn(),
  }

  return {
    surfaceSendHooksRef,
    schedulePersistDraft,
    runtimeDeps: {
      host,
      panel,
      hostRef: { current: host },
      surfaceRef: { current: null },
      agent,
      sessionId: 'sess-1',
      sideChatMode: false,
      hostProps: {
        readOnly: false,
        showTurnNavigation: false,
        taskLauncherEnabled: false,
        anchorSentUserMessage: false,
      },
      capabilitiesEnabled: true,
      compactionAvailable: false,
      drafts,
      projectCommands: {
        customCommandsRef: { current: [] },
        taskLauncherStateRef: { current: { visible: false } },
        slashCatalogProjectIdRef: { current: undefined },
      },
      runtimeRefs,
      propsRef,
      setTurnSummaryHandoff: vi.fn(),
      scrollSync: scrollSync as never,
      isDisposed: () => false,
      captureAnchor: () => undefined,
      leaseObservedNow: () => false,
      agentCanWrite: () => true,
      isManualCompacting: () => false,
      onResetSideChatDraft: vi.fn(),
      submitAskText: () => false,
    },
  }
}

describe('panel session runtime plugin hooks wiring', () => {
  let host: HTMLDivElement
  let panel: HTMLDivElement
  let editor: MessageEditorElement
  let plusContainer: HTMLDivElement
  let plusRoot: Root | null

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    pluginApiMocks.loadPlugins.mockReset()
    pluginApiMocks.loadPlugins.mockResolvedValue({
      plugins: [
        {
          name: 'documents',
          displayName: 'Documents',
          description: 'Create and edit documents',
          enabled: true,
          status: 'loaded',
        },
        {
          name: 'spreadsheets',
          displayName: 'Spreadsheets',
          description: 'Work with workbooks',
          enabled: true,
          status: 'loaded',
        },
      ],
    })

    host = document.createElement('div')
    panel = document.createElement('div')
    panel.className = 'qf-chat-panel'
    editor = document.createElement('div') as unknown as MessageEditorElement
    editor.className = 'qf-message-editor'
    editor.value = ''
    editor.attachments = []
    editor.contextReferences = []
    editor.selectedCapabilities = []
    const textarea = document.createElement('textarea')
    editor.appendChild(textarea)
    panel.appendChild(editor)
    host.appendChild(panel)
    document.body.appendChild(host)

    plusContainer = document.createElement('div')
    document.body.appendChild(plusContainer)
    plusRoot = null
  })

  afterEach(() => {
    if (plusRoot) {
      act(() => plusRoot?.unmount())
      plusRoot = null
    }
    plusContainer.remove()
    host.remove()
  })

  it('wires availablePluginRows and selectPluginCapability onto surfaceSendHooksRef during runtime init', async () => {
    const { surfaceSendHooksRef, schedulePersistDraft, runtimeDeps } = createTestRuntimeDeps(host, panel)
    const runtime = createPanelSessionRuntime(runtimeDeps)

    await runtime.composer.capabilitySuggestions.refresh()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(typeof surfaceSendHooksRef.current?.onBeforeSend).toBe('function')
    expect(typeof surfaceSendHooksRef.current?.dismissSuggestions).toBe('function')
    expect(typeof surfaceSendHooksRef.current?.availablePluginRows).toBe('function')
    expect(typeof surfaceSendHooksRef.current?.selectPluginCapability).toBe('function')

    const rows = surfaceSendHooksRef.current?.availablePluginRows?.() ?? []
    expect(rows.map((row) => row.pluginName)).toEqual(['documents', 'spreadsheets'])

    surfaceSendHooksRef.current?.selectPluginCapability?.('documents')

    expect(editor.selectedCapabilities).toEqual([
      expect.objectContaining({ type: 'plugin', pluginName: 'documents' }),
    ])
    expect(schedulePersistDraft).toHaveBeenCalledTimes(1)

    runtime.cleanupPreFlush()
    runtime.cleanupControllersBeforeScrollBottom(() => {})
    runtime.cleanupAfterScrollBottom()
    runtime.cleanupFinal()
  })

  it('exposes the plugins entry in ComposerPlusMenu through surfaceSendHooksRef', async () => {
    const { surfaceSendHooksRef, runtimeDeps } = createTestRuntimeDeps(host, panel)
    const runtime = createPanelSessionRuntime(runtimeDeps)

    await runtime.composer.capabilitySuggestions.refresh()
    await new Promise((resolve) => setTimeout(resolve, 0))

    function PlusMenuHarness() {
      const controller = useComposerPlusMenu()
      return createElement('div', null, [
        createElement(ComposerPlusPopover, {
          key: 'popover',
          controller,
          attachmentsEnabled: true,
          pluginsEnabled: true,
          availablePluginRows: () => surfaceSendHooksRef.current?.availablePluginRows?.() ?? [],
          selectPluginCapability: (pluginName: string) => surfaceSendHooksRef.current?.selectPluginCapability?.(pluginName),
          onPickAttachment: () => {},
        }),
        createElement(ComposerPlusTrigger, { key: 'trigger', controller }),
      ])
    }

    plusRoot = createRoot(plusContainer)
    act(() => {
      plusRoot!.render(createElement(PlusMenuHarness))
    })

    const trigger = plusContainer.querySelector<HTMLButtonElement>('.quickforge-plus-inline')!
    act(() => {
      trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    })

    const mainItems = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.quickforge-plus-popover-item'))
    expect(mainItems.map((item) => item.textContent)).toEqual([
      'composerAddAttachment',
      'composerAddPlugins',
    ])

    act(() => {
      mainItems[1].dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    })

    const pluginButton = document.body.querySelector<HTMLButtonElement>('[data-quickforge-plugin-name="spreadsheets"]')
    expect(pluginButton).not.toBeNull()

    act(() => {
      pluginButton!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    })

    expect(editor.selectedCapabilities).toEqual([
      expect.objectContaining({ type: 'plugin', pluginName: 'spreadsheets' }),
    ])

    runtime.cleanupPreFlush()
    runtime.cleanupControllersBeforeScrollBottom(() => {})
    runtime.cleanupAfterScrollBottom()
    runtime.cleanupFinal()
  })
})
