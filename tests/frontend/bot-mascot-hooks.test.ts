// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MascotStateId } from '../../src/components/bots/mascot/mascot-geometry'
import type { MascotSignals } from '../../src/components/bots/mascot/mascot-state'
import { ComposerBotMascot } from '../../src/components/bots/mascot/ComposerBotMascot'
import { useMascotState } from '../../src/components/bots/mascot/use-mascot-state'
import {
  MASCOT_PEEK_LINGER_MS,
  MASCOT_STRETCH_FIRST_MS,
  useMascotActions,
} from '../../src/components/bots/mascot/use-mascot-actions'

type MascotStateHarnessProps = {
  signals: MascotSignals
  holdMs?: number
  onResult: (state: MascotStateId) => void
}

function MascotStateHarness({ signals, holdMs, onResult }: MascotStateHarnessProps) {
  const state = useMascotState(signals, holdMs)
  onResult(state)
  return createElement('div', { 'data-state': state })
}

type MascotActionsHarnessProps = {
  enabled: boolean
  businessState: MascotStateId
  strolling: boolean
  activeBotId: string | null | undefined
  praiseCounter: number
  onResult: (action: MascotStateId | null) => void
}

function MascotActionsHarness({
  enabled,
  businessState,
  strolling,
  activeBotId,
  praiseCounter,
  onResult,
}: MascotActionsHarnessProps) {
  const action = useMascotActions(enabled, businessState, strolling, activeBotId, praiseCounter)
  onResult(action)
  return createElement('div', { 'data-action': action ?? '' })
}

