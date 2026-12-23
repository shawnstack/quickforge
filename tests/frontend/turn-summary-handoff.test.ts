import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import {
  DEFAULT_TURN_SUMMARY_SETTINGS,
  getCachedTurnSummarySettings,
  normalizeTurnSummarySettings,
  saveTurnSummarySettings,
  subscribeTurnSummarySettings,
  type TurnSummarySettings,
} from '../../src/lib/turn-summary-settings'
import {
  computeTurnSummarySnoozeStep,
  countTurnsSinceLastSummary,
  createMemoryTurnSummarySessionStateStore,
  evaluateTurnSummaryHandoff,
  setupTurnSummaryHandoff,
  type TurnSummaryHandoffSnapshot,
} from '../../src/components/chat/panel-wiring/turn-summary-handoff'
import { TurnSummaryHandoffStrip } from '../../src/components/chat/surface/TurnSummaryHandoffStrip'

vi.mock('@/lib/i18n', () => ({
  t: (key: string, params?: Record<string, string | number>) => {
    if (!params) return key
    return `${key}:${JSON.stringify(params)}`
  },
}))

function userMessage(text: string) {
  return { role: 'user', content: [{ type: 'text', text }] }
}

function assistantMessage(text: string) {
  return { role: 'assistant', content: [{ type: 'text', text }] }
}

function compactSummaryMessage(summary: string) {
  return {
    role: 'user',
    content: [{ type: 'text', text: `<compact_summary>\n${summary}\n</compact_summary>` }],
    details: { quickforgeCompaction: { kind: 'summary' } },
  }
}

function buildConversation(turnCount: number) {
  const messages: unknown[] = []
  for (let i = 1; i <= turnCount; i += 1) {
    messages.push(userMessage(`u-${i}`), assistantMessage(`a-${i}`))
  }
  return messages
}

describe('turn-summary-settings normalization and reactive broadcast', () => {
  it('normalizes defaults, clamps bounds, preserves 0 for disabled forceTurns, and enforces forceTurns > suggestedTurns', () => {
    expect(DEFAULT_TURN_SUMMARY_SETTINGS).toEqual({
      enabled: true,
      suggestedTurns: 20,
      forceTurns: 40,
    })
    expect(normalizeTurnSummarySettings(null)).toEqual(DEFAULT_TURN_SUMMARY_SETTINGS)
    expect(normalizeTurnSummarySettings({})).toEqual(DEFAULT_TURN_SUMMARY_SETTINGS)
    const saved = { enabled: false, suggestedTurns: 40, forceTurns: 60 }
    expect(normalizeTurnSummarySettings(saved)).toEqual(saved)
    expect(normalizeTurnSummarySettings({ enabled: true, suggestedTurns: 2, forceTurns: 0 })).toEqual({
      enabled: true,
      suggestedTurns: 5,
      forceTurns: 0,
    })
    expect(normalizeTurnSummarySettings({ enabled: true, suggestedTurns: 40, forceTurns: 30 })).toEqual({
      enabled: true,
      suggestedTurns: 40,
      forceTurns: 41,
    })
    expect(normalizeTurnSummarySettings({ enabled: true, suggestedTurns: 150, forceTurns: 999 })).toEqual({
      enabled: true,
      suggestedTurns: 100,
      forceTurns: 200,
    })
  })

  it('suggests at 20 and forces at 40 completed turns by default', () => {
    const modeAt = (turnCount: number) => evaluateTurnSummaryHandoff({
      settings: normalizeTurnSummarySettings(undefined),
      turnCount,
      eligible: true,
      isRunning: false,
      completedTurnInView: true,
      sessionState: { handledTurnCount: 0, snoozedUntilTurn: 0, autoAttemptedTurnCount: 0 },
    }).mode
    expect(modeAt(19)).toBe('none')
    expect(modeAt(20)).toBe('prompt_suggested')
    expect(modeAt(39)).toBe('prompt_suggested')
    expect(modeAt(40)).toBe('auto_force')
  })

  it('broadcasts cache updates immediately on save without requiring a page reload', async () => {
    const stored = new Map<string, unknown>()
    const storage = {
      settings: {
        get: async (key: string) => stored.get(key),
        set: async (key: string, value: unknown) => { stored.set(key, value) },
      },
    } as never
    const seen: TurnSummarySettings[] = []
    const unsubscribe = subscribeTurnSummarySettings(() => {
      seen.push(getCachedTurnSummarySettings())
    })
    try {
      await saveTurnSummarySettings(storage, { enabled: true, suggestedTurns: 12, forceTurns: 25 })
      expect(seen).toEqual([{ enabled: true, suggestedTurns: 12, forceTurns: 25 }])
      expect(getCachedTurnSummarySettings()).toEqual({ enabled: true, suggestedTurns: 12, forceTurns: 25 })
    } finally {
      unsubscribe()
    }
  })
})

