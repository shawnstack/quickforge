// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appCss } from '../helpers/app-css'
import { createContextUsageIndicator } from '../../src/components/chat/context-usage'
import {
  applyToolDisplaySettingsValue,
  getCachedToolDisplaySettings,
  saveToolDisplaySettings,
  subscribeToolDisplaySettings,
} from '../../src/lib/tool-display-settings'
import type { AppStorage } from '../../src/storage'

vi.mock('@/lib/i18n', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
}), { virtual: true })

const cssRules = appCss.replace(/\/\*[\s\S]*?\*\//g, '')

function ruleFor(selector: string) {
  for (const match of cssRules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1].split(',').map((item) => item.trim())
    if (selectors.includes(selector)) return { selectors, body: match[2] }
  }
  throw new Error(`missing CSS rule: ${selector}`)
}

const serverUsage = () => ({
  contextWindow: 100_000,
  inputTokens: 40_000,
  inputTokenSource: 'provider' as const,
})

/** 真实渲染路径：环挂在带模型按钮的控件行里，浮层由点击事件打开。 */
function createRingIndicator(options: {
  onCompact?: () => void
  getCompactionState?: () => { compacting: boolean; disabled: boolean }
} = {}) {
  const panel = document.createElement('div')
  const controls = document.createElement('div')
  const modelButton = document.createElement('button')
  modelButton.className = 'quickforge-model-trigger'
  controls.append(modelButton)
  panel.append(controls)
  document.body.append(panel)

  const indicator = createContextUsageIndicator({
    panel,
    getContextWindow: () => 100_000,
    getServerContextUsage: serverUsage,
    renderInline: false,
    renderModelRing: true,
    onCompact: options.onCompact,
    getCompactionState: options.getCompactionState,
  })
  indicator.update()
  const ring = panel.querySelector<HTMLElement>('.quickforge-context-usage')
  if (!ring) throw new Error('ring not rendered')
  return { indicator, ring, panel }
}

function openTip(ring: HTMLElement) {
  ring.click()
  const tip = document.getElementById('quickforge-context-usage-tip')
  if (!tip) throw new Error('tip not opened')
  return tip
}

beforeEach(() => {
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return { top: 500, bottom: 514, left: 100, right: 114, width: 14, height: 14, x: 100, y: 500, toJSON: () => ({}) } as DOMRect
  }
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true })
})

afterEach(() => {
  applyToolDisplaySettingsValue({ showContextUsage: false })
  document.body.replaceChildren()
  vi.useRealTimers()
})

