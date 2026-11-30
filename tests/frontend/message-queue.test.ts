import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_QUEUED_MESSAGES,
  MAX_QUEUED_MESSAGE_TEXT_LENGTH,
  createQueuedMessage,
  enqueueQueuedMessage,
  loadStoredMessageQueueState,
  moveQueuedMessage,
  moveQueuedMessageToHead,
  normalizeStoredMessageQueueState,
  removeQueuedMessage,
  replaceQueuedMessageText,
  saveStoredMessageQueueState,
  type QueuedMessage,
} from '@/lib/message-queue'
import { appCss } from '../helpers/app-css'

// Queue lifecycle wiring moved to `panel-wiring/message-queue.ts`; the host
// keeps the call sites. Read both so the contract stays pinned end to end.
const hostSource = [
  readFileSync(new URL('../../src/components/chat/ChatPanelHost.tsx', import.meta.url), 'utf8'),
  readFileSync(new URL('../../src/components/chat/panel-wiring/message-queue.ts', import.meta.url), 'utf8'),
].join('\n')
const agentManagerSource = readFileSync(new URL('../../src/hooks/useAgentManager.ts', import.meta.url), 'utf8')
const controllerSource = readFileSync(new URL('../../src/components/chat/panel-decoration/message-queue.ts', import.meta.url), 'utf8')
const todoSource = readFileSync(new URL('../../src/components/chat/panel-decoration/todo-write-summary.ts', import.meta.url), 'utf8')
const barrelSource = readFileSync(new URL('../../src/components/chat/panel-decoration.ts', import.meta.url), 'utf8')
const capabilitiesSource = readFileSync(new URL('../../src/lib/chat-capabilities.ts', import.meta.url), 'utf8')
const i18nSource = readFileSync(new URL('../../src/lib/i18n.ts', import.meta.url), 'utf8')
const cssSource = appCss

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('queued message pure operations', () => {
  it('trims text and rejects empty or oversized input', () => {
    expect(createQueuedMessage('  hi  ')).toMatchObject({ text: 'hi' })
    expect(createQueuedMessage('   ')).toBeNull()
    expect(createQueuedMessage('x'.repeat(MAX_QUEUED_MESSAGE_TEXT_LENGTH + 1))).toBeNull()
    const created = createQueuedMessage('a')
    expect(created).not.toBeNull()
    expect((created as { id: string }).id.length).toBeGreaterThan(0)
  })

  it('enforces the queue cap and FIFO order', () => {
    let items: QueuedMessage[] = []
    for (let i = 0; i < MAX_QUEUED_MESSAGES + 1; i++) {
      const next = enqueueQueuedMessage(items, `m${i}`)
      if (i < MAX_QUEUED_MESSAGES) items = next ?? []
      else expect(next).toBeNull()
    }
    expect(items).toHaveLength(MAX_QUEUED_MESSAGES)
    expect(items[0].text).toBe('m0')
  })

  it('removes and edits by id without touching siblings', () => {
    let items = enqueueQueuedMessage([], 'one') ?? []
    items = enqueueQueuedMessage(items, 'two') ?? []
    const idTwo = items[1].id
    items = replaceQueuedMessageText(items, idTwo, '  two! ') ?? items
    expect(items[1].text).toBe('two!')
    expect(replaceQueuedMessageText(items, 'missing', 'x')).toBeNull()
    expect(replaceQueuedMessageText(items, idTwo, '')).toBeNull()
    items = removeQueuedMessage(items, idTwo)
    expect(items.map((item) => item.text)).toEqual(['one'])
    expect(removeQueuedMessage(items, 'missing')).toHaveLength(1)
  })

  it('moves an item to the head preserving identity', () => {
    let items = enqueueQueuedMessage([], 'a') ?? []
    items = enqueueQueuedMessage(items, 'b') ?? []
    items = enqueueQueuedMessage(items, 'c') ?? []
    const moved = moveQueuedMessageToHead(items, items[2].id)
    expect(moved[0].text).toBe('c')
    expect(moved[0].id).toBe(items[2].id)
    expect(moveQueuedMessageToHead(items, 'missing').map((item) => item.text)).toEqual(['a', 'b', 'c'])
  })

  it('reorders by drag target index with clamping and identity', () => {
    let items = enqueueQueuedMessage([], 'a') ?? []
    items = enqueueQueuedMessage(items, 'b') ?? []
    items = enqueueQueuedMessage(items, 'c') ?? []

    // Move tail to head.
    let next = moveQueuedMessage(items, items[2].id, 0)
    expect(next.map((item) => item.text)).toEqual(['c', 'a', 'b'])
    expect(next[0].id).toBe(items[2].id)

    // Move head to tail.
    next = moveQueuedMessage(items, items[0].id, 2)
    expect(next.map((item) => item.text)).toEqual(['b', 'c', 'a'])

    // No-op same index / unknown id / clamped out-of-range indices.
    expect(moveQueuedMessage(items, items[1].id, 1)).toEqual(items)
    expect(moveQueuedMessage(items, 'missing', 0)).toEqual(items)
    expect(moveQueuedMessage(items, items[0].id, -5).map((item) => item.text)).toEqual(['a', 'b', 'c'])
    expect(moveQueuedMessage(items, items[2].id, 99).map((item) => item.text)).toEqual(['a', 'b', 'c'])
    // Fractional indices round: 1.6 → 2, so "b" moves to the tail.
    expect(moveQueuedMessage(items, items[1].id, 1.6).map((item) => item.text)).toEqual(['a', 'c', 'b'])
  })

  it('normalizes persisted state defensively', () => {
    expect(normalizeStoredMessageQueueState(null)).toEqual({ items: [], paused: false })
    expect(normalizeStoredMessageQueueState({ items: [
      { id: 'ok', text: ' kept ' },
      { id: '', text: 'no' },
      { id: 'bad-text' },
      { id: 'long', text: 'x'.repeat(MAX_QUEUED_MESSAGE_TEXT_LENGTH + 1) },
      'junk',
    ], paused: 'yes' })).toEqual({ items: [{ id: 'ok', text: 'kept' }], paused: false })
    expect(normalizeStoredMessageQueueState({ items: [], paused: true }).paused).toBe(true)
  })
})