describe('countTurnsSinceLastSummary', () => {
  it('counts only real user turns after the latest compaction summary and ignores internal user messages', () => {
    const messages = [
      ...buildConversation(10),
      compactSummaryMessage('old summary'),
      { role: 'user', content: [{ type: 'text', text: 'goal' }], metadata: { quickforgeGoalRun: 'execution' } },
      { role: 'user', content: [{ type: 'text', text: 'bg' }], details: { quickforgeBackgroundCommand: { id: '1' } } },
      userMessage('real-1'),
      assistantMessage('ans-1'),
      { role: 'user-with-attachments', content: [{ type: 'text', text: 'real-2' }] },
      assistantMessage('ans-2'),
    ]
    expect(countTurnsSinceLastSummary(messages)).toBe(2)
  })
})

describe('setupTurnSummaryHandoff controller', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows suggested prompt at threshold, supports snooze, and hands off via /summary with agent_end before session_forked without flicker', async () => {
    const stateStore = createMemoryTurnSummarySessionStateStore()
    let messages = buildConversation(6)
    let settings: TurnSummarySettings = { enabled: true, suggestedTurns: 6, forceTurns: 10 }
    let streaming = false
    const sent: string[] = []
    const toasts: Array<{ title: string; status: string }> = []
    const snapshots: TurnSummaryHandoffSnapshot[] = []

    const controller = setupTurnSummaryHandoff({
      sessionId: 'sess-1',
      getMessages: () => messages,
      getSettings: () => settings,
      isEligible: () => !streaming,
      isStreaming: () => streaming,
      canWrite: () => true,
      send: async (text) => {
        sent.push(text)
        return true
      },
      addToast: (toast) => { toasts.push({ title: toast.title, status: toast.status }) },
      onChange: (snapshot) => { snapshots.push(snapshot) },
      stateStore,
    })

    expect(controller.getSnapshot()).toMatchObject({
      visible: true,
      mode: 'suggested',
      turnCount: 6,
      snoozeStep: computeTurnSummarySnoozeStep(6),
    })

    controller.snooze()
    expect(controller.getSnapshot().visible).toBe(false)

    messages = buildConversation(8)
    controller.refresh()
    expect(controller.getSnapshot().visible).toBe(false)

    messages = buildConversation(9)
    controller.refresh()
    expect(controller.getSnapshot()).toMatchObject({ visible: true, mode: 'suggested', turnCount: 9 })

    await controller.confirm()
    await controller.confirm()
    expect(sent).toEqual(['/summary'])
    expect(controller.getSnapshot().visible).toBe(false)

    controller.handleEvent({ type: 'agent_start' })
    streaming = true
    controller.handleEvent({ type: 'agent_end' })
    streaming = false
    expect(controller.getSnapshot().visible).toBe(false)

    controller.handleEvent({ type: 'session_forked', sourceSessionId: 'sess-1' })
    expect(toasts).toEqual([{ title: 'turnSummaryHandoffDone', status: 'idle' }])
    expect(controller.getSnapshot().visible).toBe(false)

    controller.cleanup()

    const reopened = setupTurnSummaryHandoff({
      sessionId: 'sess-1',
      getMessages: () => messages,
      getSettings: () => settings,
      isEligible: () => true,
      isStreaming: () => false,
      canWrite: () => true,
      send: async (text) => {
        sent.push(text)
        return true
      },
      addToast: () => {},
      onChange: () => {},
      stateStore,
    })
    expect(reopened.getSnapshot().visible).toBe(false)
    expect(sent).toEqual(['/summary'])

    messages = buildConversation(15)
    reopened.refresh()
    expect(reopened.getSnapshot()).toMatchObject({ visible: true, mode: 'suggested', turnCount: 6 })
    reopened.cleanup()
    settings = { ...settings, enabled: false }
    expect(snapshots.length).toBeGreaterThan(0)
  })

  it('does not auto-force when merely reopening an old long session, only auto-forces after a completed turn in view, and never loops on failure', async () => {
    const stateStore = createMemoryTurnSummarySessionStateStore()
    let messages = buildConversation(10)
    const settings: TurnSummarySettings = { enabled: true, suggestedTurns: 6, forceTurns: 10 }
    let streaming = false
    const sent: string[] = []
    const toasts: Array<{ title: string; status: string; message?: string }> = []

    const controller = setupTurnSummaryHandoff({
      sessionId: 'sess-force',
      getMessages: () => messages,
      getSettings: () => settings,
      isEligible: () => !streaming,
      isStreaming: () => streaming,
      canWrite: () => true,
      send: async (text) => {
        sent.push(text)
        return true
      },
      addToast: (toast) => { toasts.push(toast) },
      onChange: () => {},
      stateStore,
    })

    expect(sent).toEqual([])
    expect(controller.getSnapshot()).toMatchObject({ visible: true, mode: 'force', turnCount: 10 })

    streaming = true
    controller.handleEvent({ type: 'agent_start' })
    messages = buildConversation(11)
    streaming = false
    controller.handleEvent({ type: 'agent_end', status: 'idle' })
    await Promise.resolve()

    expect(sent).toEqual(['/summary'])
    expect(controller.getSnapshot().visible).toBe(false)

    controller.handleEvent({ type: 'agent_start' })
    controller.handleEvent({ type: 'agent_end', status: 'error', errorMessage: 'API timeout' })
    expect(toasts).toEqual([{ sessionId: 'sess-force', title: 'turnSummaryHandoffFailed', status: 'error', message: 'API timeout' }])
    expect(controller.getSnapshot()).toMatchObject({ visible: true, mode: 'force', turnCount: 11 })

    controller.refresh()
    await Promise.resolve()
    expect(sent).toEqual(['/summary'])

    controller.cleanup()
  })

  it('guards against late send rejection after cleanup and resets on start watchdog timeout', async () => {
    const stateStore = createMemoryTurnSummarySessionStateStore()
    const messages = buildConversation(6)
    const settings: TurnSummarySettings = { enabled: true, suggestedTurns: 6, forceTurns: 0 }
    const toasts: unknown[] = []
    let resolveSend!: (accepted: boolean) => void

    const controller = setupTurnSummaryHandoff({
      sessionId: 'sess-late',
      getMessages: () => messages,
      getSettings: () => settings,
      isEligible: () => true,
      isStreaming: () => false,
      canWrite: () => true,
      send: () => new Promise<boolean>((resolve) => { resolveSend = resolve }),
      addToast: (toast) => { toasts.push(toast) },
      onChange: () => {},
      startTimeoutMs: 500,
      stateStore,
    })

    const pendingConfirm = controller.confirm()
    controller.cleanup()
    resolveSend(false)
    await pendingConfirm
    expect(toasts).toEqual([])

    const watchdogController = setupTurnSummaryHandoff({
      sessionId: 'sess-watchdog',
      getMessages: () => messages,
      getSettings: () => settings,
      isEligible: () => true,
      isStreaming: () => false,
      canWrite: () => true,
      send: async () => true,
      addToast: () => {},
      onChange: () => {},
      startTimeoutMs: 500,
      stateStore,
    })
    await watchdogController.confirm()
    expect(watchdogController.getSnapshot().visible).toBe(false)
    vi.advanceTimersByTime(500)
    expect(watchdogController.getSnapshot().visible).toBe(true)
    watchdogController.cleanup()
  })

  it('never shows prompts or forks /summary for bot-owned sessions', async () => {
    const stateStore = createMemoryTurnSummarySessionStateStore()
    let messages = buildConversation(60)
    const settings: TurnSummarySettings = { enabled: true, suggestedTurns: 5, forceTurns: 10 }
    let streaming = false
    const sent: string[] = []

    const controller = setupTurnSummaryHandoff({
      sessionId: 'bot-12345678-abcd',
      getMessages: () => messages,
      getSettings: () => settings,
      isEligible: () => !streaming,
      isStreaming: () => streaming,
      canWrite: () => true,
      send: async (text) => {
        sent.push(text)
        return true
      },
      addToast: () => {},
      onChange: () => {},
      stateStore,
    })

    expect(controller.getSnapshot().visible).toBe(false)

    streaming = true
    controller.handleEvent({ type: 'agent_start' })
    messages = buildConversation(61)
    streaming = false
    controller.handleEvent({ type: 'agent_end', status: 'idle' })
    await Promise.resolve()

    expect(sent).toEqual([])
    expect(controller.getSnapshot().visible).toBe(false)

    await controller.confirm()
    expect(sent).toEqual([])
    controller.cleanup()
  })
})

