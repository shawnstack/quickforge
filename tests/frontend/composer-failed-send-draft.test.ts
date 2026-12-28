// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deferred, flushPromises, HookLifecycle, reactMockWithRuntime } from './helpers/hook-lifecycle'

vi.mock('react', async (importOriginal) => reactMockWithRuntime(await importOriginal<typeof import('react')>()))
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('@/components/ui/confirm-dialog', () => ({ showAlert: vi.fn(async () => {}) }))
vi.mock('@/storage', () => ({
  getAppStorage: () => ({ providerKeys: { get: async () => 'test-key' } }),
}))
vi.mock('../../src/components/chat/surface/ComposerPlusMenu', () => ({ useComposerPlusMenu: () => ({}) }))
vi.mock('../../src/components/chat/surface/ComposerAccessControls', () => ({ positionAgentAccessMenu: () => null }))
vi.mock('../../src/components/chat/panel-decoration/agent-access-menu', () => ({ registerAgentAccessMenuCloser: () => () => {} }))

import { loadComposerDraft } from '../../src/lib/composer-drafts'
import { createComposerStore, type ComposerStore } from '../../src/components/chat/surface/composer-store'
import { createComposerInputWiring } from '../../src/components/chat/panel-wiring/composer-input'
import { createSurfaceSendHooks } from '../../src/components/chat/panel-host/helpers'
import { useComposerDrafts } from '../../src/components/chat/panel-host/use-composer-drafts'
import { useSurfaceSendMessage } from '../../src/components/chat/surface/use-chat-surface-controls'
import type { Attachment } from '../../src/components/chat/surface/ChatTypes'
import type { MessageEditorElement } from '../../src/components/chat/chat-utils'

const DRAFTS_STORAGE_KEY = 'quickforge:composer-drafts:v1'
const SESSION_ID = 'sess-1'
const DRAFT_KEY = `session:${SESSION_ID}`

function readStoredDrafts(): Record<string, { text?: string }> {
  const raw = globalThis.localStorage.getItem(DRAFTS_STORAGE_KEY)
  return raw ? JSON.parse(raw) as Record<string, { text?: string }> : {}
}

/** 模拟 useSurfaceEditorBridge 挂在 `.qf-message-editor` 上的读写桥：值都从 composerStore 同步取。 */
function createBridgeEditor(store: ComposerStore): MessageEditorElement {
  const editor = {
    contextReferences: [],
    selectedCapabilities: [],
    onInput: undefined,
    onFilesChange: undefined,
    requestUpdate: () => {},
    querySelector: () => null,
  }
  Object.defineProperty(editor, 'value', {
    get: () => store.getText(),
    set: (text: unknown) => store.setText(typeof text === 'string' ? text : ''),
  })
  Object.defineProperty(editor, 'attachments', {
    get: () => store.getAttachments(),
    set: (files: unknown) => store.setAttachments(Array.isArray(files) ? files as Attachment[] : []),
  })
  return editor as unknown as MessageEditorElement
}

function createPanel(editor: MessageEditorElement): HTMLElement {
  const panel = {
    isConnected: true,
    querySelector: (selector: string) => selector === '.qf-message-editor' ? editor : null,
  }
  return panel as unknown as HTMLElement
}

function createHostRef() {
  const host = { contains: () => true } as unknown as HTMLDivElement
  return { current: host }
}

function createFakeAgent(prompt: (message: unknown) => Promise<boolean | void>) {
  return {
    sessionId: SESSION_ID,
    state: {
      isStreaming: false,
      messages: [],
      model: { provider: 'anthropic' },
      thinkingLevel: 'off',
    },
    prompt,
    subscribe: () => () => {},
  }
}