describe('queued message persistence', () => {
  it('is a safe no-op without localStorage and round-trips with storage', () => {
    // No localStorage in the vitest node runtime: reads must be empty, writes silent.
    expect(loadStoredMessageQueueState('abc')).toEqual({ items: [], paused: false })
    expect(() => saveStoredMessageQueueState('abc', { items: [], paused: false })).not.toThrow()

    const backing = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => void backing.set(key, value),
      removeItem: (key: string) => void backing.delete(key),
    })

    try {
      // Pending ids are never persisted nor loaded.
      expect(loadStoredMessageQueueState('pending-xyz')).toEqual({ items: [], paused: false })
      saveStoredMessageQueueState('pending-xyz', { items: [{ id: 'q1', text: 'x' }], paused: false })
      expect(backing.size).toBe(0)

      saveStoredMessageQueueState('s1', {
        items: [{ id: 'q1', text: 'hello' }, { id: 'q2', text: '' }],
        paused: true,
      })
      const state = loadStoredMessageQueueState('s1')
      expect(state.items).toEqual([{ id: 'q1', text: 'hello' }])
      expect(state.paused).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('message queue source contracts', () => {
  it('wires the queue into the panel host lifecycle', () => {
    expect(hostSource).toContain('createMessageQueuePanelController({')
    expect(hostSource).toContain('loadStoredMessageQueueState(sessionId)')
    expect(hostSource).toContain("endedStatus === 'aborted' || endedStatus === 'error'")
    // Steering goes through ServerAgent.steer with a client timestamp so the
    // optimistic copy reconciles with the server echo by role+timestamp.
    expect(hostSource).toContain("await serverAgent.steer({ role: 'user', content: item.text, timestamp: Date.now(), ...(item.details ? { details: item.details } : {}) })")
    expect(hostSource).not.toContain('steerSessionMessage')
    expect(hostSource).toContain('queuedPromptTimer = window.setTimeout(')
    expect(hostSource).toContain('const head = messageQueue.getState().items[0]')
    expect(hostSource).toContain('messageQueue.removeItem(item.id)')
    expect(hostSource).toContain('cancelQueuedPrompt()')
    expect(hostSource).toContain('if (queuedPromptInFlight) messageQueue.restoreHead(queuedPromptInFlight)')
  })

  it('intercepts streaming Enter at capture phase and syncs the placeholder', () => {
    expect(controllerSource).toContain("textarea.addEventListener('keydown', keydownHandler, true)")
    expect(controllerSource).toContain("event.key === 'Process'")
    expect(controllerSource).toMatch(/enqueueTextValue\(value,.*pastedFilePaths/)
    expect(controllerSource).toContain("t('messageQueuePlaceholder')")
    expect(controllerSource).toContain('quickforge-msg-queue')
  })

  it('answers the pending ask card instead of queueing while it waits', () => {
    // 待答期间 Enter 必须落到提问卡片上：steer 只在轮边界被 drain，而 ask_user
    // 阻塞的那一轮永远走不到轮边界，入队等于让用户的消息静默等 30 分钟超时。
    expect(controllerSource).toContain('if (isAskPending?.() && submitAskText?.(value))')
    expect(controllerSource).toContain("t('askUserComposerPlaceholder')")
    // "立即" 同样走提问通道，而不是 steer。
    expect(hostSource).toContain('if (deps.isAskPending() && deps.submitAskText(item.text))')
    expect(hostSource).toContain('isAskPending: () => deps.isAskPending()')
    expect(hostSource).toContain('submitAskText: (text) => deps.submitAskText(text)')
    expect(hostSource).toContain('submitAskTextToPendingAsk(panel, text)')
    expect(barrelSource).toContain('submitAskTextToPendingAsk')
  })

  it('implements drag reorder with window-level pointer tracking', () => {
    expect(controllerSource).toContain('quickforge-msg-queue-handle')
    expect(controllerSource).toContain('dragSession = beginRowDragSession({')
    // Move/up must live on window capture — handle-scoped listeners miss the release.
    expect(controllerSource).toContain("window.addEventListener('pointermove', onMove, true)")
    expect(controllerSource).toContain("window.addEventListener('pointerup', onUp, true)")
    expect(controllerSource).toContain("window.addEventListener('pointercancel', onCancel, true)")
    // Geometry reads stay in the rAF tick; pointerup settles the last sample.
    expect(controllerSource).not.toContain('movePlaceholder(event.clientY)')
    expect(controllerSource).toContain('if (scrollRaf === null) scrollRaf = requestAnimationFrame(tick)')
    expect(controllerSource).toContain('movePlaceholder(lastClientY)')
    expect(controllerSource).toContain('if (ghost) {')
    expect(controllerSource).toContain('items = moveQueuedMessage(items, item.id, toIndex)')
  })

  it('keeps an in-flight drag alive across streaming decorate passes', () => {
    // Decorate passes re-render the panel on every agent delta while the
    // queue is visible; the drag owns the DOM until it ends, so renders are
    // parked instead of cancelling the gesture (no module-global session).
    expect(controllerSource).not.toContain('let cancelActiveRowDrag')
    expect(controllerSource).toContain('renderDeferredByDrag = true')
    // Session end rebuilds from authoritative items — cancelled gestures must
    // not leave the rows shuffled, parked renders must not be dropped. A
    // cancelled moved placeholder invalidates the same-state render signature.
    expect(controllerSource).toContain('if (moved) renderedSignature = null')
    expect(controllerSource).toContain('if (moved || renderDeferredByDrag) {')
    // Controller teardown still cancels the session without rebuilding.
    expect(controllerSource).toContain('session?.cancel()')
  })

  it('skips same-state streaming renders while preserving remounts and state changes', () => {
    expect(controllerSource).toContain('let renderedSignature: string | null = null')
    expect(controllerSource).toContain('const hadRoot = root?.isConnected === true')
    expect(controllerSource).toContain('renderedSignature === signature')
    expect(controllerSource).toContain('items,\n      paused,\n      streaming: isStreaming(),\n      canSteer: steeringEnabled(),\n      jumpingId,\n      editingId,')
    // The rebuild remains available when the root was newly created or detached.
    expect(controllerSource).toContain('if (hadRoot && root.isConnected && renderedSignature === signature) return')
  })

  it('preserves the live edit input across decorate-pass rebuilds', () => {
    expect(controllerSource).toContain('dataset.queueItemId')
    expect(controllerSource).toContain('liveEdit ? liveEdit.value : item.text')
  })

  it('keeps the queue mountable next to the React-rendered todo summary', () => {
    // The todo capsule is React-rendered inside the composer now, so the queue
    // controller no longer has to tolerate it as a between-siblings anchor; the
    // queue still only owns its own insertion point.
    expect(todoSource).not.toContain('quickforge-msg-queue')
    expect(controllerSource).toContain('composerShell')
    expect(barrelSource).toContain("export { createMessageQueuePanelController } from './panel-decoration/message-queue'")
  })

  it('keeps the queue stable when the goal strip sits between it and the editor', () => {
    // The goal strip legally hugs the editor; the queue tolerates it as a
    // follower instead of swapping positions on every decorate pass.
    expect(controllerSource).toContain("element.classList.contains('quickforge-goal-strip')")
  })

  it('treats the composer editor as a legal queue follower', () => {
    // `classList.contains` compares bare class names; the dotted literal never
    // matches, which would re-anchor the queue on every decorate pass.
    expect(controllerSource).toContain("element.classList.contains('qf-message-editor')")
    expect(controllerSource).not.toContain("classList.contains('.qf-message-editor')")
  })

  it('gates steering per capabilities and ships both languages', () => {
    expect(capabilitiesSource).toContain('messageSteering: boolean')
    expect(capabilitiesSource.indexOf('messageSteering: true'))
      .toBeLessThan(capabilitiesSource.indexOf('SIDE_CHAT_UI_CAPABILITIES'))
    expect(capabilitiesSource.match(/messageSteering: false/g)?.length).toBe(1)
    expect(i18nSource.match(/messageQueuePlaceholder:/g)?.length).toBe(2)
    expect(i18nSource.match(/messageQueueDragTitle:/g)?.length).toBe(2)
    expect(i18nSource).toContain("messageQueueJumpNow: 'Now'")
    expect(i18nSource).toContain("messageQueueJumpNow: '立即'")
    expect(cssSource).toContain('.quickforge-msg-queue {')
    expect(cssSource).toContain('.quickforge-msg-queue-icon-btn--danger:hover')
    expect(cssSource).toContain('.quickforge-msg-queue-handle {')
    expect(cssSource).toContain('.quickforge-msg-queue-drag-ghost {')
  })

  it('hands the just-saved queue to the background drainer on cleanup', () => {
    // Teardown cancels the 250ms auto-send timer; when the turn already ended
    // the persisted queue (incl. the restored head) must drain in the
    // background — strictly after the cleanup save so the drainer reads it.
    const drainIndex = hostSource.indexOf('drainStoredMessageQueue(sessionId')
    const cleanupSaveIndex = hostSource.lastIndexOf('saveStoredMessageQueueState(sessionId, messageQueue.getState())')
    expect(drainIndex).toBeGreaterThan(cleanupSaveIndex)
    expect(hostSource).toContain('void drainStoredMessageQueue(sessionId, serverAgent)')
    expect(hostSource).toContain('savedQueue.items.length > 0 && !savedQueue.paused && !agent.state.isStreaming')
  })

  it('reschedules the restored queue drain after switching back', () => {
    // Mount restore has no agent_end to come — reuse the regular 250ms
    // auto-send scheduling (submitQueuedPrompt) for the hydrated head.
    const restoreIndex = hostSource.indexOf('messageQueue.hydrate(storedQueue)')
    const fallbackEnd = hostSource.indexOf('onAgentEnd(status)', restoreIndex)
    expect(restoreIndex).toBeGreaterThan(-1)
    expect(fallbackEnd).toBeGreaterThan(restoreIndex)
    const fallback = hostSource.slice(restoreIndex, fallbackEnd)
    expect(fallback).toContain('!agent.state.isStreaming')
    expect(fallback).toContain('storedQueue.items.length > 0 && !storedQueue.paused')
    expect(fallback).toContain('queuedPromptTimer === undefined && queuedPromptInFlight === undefined')
    expect(fallback).toContain('if (head) submitQueuedPrompt(head)')
  })

  it('drains background-task queues from the agent manager on agent_end', () => {
    // Only background tasks (session switched away) drain here; the agent on
    // screen keeps using the panel host's in-memory queue to avoid double
    // writes. Aborted / errored turns pause instead — same policy as the host.
    expect(agentManagerSource).toContain('if (task.agent !== agentRef.current)')
    expect(agentManagerSource).toContain("if (endedStatus === 'aborted' || endedStatus === 'error') pauseStoredMessageQueue(sessionId)")
    expect(agentManagerSource).toContain('void drainStoredMessageQueue(sessionId, task.agent)')
  })
})