describe('TurnSummaryHandoffStrip component', () => {
  type Node = ReactElement<{ children?: unknown; onClick?: () => void; disabled?: boolean; className?: string; 'data-turn-summary-mode'?: string }>
  function collect(tree: unknown): Node[] {
    if (Array.isArray(tree)) return tree.flatMap(collect)
    if (!tree || typeof tree !== 'object' || !('props' in tree)) return []
    const node = tree as Node
    return [node, ...collect(node.props.children)]
  }

  it('renders null when hidden and wires confirm/snooze actions when visible', () => {
    expect(TurnSummaryHandoffStrip({ snapshot: null })).toBeNull()
    expect(TurnSummaryHandoffStrip({
      snapshot: { visible: false, mode: null, turnCount: 5, suggestedTurns: 20, forceTurns: 30, snoozeStep: 5, busy: false },
    })).toBeNull()

    const onConfirm = vi.fn()
    const onSnooze = vi.fn()
    const tree = TurnSummaryHandoffStrip({
      snapshot: { visible: true, mode: 'force', turnCount: 30, suggestedTurns: 20, forceTurns: 30, snoozeStep: 5, busy: false },
      onConfirm,
      onSnooze,
    })
    const all = collect(tree)
    expect(all[0].props['data-turn-summary-mode']).toBe('force')
    const buttons = all.filter((node) => node.type === 'button')
    expect(buttons).toHaveLength(2)
    buttons[0].props.onClick?.()
    buttons[1].props.onClick?.()
    expect(onSnooze).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})