function createHarness(prompt: (message: unknown) => Promise<boolean | void>) {
  const composerStore = createComposerStore()
  const editor = createBridgeEditor(composerStore)
  const panel = createPanel(editor)
  const hostRef = createHostRef()
  const lifecycle = new HookLifecycle()
  const agent = createFakeAgent(prompt)
  let wiring!: ReturnType<typeof createComposerInputWiring>
  let send!: (input: string, attachments?: Attachment[]) => Promise<void>

  lifecycle.render(() => {
    const drafts = useComposerDrafts({ hostRef, sessionId: SESSION_ID, chatScope: 'global' })
    const refs = drafts.snapshotRuntimeRefs()
    wiring = createComposerInputWiring({
      panel,
      hostRef,
      sideChatMode: false,
      sessionId: SESSION_ID,
      currentDraftKey: refs.currentDraftKey,
      currentDraftContext: refs.currentDraftContext,
      composerDraftsRef: refs.composerDraftsRef,
      readyComposerPanels: refs.readyComposerPanels,
      draftRestoreGuard: refs.draftRestoreGuard,
      restoredDraftRef: refs.restoredDraftRef,
      restoredDraftIdRef: refs.restoredDraftIdRef,
      restoredDraftRestoreRef: refs.restoredDraftRestoreRef,
      applyingRestoredDraftRef: refs.applyingRestoredDraftRef,
      isDisposed: () => false,
      cancelRestoredDraftRestore: drafts.cancelRestoredDraftRestore,
      cancelPendingDraftSave: drafts.cancelPendingDraftSave,
      schedulePersistDraft: drafts.schedulePersistDraft,
      persistCurrentComposerDraft: drafts.persistCurrentComposerDraft,
      consumeRestoredDraft: drafts.consumeRestoredDraft,
      restoreDraftForSession: drafts.restoreDraftForSession,
      getSelectedCapabilities: () => [],
      restoreSelectedCapabilities: () => {},
      syncTaskLauncher: () => {},
      scheduleDecorate: () => {},
    })
    const input = wiring
    const surfaceHooks = createSurfaceSendHooks({
      sideChatMode: false,
      sessionId: SESSION_ID,
      currentDraftKey: refs.currentDraftKey,
      anchorSentUserMessage: false,
      draftRestoreGuard: refs.draftRestoreGuard,
      restoredDraftRef: refs.restoredDraftRef,
      composerDraftsRef: refs.composerDraftsRef,
      taskLauncherStateRef: { current: {} },
      cancelRestoredDraftRestore: drafts.cancelRestoredDraftRestore,
      cancelPendingDraftSave: drafts.cancelPendingDraftSave,
      consumeRestoredDraft: drafts.consumeRestoredDraft,
      onResetSideChatDraft: () => {},
      scrollSync: { enable: () => {}, enableWithAnchor: () => {} } as never,
      getControls: () => ({
        dismissAllSuggestions: () => {},
        hideTaskLauncher: () => {},
        removeCommandSuggestions: () => {},
        markComposerClearedForSend: () => input.markComposerClearedForSend(),
        persistRestoredSendDraft: () => input.persistRestoredSendDraft(),
      }),
    })
    const hooks = surfaceHooks
    send = useSurfaceSendMessage({
      agent: agent as never,
      composerStore,
      onBeforeSend: hooks.onBeforeSend,
      persistRestoredSendDraft: hooks.persistRestoredSendDraft,
      applyEditorText: (text) => composerStore.setText(text),
      applyEditorAttachments: (files) => composerStore.setAttachments(Array.isArray(files) ? files as Attachment[] : []),
      resumeTail: () => {},
    })
  })

  return { composerStore, wiring, lifecycle, send }
}

function typeDraft(harness: ReturnType<typeof createHarness>, text: string) {
  harness.composerStore.setText(text)
  harness.wiring.handleEditorInput(text)
  harness.wiring.flushComposerDraft()
}

let harnesses: Array<ReturnType<typeof createHarness>> = []

function trackHarness(prompt: (message: unknown) => Promise<boolean | void>) {
  const harness = createHarness(prompt)
  harnesses.push(harness)
  return harness
}

beforeEach(() => {
  globalThis.localStorage.clear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  for (const harness of harnesses) harness.lifecycle.unmount()
  harnesses = []
  vi.restoreAllMocks()
  vi.clearAllTimers()
})