describe('context usage tip compaction button', () => {
  it('does not render a compaction button when no compaction callback is wired', () => {
    const { ring } = createRingIndicator()
    const tip = openTip(ring)
    expect(tip.querySelector('.quickforge-context-usage-tip-compact')).toBeNull()
  })

  it('renders the compaction button below the meta line and fires the callback on click', () => {
    const onCompact = vi.fn()
    const { ring } = createRingIndicator({ onCompact })
    const tip = openTip(ring)

    const button = tip.querySelector<HTMLButtonElement>('.quickforge-context-usage-tip-compact')
    expect(button).not.toBeNull()
    expect(button?.textContent).toBe('contextUsageCompactAction')
    expect(button?.disabled).toBe(false)
    expect(tip.lastElementChild).toBe(button)
    expect(tip.querySelector('.quickforge-context-usage-tip-meta')?.compareDocumentPosition(button!)
      & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    button?.click()
    expect(onCompact).toHaveBeenCalledTimes(1)
  })

  it('disables the button while compacting and shows the compacting label', () => {
    const onCompact = vi.fn()
    let compacting = false
    const { indicator, ring } = createRingIndicator({
      onCompact,
      getCompactionState: () => ({ compacting, disabled: false }),
    })
    const tip = openTip(ring)
    const button = tip.querySelector<HTMLButtonElement>('.quickforge-context-usage-tip-compact')
    expect(button?.disabled).toBe(false)

    compacting = true
    indicator.update()

    const nextButton = document.getElementById('quickforge-context-usage-tip')?.querySelector<HTMLButtonElement>('.quickforge-context-usage-tip-compact')
    expect(nextButton).not.toBe(button)
    expect(nextButton?.disabled).toBe(true)
    expect(nextButton?.textContent).toBe('contextUsageCompacting')
    expect(nextButton?.dataset.compacting).toBe('true')
    nextButton?.click()
    expect(onCompact).not.toHaveBeenCalled()
  })

  it('disables the button when the host reports compaction unavailable (streaming / lease)', () => {
    const onCompact = vi.fn()
    const { ring } = createRingIndicator({
      onCompact,
      getCompactionState: () => ({ compacting: false, disabled: true }),
    })
    const tip = openTip(ring)
    const button = tip.querySelector<HTMLButtonElement>('.quickforge-context-usage-tip-compact')
    expect(button?.disabled).toBe(true)
    expect(button?.textContent).toBe('contextUsageCompactAction')
  })

  it('does not open on hover or focus and toggles cleanly on click', () => {
    vi.useFakeTimers()
    const { ring } = createRingIndicator({ onCompact: vi.fn() })

    ring.dispatchEvent(new MouseEvent('mouseenter'))
    ring.dispatchEvent(new FocusEvent('focus'))
    vi.advanceTimersByTime(500)
    expect(document.getElementById('quickforge-context-usage-tip')).toBeNull()
    expect(ring.getAttribute('aria-haspopup')).toBe('dialog')
    expect(ring.getAttribute('aria-expanded')).toBe('false')

    const tip = openTip(ring)
    expect(tip.getAttribute('role')).toBe('dialog')
    expect(tip.getAttribute('aria-label')).toBe('contextUsageTitle')
    expect(ring.getAttribute('aria-expanded')).toBe('true')
    expect(ring.getAttribute('aria-controls')).toBe(tip.id)

    ring.dispatchEvent(new MouseEvent('mouseleave'))
    tip.dispatchEvent(new MouseEvent('mouseleave'))
    ring.dispatchEvent(new FocusEvent('blur', { relatedTarget: document.body }))
    vi.advanceTimersByTime(500)
    expect(document.getElementById('quickforge-context-usage-tip')).toBe(tip)

    ring.click()
    expect(document.getElementById('quickforge-context-usage-tip')).toBeNull()
    expect(ring.getAttribute('aria-expanded')).toBe('false')
    expect(ring.getAttribute('aria-controls')).toBeNull()
  })

  it('toggles via Enter/Space and closes on Escape while restoring focus to the ring', () => {
    const { ring } = createRingIndicator({ onCompact: vi.fn() })

    ring.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    const tip = document.getElementById('quickforge-context-usage-tip')
    expect(tip).not.toBeNull()

    const button = tip?.querySelector<HTMLButtonElement>('.quickforge-context-usage-tip-compact')
    button?.focus()
    expect(document.activeElement).toBe(button)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(document.getElementById('quickforge-context-usage-tip')).toBeNull()
    expect(document.activeElement).toBe(ring)

    ring.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    expect(document.getElementById('quickforge-context-usage-tip')).not.toBeNull()

    ring.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    expect(document.getElementById('quickforge-context-usage-tip')).toBeNull()
  })

  it('closes the tip on outside pointerdown but not when clicking inside the tip', () => {
    const { ring } = createRingIndicator({ onCompact: vi.fn() })
    const tip = openTip(ring)

    tip.querySelector('.quickforge-context-usage-tip-compact')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    expect(document.getElementById('quickforge-context-usage-tip')).toBe(tip)

    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    expect(document.getElementById('quickforge-context-usage-tip')).toBeNull()
  })

  it('rebuilds the button on update and keeps focus that was inside the tip', () => {
    let compacting = false
    const { indicator, ring } = createRingIndicator({
      onCompact: vi.fn(),
      getCompactionState: () => ({ compacting, disabled: compacting }),
    })
    const tip = openTip(ring)
    const button = tip.querySelector<HTMLButtonElement>('.quickforge-context-usage-tip-compact')
    button?.focus()
    expect(document.activeElement).toBe(button)

    compacting = true
    indicator.update()

    const nextTip = document.getElementById('quickforge-context-usage-tip')
    expect(nextTip).not.toBe(tip)
    expect(nextTip?.querySelector('.quickforge-context-usage-tip-compact')?.disabled).toBe(true)
    expect(document.activeElement).toBe(ring)
  })

  it('keeps focus on the rebuilt button when it stays enabled', () => {
    let inputTokens = 40_000
    const panel = document.createElement('div')
    const controls = document.createElement('div')
    const modelButton = document.createElement('button')
    modelButton.className = 'quickforge-model-trigger'
    controls.append(modelButton)
    panel.append(controls)
    document.body.append(panel)
    const indicator = createContextUsageIndicator({
      panel,
      getContextWindow: () => 100_000,
      getServerContextUsage: () => ({ contextWindow: 100_000, inputTokens, inputTokenSource: 'provider' }),
      renderInline: false,
      renderModelRing: true,
      onCompact: vi.fn(),
    })
    indicator.update()
    const ring = panel.querySelector<HTMLElement>('.quickforge-context-usage')!
    const tip = openTip(ring)
    const button = tip.querySelector<HTMLButtonElement>('.quickforge-context-usage-tip-compact')
    button?.focus()

    inputTokens = 55_000
    indicator.update()

    const rebuiltTip = document.getElementById('quickforge-context-usage-tip')
    expect(rebuiltTip).not.toBe(tip)
    expect(rebuiltTip?.querySelector('.quickforge-context-usage-tip-compact')?.disabled).toBe(false)
    expect(document.activeElement).toBe(rebuiltTip?.querySelector('.quickforge-context-usage-tip-compact') ?? null)
  })

  describe('CSS contract', () => {
    it('uses a pointer cursor on the clickable ring trigger', () => {
      const ring = ruleFor('.quickforge-composer .quickforge-context-usage')
      expect(ring.body).toMatch(/cursor:\s*pointer/)
      expect(ring.body).not.toMatch(/cursor:\s*help/)
    })

    it('makes the tip interactive so the button inside can receive pointer events', () => {
      const tip = ruleFor('.quickforge-context-usage-tip')
      expect(tip.body).toMatch(/pointer-events:\s*auto/)
      expect(tip.body).not.toMatch(/pointer-events:\s*none/)
    })

    it('styles the compaction button with motion tokens, press scale, focus ring and a disabled state', () => {
      const button = ruleFor('.quickforge-context-usage-tip-compact')
      expect(button.body).toMatch(/cursor:\s*pointer/)
      expect(button.body).toMatch(/transition:[^;]*var\(--quickforge-dur-fast\)\s*var\(--quickforge-ease-out\)/)
      expect(ruleFor('.quickforge-context-usage-tip-compact:active:not(:disabled)').body).toMatch(/transform:\s*scale\(0\.97\)/)
      expect(ruleFor('.quickforge-context-usage-tip-compact:focus-visible').body).toMatch(/outline/)
      expect(ruleFor('.quickforge-context-usage-tip-compact:disabled').body).toMatch(/cursor:\s*default/)
    })
  })

  describe('ChatPanelHost wiring contract', () => {
    const hostSource = readFileSync(`${process.cwd()}/src/components/chat/ChatPanelHost.tsx`, 'utf8')

    it('gates the button on main-chat, writable, non-shared, non-acp sessions with the compaction capability', () => {
      expect(hostSource).toMatch(/const compactionAvailable = !sideChatMode && !readOnly\n\s*&& !\('shareId' in agent\)\n\s*&& \(agent as AgentWithCompaction\)\.sessionSource !== 'acp'\n\s*&& effectiveCapabilities\.compaction/)
      expect(hostSource).toContain('onCompact: compactionAvailable ? manualCompaction.trigger : undefined')
      expect(hostSource).toContain('getCompactionState: compactionAvailable ?')
    })

    it('sends through the composer bridge so the button is literally /compact typed for the user', () => {
      expect(hostSource).toMatch(/send: async \(text\) => \{\n\s*const send = await waitForComposerSend\(panel\)\n\s*if \(!send\) return false\n\s*send\(text\)\n\s*return true\n\s*\}/)
      expect(hostSource).toContain("send: async (text) =>")
    })

    it('disables the button while streaming, as a lease observer, or without write access', () => {
      expect(hostSource).toContain('disabled: agent.state.isStreaming || leaseObservedNow() || !agentCanWrite()')
      expect(hostSource).toMatch(/const leaseObservedNow = \(\) => \{\n\s*if \(typeof \(agent as \{ enableSessionLease\?: unknown \}\)\.enableSessionLease !== 'function'\) return false\n\s*const lease = \(agent\.state as \{ sessionLease\?: SessionLeaseSnapshot \}\)\.sessionLease\n\s*return lease !== undefined && lease\.isOwner === false\n\s*\}/)
    })

    it('reads the lease and the toast action live instead of widening the mount effect deps', () => {
      expect(hostSource).toContain('addToast: (toast) => useTaskToastsStore.getState().addToast(toast)')
      expect(hostSource).toMatch(/\[agent, agentRuntimeScopeId, sideChatMode, [^\]]*effectiveCapabilities\.compaction,/)
    })

    it('forwards agent events to the controller and cleans it up on unmount', () => {
      expect(hostSource).toContain('manualCompaction.handleEvent(event as ManualCompactionEvent)')
      expect(hostSource).toMatch(/return \(\) => \{\n\s*disposed = true[\s\S]*?\n\s*manualCompaction\.cleanup\(\)/)
    })

    it('reacts immediately to showContextUsage setting changes and unsubscribes on unmount', () => {
      expect(hostSource).toMatch(/import \{[^}]*subscribeToolDisplaySettings[^}]*\} from '@\/lib\/tool-display-settings'/)
      expect(hostSource).toMatch(/renderModelRing:\s*!sideChatMode\s*\?\s*\(\)\s*=>\s*getCachedToolDisplaySettings\(\)\.showContextUsage\s*:\s*false/)
      expect(hostSource).toContain('const unsubscribeToolDisplaySettings = subscribeToolDisplaySettings(() => {')
      expect(hostSource).toMatch(/const unsubscribeToolDisplaySettings = subscribeToolDisplaySettings\(\(\) => \{\n\s*if \(disposed\) return\n\s*if \(propsRef\.current\.capabilities\.contextUsage\) contextUsage\.update\(\)\n\s*else contextUsage\.cleanup\(\)\n\s*\}\)/)
      expect(hostSource).toMatch(/return \(\) => \{\n\s*disposed = true[\s\S]*?\n\s*unsubscribeToolDisplaySettings\(\)/)
    })
  })

  describe('live showContextUsage setting reactivity', () => {
    it('shows and removes the model ring immediately on setting updates and stops after unmount', async () => {
      applyToolDisplaySettingsValue({ showContextUsage: false })
      const panel = document.createElement('div')
      const controls = document.createElement('div')
      const modelButton = document.createElement('button')
      modelButton.className = 'quickforge-model-trigger'
      controls.append(modelButton)
      panel.append(controls)
      document.body.append(panel)

      const indicator = createContextUsageIndicator({
        panel,
        getContextWindow: () => 100_000,
        getServerContextUsage: serverUsage,
        renderInline: false,
        renderModelRing: () => getCachedToolDisplaySettings().showContextUsage,
      })

      let disposed = false
      const updateSpy = vi.fn(() => indicator.update())
      const unsubscribe = subscribeToolDisplaySettings(() => {
        if (disposed) return
        updateSpy()
      })

      indicator.update()
      expect(panel.querySelector('.quickforge-context-usage-slot')).toBeNull()
      expect(panel.querySelector('.quickforge-context-usage')).toBeNull()

      applyToolDisplaySettingsValue({ toolDisplayMode: 'detailed' })
      const ring = panel.querySelector<HTMLElement>('.quickforge-context-usage')
      expect(panel.querySelector('.quickforge-context-usage-slot')).not.toBeNull()
      expect(ring).not.toBeNull()
      openTip(ring!)
      expect(document.getElementById('quickforge-context-usage-tip')).not.toBeNull()

      const storage = {
        settings: {
          get: vi.fn(),
          set: vi.fn(async () => {}),
        },
      } as unknown as AppStorage
      await saveToolDisplaySettings(storage, { showContextUsage: false })
      expect(panel.querySelector('.quickforge-context-usage-slot')).toBeNull()
      expect(panel.querySelector('.quickforge-context-usage')).toBeNull()
      expect(document.getElementById('quickforge-context-usage-tip')).toBeNull()

      applyToolDisplaySettingsValue({ showContextUsage: true })
      const reappearedRing = panel.querySelector<HTMLElement>('.quickforge-context-usage')
      expect(reappearedRing).not.toBeNull()
      openTip(reappearedRing!)
      expect(document.getElementById('quickforge-context-usage-tip')).not.toBeNull()

      const callsBeforeUnmount = updateSpy.mock.calls.length
      disposed = true
      unsubscribe()
      indicator.cleanup()

      applyToolDisplaySettingsValue({ showContextUsage: false })
      applyToolDisplaySettingsValue({ showContextUsage: true })
      expect(updateSpy).toHaveBeenCalledTimes(callsBeforeUnmount)
    })
  })
})
