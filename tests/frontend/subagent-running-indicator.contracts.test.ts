import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { appCss } from '../helpers/app-css'

const hostSource = readFileSync(new URL('../../src/components/chat/ChatPanelHost.tsx', import.meta.url), 'utf8')
const decorationSource = readFileSync(new URL('../../src/components/chat/panel-decoration/editor-decorations.ts', import.meta.url), 'utf8')
const indicatorSource = readFileSync(new URL('../../src/components/chat/panel-decoration/subagent-running-indicator.ts', import.meta.url), 'utf8')
const cssSource = appCss
const i18nSource = readFileSync(new URL('../../src/lib/i18n.ts', import.meta.url), 'utf8')

function ruleFor(selector: string) {
  for (const match of cssSource.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1]
      .split(',')
      .map((item) => item.trim())
    if (selectors.includes(selector)) return { selectors, body: match[2] }
  }
  throw new Error(`missing CSS rule: ${selector}`)
}

describe('subagent running indicator source contracts', () => {
  it('wires main-chat state sync, menu mutual exclusion, event sync, and cleanup', () => {
    expect(hostSource).toContain('subagentRunningIndicatorEnabled: !sideChatMode && !props.readOnly')
    expect(hostSource).toContain('getPendingToolCalls: () => agent.state.pendingToolCalls')
    expect(hostSource).toContain('getBackgroundCommands: () => (agent as ServerAgent).state.backgroundCommands ?? []')
    expect(hostSource).toContain("eventType === 'background_commands'")
    expect(hostSource).toMatch(/tool_execution_start[\s\S]*scheduleDecorateRef\.current\?\.\(\)/)
    expect(hostSource).toContain('removeSubagentRunningIndicator(panel)')
    expect(decorationSource).toContain('removeSubagentRunningIndicatorMenu(panel)')
    expect(indicatorSource).toContain("document.addEventListener('pointerdown', dismiss, true)")
    expect(indicatorSource).toContain("document.addEventListener('keydown', dismiss, true)")
    expect(indicatorSource).toContain("window.addEventListener('resize', dismiss, true)")
    expect(indicatorSource).toContain("window.addEventListener('scroll', dismiss, true)")
  })

  it('keeps the trigger borderless while preserving hover, expanded, Plan, and menu borders', () => {
    expect(indicatorSource).not.toContain('border-transparent')

    const trigger = ruleFor('.quickforge-composer .quickforge-subagent-running-trigger').body
    expect(trigger).toMatch(/border:\s*none\s*!important/)
    expect(trigger).toMatch(/background:\s*transparent\s*!important/)

    const triggerExpanded = ruleFor('.quickforge-composer .quickforge-subagent-running-trigger[aria-expanded="true"]').body
    expect(triggerExpanded).toMatch(/border:\s*none\s*!important/)
    expect(triggerExpanded).toMatch(/background:\s*color-mix\([^;]+\)\s*!important/)

    const plan = ruleFor('.quickforge-composer .quickforge-plan-inline').body
    expect(plan).toMatch(/border:\s*1px\s+solid\s+color-mix\([^;]+\)\s*!important/)

    const menu = ruleFor('.quickforge-subagent-running-menu').body
    expect(menu).toMatch(/border:\s*1px\s+solid\s+color-mix\([^;]+\)/)
  })

  it('contains bilingual copy and badge visual rules', () => {
    for (const key of [
      'subagentRunningIndicatorTriggerAria',
      'subagentRunningIndicatorMenuTitle',
      'subagentRunningIndicatorMenuAria',
      'subagentRunningIndicatorItemAria',
      'subagentRunningIndicatorElapsed',
    ]) {
      expect(i18nSource.match(new RegExp(`${key}:`, 'g'))).toHaveLength(2)
    }
    expect(i18nSource).not.toContain('subagentRunningIndicatorTriggerLabel')
    expect(cssSource).toContain('.quickforge-subagent-running-trigger')
    expect(cssSource).toContain('.quickforge-subagent-running-menu')
    expect(cssSource).toContain('.quickforge-subagent-running-icon')
    expect(cssSource).toContain('.quickforge-subagent-running-badge')
    expect(cssSource).toContain('html.dark .quickforge-subagent-running-badge')
    expect(cssSource).toContain('max-height: min(420px, calc(100vh - 24px))')
    expect(cssSource).not.toContain('.quickforge-background-command-menu')
    for (const selector of [
      '.quickforge-background-command-trigger',
      '.quickforge-background-command-badge',
      'html.dark .quickforge-background-command-badge',
      '.quickforge-background-command-stop',
    ]) {
      expect(cssSource).toContain(selector)
    }
    expect(cssSource).not.toContain('.quickforge-background-command-item')
    expect(cssSource).not.toContain('.quickforge-background-command-log')
    expect(cssSource).not.toContain('.quickforge-subagent-running-spinner')
    expect(cssSource).not.toContain('.quickforge-subagent-running-trigger-label')
  })
})