describe('useMascotState & useMascotActions state reset and bot isolation', () => {
  let host: HTMLDivElement | null = null
  let root: Root | null = null

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.useFakeTimers()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    host?.remove()
    host = null
    vi.useRealTimers()
  })

  it('resets holding state when switching to an idle bot during the happy hold window', () => {
    let latest: MascotStateId = 'idle'
    const render = (signals: MascotSignals) => {
      act(() => {
        root!.render(createElement(MascotStateHarness, {
          signals,
          holdMs: 1800,
          onResult: (state) => {
            latest = state
          },
        }))
      })
    }

    render({ justCompleted: true })
    act(() => {
      vi.advanceTimersByTime(10)
    })
    expect(latest).toBe('happy')

    act(() => {
      vi.advanceTimersByTime(500)
    })
    render({ justCompleted: false })
    expect(latest).toBe('idle')

    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(latest).toBe('idle')
  })

  it('resets wave when exiting bot mode before the wave animation finishes', () => {
    let latest: MascotStateId | null = null
    const render = (props: Omit<MascotActionsHarnessProps, 'onResult'>) => {
      act(() => {
        root!.render(createElement(MascotActionsHarness, {
          ...props,
          onResult: (action) => {
            latest = action
          },
        }))
      })
    }

    render({
      enabled: true,
      businessState: 'idle',
      strolling: false,
      activeBotId: 'bot-a',
      praiseCounter: 0,
    })
    expect(latest).toBeNull()

    render({
      enabled: true,
      businessState: 'idle',
      strolling: false,
      activeBotId: 'bot-b',
      praiseCounter: 0,
    })
    expect(latest).toBe('wave')

    act(() => {
      vi.advanceTimersByTime(500)
    })
    render({
      enabled: false,
      businessState: 'idle',
      strolling: false,
      activeBotId: 'bot-b',
      praiseCounter: 0,
    })
    expect(latest).toBeNull()

    act(() => {
      vi.advanceTimersByTime(5000)
    })
    render({
      enabled: true,
      businessState: 'idle',
      strolling: false,
      activeBotId: 'bot-b',
      praiseCounter: 0,
    })
    expect(latest).toBeNull()
  })

  it('resets ambient stretch when leaving idle mid-animation', () => {
    let latest: MascotStateId | null = null
    const render = (props: Omit<MascotActionsHarnessProps, 'onResult'>) => {
      act(() => {
        root!.render(createElement(MascotActionsHarness, {
          ...props,
          onResult: (action) => {
            latest = action
          },
        }))
      })
    }

    render({
      enabled: true,
      businessState: 'idle',
      strolling: false,
      activeBotId: 'bot-a',
      praiseCounter: 0,
    })

    act(() => {
      vi.advanceTimersByTime(MASCOT_STRETCH_FIRST_MS)
    })
    expect(latest).toBe('stretch')

    act(() => {
      vi.advanceTimersByTime(500)
    })
    render({
      enabled: true,
      businessState: 'thinking',
      strolling: false,
      activeBotId: 'bot-a',
      praiseCounter: 0,
    })
    expect(latest).toBeNull()

    render({
      enabled: true,
      businessState: 'idle',
      strolling: false,
      activeBotId: 'bot-a',
      praiseCounter: 0,
    })
    expect(latest).toBeNull()
  })

  it('resets peeking when exiting bot mode before peek linger expires', () => {
    const composer = document.createElement('div')
    composer.className = 'quickforge-composer'
    const textarea = document.createElement('textarea')
    composer.appendChild(textarea)
    document.body.appendChild(composer)

    let latest: MascotStateId | null = null
    const render = (props: Omit<MascotActionsHarnessProps, 'onResult'>) => {
      act(() => {
        root!.render(createElement(MascotActionsHarness, {
          ...props,
          onResult: (action) => {
            latest = action
          },
        }))
      })
    }

    try {
      render({
        enabled: true,
        businessState: 'idle',
        strolling: false,
        activeBotId: 'bot-a',
        praiseCounter: 0,
      })

      textarea.value = 'hello'
      act(() => {
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(latest).toBe('peek')

      act(() => {
        vi.advanceTimersByTime(500)
      })
      render({
        enabled: false,
        businessState: 'idle',
        strolling: false,
        activeBotId: 'bot-a',
        praiseCounter: 0,
      })
      expect(latest).toBeNull()

      act(() => {
        vi.advanceTimersByTime(5000)
      })
      render({
        enabled: true,
        businessState: 'idle',
        strolling: false,
        activeBotId: 'bot-a',
        praiseCounter: 0,
      })
      expect(latest).toBeNull()
    } finally {
      composer.remove()
    }
  })

  it('isolates pendingPraise per botId so praising bot A never triggers pleased on bot B', () => {
    let latest: MascotStateId | null = null
    const render = (props: Omit<MascotActionsHarnessProps, 'onResult'>) => {
      act(() => {
        root!.render(createElement(MascotActionsHarness, {
          ...props,
          onResult: (action) => {
            latest = action
          },
        }))
      })
    }

    render({
      enabled: true,
      businessState: 'thinking',
      strolling: false,
      activeBotId: 'bot-a',
      praiseCounter: 0,
    })

    render({
      enabled: true,
      businessState: 'thinking',
      strolling: false,
      activeBotId: 'bot-a',
      praiseCounter: 1,
    })
    act(() => {
      vi.advanceTimersByTime(10)
    })

    render({
      enabled: true,
      businessState: 'happy',
      strolling: false,
      activeBotId: 'bot-b',
      praiseCounter: 1,
    })
    expect(latest).toBeNull()

    render({
      enabled: true,
      businessState: 'happy',
      strolling: false,
      activeBotId: 'bot-a',
      praiseCounter: 1,
    })
    expect(latest).toBe('pleased')

    act(() => {
      vi.advanceTimersByTime(500)
    })
    render({
      enabled: true,
      businessState: 'idle',
      strolling: false,
      activeBotId: 'bot-a',
      praiseCounter: 1,
    })
    render({
      enabled: true,
      businessState: 'happy',
      strolling: false,
      activeBotId: 'bot-a',
      praiseCounter: 1,
    })
    expect(latest).toBeNull()
  })

  it('isolates ComposerBotMascot peek transitions inside the mascot leaf without re-rendering its parent', () => {
    const composer = document.createElement('div')
    composer.className = 'quickforge-composer'
    const textarea = document.createElement('textarea')
    composer.appendChild(textarea)
    document.body.appendChild(composer)

    let parentRenders = 0
    const onActionClick = vi.fn()
    function Host() {
      parentRenders += 1
      return createElement(ComposerBotMascot, {
        botMode: true,
        composerMascotVisible: true,
        activeBot: null,
        mascotState: 'idle',
        mascotPraiseCounter: 0,
        mascotError: null,
        mascotWaitingForUser: false,
        onActionClick,
      })
    }

    try {
      act(() => {
        root!.render(createElement(Host))
      })
      const svg = () => host!.querySelector('svg.qf-mascot')
      expect(parentRenders).toBe(1)
      expect(svg()?.getAttribute('data-state')).toBe('idle')

      textarea.value = 'typing'
      act(() => {
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(parentRenders).toBe(1)
      expect(svg()?.getAttribute('data-state')).toBe('peek')

      act(() => {
        vi.advanceTimersByTime(MASCOT_PEEK_LINGER_MS)
      })
      expect(parentRenders).toBe(1)
      expect(svg()?.getAttribute('data-state')).toBe('idle')
    } finally {
      composer.remove()
    }
  })
})
