import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

const toolDisplay = vi.hoisted(() => ({ mode: 'default' as 'default' | 'detailed' }))
vi.mock('@/lib/tool-display-settings', () => ({
  getCachedToolDisplaySettings: () => ({ toolDisplayMode: toolDisplay.mode }),
}))

import { buildGoalToolHistoryViewModel as build } from '../../src/lib/goal-tool-history'
import { applyAppLanguageFromSnapshot, t } from '../../src/lib/i18n'
import { rememberToolDetailsOpen, toolDetailsOpenMemory } from '../../src/lib/tool-renderers/shared'
import { GoalToolRenderer } from '../../src/lib/tool-renderers/goal-tool-renderer'

const localToolsSource = readFileSync(new URL('../../src/lib/local-tools.ts', import.meta.url), 'utf8')
const source = readFileSync(new URL('../../src/lib/tool-renderers/goal-tool-renderer.tsx', import.meta.url), 'utf8')
const i18n = readFileSync(new URL('../../src/lib/i18n.ts', import.meta.url), 'utf8')

applyAppLanguageFromSnapshot('en')

const goal = {
  id: 'goal_1',
  revision: 2,
  objective: 'Verify the goal tool cards',
  phase: 'active',
  roundsStarted: 0,
  maxGoalRounds: 1,
}
const payload = (value: unknown = { goal, activation: 'armed' }) => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
})

// `open` 为 true 时走展开态：正文只在展开时生成，断言正文的用例必须传 open
// （预存一条「打开」的开合记忆并作为 toolCallId 传入，首帧同步命中）。
const OPEN_CALL_ID = 'call-open-for-test'
function render(toolName: string, params: unknown, output: unknown, streaming = false, detailed = false, open = false) {
  toolDisplay.mode = detailed ? 'detailed' : 'default'
  if (open) rememberToolDetailsOpen(OPEN_CALL_ID, true)
  try {
    const rendered = new GoalToolRenderer(toolName).render(
      params as Record<string, unknown> | undefined,
      output as Parameters<GoalToolRenderer['render']>[1],
      streaming,
      { toolCallId: open ? OPEN_CALL_ID : undefined },
    )
    const markup = renderToStaticMarkup(rendered.content as ReactElement)
    return { rendered, markup, codeBlocks: markup.match(/class="qf-code-block\b/g) ?? [] }
  } finally {
    toolDetailsOpenMemory.delete(OPEN_CALL_ID)
  }
}

describe('goal tool history view model', () => {
  it('reads a compact goal from a successful tool result', () => {
    expect(build('create_goal', { objective: 'input objective' }, payload())).toMatchObject({
      status: 'done',
      summaryKey: 'goalToolCreate',
      objective: goal.objective,
      phase: 'active',
      phaseKey: 'goalToolPhaseActive',
      activation: 'armed',
      roundsStarted: 0,
      maxGoalRounds: 1,
      outputText: '',
    })
  })

  it('shows an empty read without inventing a goal', () => {
    const view = build('get_goal', {}, payload({ goal: null }))
    expect(view).toMatchObject({ status: 'done', summaryKey: 'goalToolNone', objective: '', phase: null, outputText: '' })
  })

  it('keeps the requested update action and falls back to its objective before success', () => {
    const view = build('update_goal', { action: 'complete', objective: 'Finish the cards' }, undefined, true)
    expect(view).toMatchObject({
      status: 'running',
      summaryKey: 'goalToolUpdateRunning',
      action: 'complete',
      actionKey: 'goalToolActionComplete',
      objective: 'Finish the cards',
      phase: null,
    })
  })

  it.each([
    [undefined, false, 'called', 'goalToolRead'],
    [payload(), true, 'running', 'goalToolReadRunning'],
    [{ ...payload(), isError: true }, false, 'error', 'goalToolReadFailed'],
    [{ details: { aborted: true }, content: payload().content }, false, 'error', 'goalToolReadFailed'],
  ])('does not claim a recorded goal for pending or failed calls (%s)', (output, streaming, status, summaryKey) => {
    const view = build('get_goal', { objective: 'requested' }, output, streaming)
    expect(view.status).toBe(status)
    expect(view.summaryKey).toBe(summaryKey)
    expect(view.phase).toBeNull()
    expect(view.roundsStarted).toBeNull()
  })

  it('preserves non-json prose and ignores malformed goal payloads', () => {
    expect(build('get_goal', {}, { content: [{ type: 'text', text: 'Legacy prose' }] }).outputText).toBe('Legacy prose')
    expect(build('create_goal', { objective: 'bad' }, payload({ goal: { phase: 'running' } }))).toMatchObject({
      summaryKey: 'goalToolCreate',
      objective: '',
      phase: null,
    })
  })
})

describe('goal tool registered renderer', () => {
  it('registers borderless collapsed cards for all three tools', () => {
    for (const name of ['get_goal', 'create_goal', 'update_goal']) {
      expect(localToolsSource).toContain(`registerToolRenderer(name, new GoalToolRenderer(name))`)
      expect(localToolsSource).toContain(`'${name}'`)
    }
    const input = payload({
      goal: { ...goal, phase: 'blocked', blockedReason: { code: 'model_reported', message: 'Need a decision' } },
      activation: 'disarmed',
    })
    // 收起态：摘要行带着动作 / 阶段 / 目标原文，正文（阻塞原因、轮次）不生成。
    const collapsed = render('update_goal', { action: 'blocked', blocked_reason: 'Need a decision' }, input)
    expect(collapsed.rendered.isCustom).toBe(true)
    expect(collapsed.markup).toContain('quickforge-local-tool-shell')
    expect(collapsed.markup).toContain('<details class="group/tool quickforge-local-tool quickforge-goal-tool"')
    expect(collapsed.markup).not.toContain('open=')
    expect(collapsed.markup).toContain(t('goalToolUpdate'))
    expect(collapsed.markup).toContain(`${t('goalToolActionBlocked')} · ${t('goalToolPhaseBlocked')} · ${goal.objective}`)
    expect(collapsed.markup).not.toContain('quickforge-goal-report-blocker')

    // 展开态：记忆里的「打开」首帧同步命中。
    const view = render('update_goal', { action: 'blocked', blocked_reason: 'Need a decision' }, input, false, false, true)
    expect(view.markup).toContain('open=""')
    expect(view.markup).toContain('Need a decision')
    expect(view.markup).toContain('quickforge-goal-report-blocker')
    expect(view.markup).toContain('0/1')
    expect(view.markup).toContain(t('goalToolDisarmed'))
    expect(view.markup).not.toContain('data-tone=')
    expect(view.codeBlocks).toEqual([])
    expect(view.markup).not.toContain('<button')
    expect(source).not.toMatch(/updateGoal|dispatchEvent|unsafeHTML|innerHTML|onClick/)
  })

  it('shows raw json only in detailed mode and keeps both languages paired', () => {
    // 展开后：detailed 模式才生成原始 JSON；收起时连 detailed 也不生成。
    const opened = render('get_goal', {}, payload(), false, true, true)
    expect(opened.codeBlocks).toHaveLength(2)
    expect(render('get_goal', {}, payload(), false, true).codeBlocks).toEqual([])
    expect(render('get_goal', {}, payload()).codeBlocks).toEqual([])
    for (const key of ['goalToolRead', 'goalToolCreate', 'goalToolUpdate', 'goalToolNone', 'goalToolPhaseActive', 'goalToolDisarmed']) {
      expect(i18n).toContain(`${key}:`)
    }
  })
})