describe('composer draft after a failed send', () => {
  it('persists the restored draft immediately when the prompt rejects, so a reload keeps it', async () => {
    const response = deferred<boolean | void>()
    const prompt = vi.fn(() => response.promise)
    const harness = trackHarness(prompt)
    typeDraft(harness, 'hello world')
    expect(readStoredDrafts()[DRAFT_KEY]?.text).toBe('hello world')

    const sending = harness.send('hello world')
    await flushPromises()
    expect(prompt).toHaveBeenCalledWith('hello world')
    expect(harness.composerStore.getText()).toBe('')
    expect(readStoredDrafts()[DRAFT_KEY]).toBeUndefined()

    response.reject(new Error('network down'))
    await sending

    expect(harness.composerStore.getText()).toBe('hello world')
    expect(readStoredDrafts()[DRAFT_KEY]?.text).toBe('hello world')
    await expect(loadComposerDraft(DRAFT_KEY)).resolves.toEqual({ text: 'hello world', attachments: [] })
  })

  it('persists the restored draft when the agent rejects the prompt without throwing', async () => {
    const harness = trackHarness(vi.fn(async () => false))
    typeDraft(harness, 'retry me')

    await harness.send('retry me')

    expect(harness.composerStore.getText()).toBe('retry me')
    expect(readStoredDrafts()[DRAFT_KEY]?.text).toBe('retry me')
  })

  it('keeps the restored draft when the session view flushes after a failed send', async () => {
    const harness = trackHarness(vi.fn(async () => { throw new Error('offline') }))
    typeDraft(harness, 'draft before switch')

    await harness.send('draft before switch')
    harness.wiring.flushComposerDraft()

    expect(readStoredDrafts()[DRAFT_KEY]?.text).toBe('draft before switch')
    await expect(loadComposerDraft(DRAFT_KEY)).resolves.toEqual({ text: 'draft before switch', attachments: [] })

    harness.wiring.flushComposerDraft()
    await expect(loadComposerDraft(DRAFT_KEY)).resolves.toEqual({ text: 'draft before switch', attachments: [] })
  })

  it('still clears the draft when the send succeeds and the view flushes later', async () => {
    const harness = trackHarness(vi.fn(async () => {}))
    typeDraft(harness, 'sent message')

    await harness.send('sent message')
    harness.wiring.flushComposerDraft()

    expect(harness.composerStore.getText()).toBe('')
    expect(readStoredDrafts()[DRAFT_KEY]).toBeUndefined()
  })

  it('still clears the stored draft when a flush lands between send start and editor clearing', async () => {
    const harness = trackHarness(vi.fn(async () => {}))
    typeDraft(harness, 'in flight')

    harness.wiring.markComposerClearedForSend()
    harness.wiring.flushComposerDraft()

    expect(readStoredDrafts()[DRAFT_KEY]).toBeUndefined()
  })

  it('updates side chat input memory with the draft restored after a failed send', () => {
    const composerStore = createComposerStore()
    const editor = createBridgeEditor(composerStore)
    const panel = createPanel(editor)
    let memoryText = ''
    const memory = { get: () => memoryText, set: (value: string) => { memoryText = value } }
    const wiring = createComposerInputWiring({
      panel,
      hostRef: createHostRef(),
      sideChatMode: true,
      sideChatInputMemory: memory,
      sessionId: SESSION_ID,
      currentDraftKey: DRAFT_KEY,
      currentDraftContext: { sessionId: SESSION_ID, scope: 'global' },
      composerDraftsRef: { current: new Map() },
      readyComposerPanels: new WeakSet(),
      draftRestoreGuard: { version: () => 0, isCurrent: () => true, invalidate: () => 1 },
      restoredDraftRef: { current: undefined },
      restoredDraftIdRef: { current: undefined },
      restoredDraftRestoreRef: { current: null },
      applyingRestoredDraftRef: { current: false },
      isDisposed: () => false,
      cancelRestoredDraftRestore: () => {},
      cancelPendingDraftSave: () => {},
      schedulePersistDraft: () => {},
      persistCurrentComposerDraft: () => {},
      consumeRestoredDraft: () => {},
      restoreDraftForSession: () => {},
      getSelectedCapabilities: () => [],
      restoreSelectedCapabilities: () => {},
      syncTaskLauncher: () => {},
      scheduleDecorate: () => {},
    })

    composerStore.setText('side draft')
    wiring.persistRestoredSendDraft()

    expect(memory.get()).toBe('side draft')
  })

  it('flushes a debounced empty draft immediately on view switch or unmount before the debounce timer fires', async () => {
    vi.useFakeTimers()
    try {
      const harness = trackHarness(vi.fn(async () => {}))
      typeDraft(harness, 'to be cleared')
      expect(readStoredDrafts()[DRAFT_KEY]?.text).toBe('to be cleared')

      harness.composerStore.setText('')
      harness.wiring.handleEditorInput('')
      expect(readStoredDrafts()[DRAFT_KEY]?.text).toBe('to be cleared')

      harness.wiring.flushComposerDraft()
      expect(readStoredDrafts()[DRAFT_KEY]).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })
})
