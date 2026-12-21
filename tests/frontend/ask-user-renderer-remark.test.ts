import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const toolDisplay = vi.hoisted(() => ({ mode: 'default' as 'default' | 'detailed' }))
vi.mock('@/lib/tool-display-settings', () => ({
  getCachedToolDisplaySettings: () => ({ toolDisplayMode: toolDisplay.mode }),
}))
vi.mock('@/lib/i18n', () => ({
  t: (key: string) => key,
  applyAppLanguageFromSnapshot: () => {},
}))

import { AskUserToolRenderer, askUserReviewRowsFromDetails } from '../../src/lib/tool-renderers/ask-user-tool-renderer'
import { rememberToolDetailsOpen, toolDetailsOpenMemory } from '../../src/lib/tool-renderers/shared'
import type { ReactElement } from 'react'

const questions = [
  { question: '方向？', multiSelect: false, allowCustom: true, options: [{ label: 'A' }, { label: 'B' }] },
  { question: '哪些端？', multiSelect: true, allowCustom: true, options: [{ label: 'npm' }, { label: 'Desktop' }] },
]

const params = { questions }

const OPEN_CALL_ID = 'c1-open-for-receipt'
function render(details: Record<string, unknown> | undefined, detailed = false) {
  toolDisplay.mode = detailed ? 'detailed' : 'default'
  rememberToolDetailsOpen(OPEN_CALL_ID, true)
  try {
    const result = details === undefined
      ? { role: 'toolResult', content: [{ type: 'text', text: '' }], toolCallId: 'c1', toolName: 'ask_user', timestamp: 0 }
      : { role: 'toolResult', content: [{ type: 'text', text: '' }], toolCallId: 'c1', toolName: 'ask_user', timestamp: 0, details }
    const rendered = new AskUserToolRenderer().render(params as Record<string, unknown>, result as never, false, { toolCallId: OPEN_CALL_ID })
    return renderToStaticMarkup(rendered.content as ReactElement)
  } finally {
    toolDetailsOpenMemory.delete(OPEN_CALL_ID)
  }
}

describe('ask_user history receipt renders the review-step note', () => {
  it('shows the note as its own trailing dashed row', () => {
    const markup = render({
      askId: 'a1',
      questions,
      answers: [{ choices: ['A'] }, { choices: ['npm'] }],
      skipped: false,
      remark: '先只动前端，别碰 dist',
    })

    expect(markup).toContain('1. 方向？')
    expect(markup).toContain('2. 哪些端？')
    expect(markup).toContain('quickforge-ask-review-row--remark')
    expect(markup).toContain('askUserRemarkLabel')
    expect(markup).toContain('先只动前端，别碰 dist')
    expect(markup).not.toContain('A\u3000\u8865\u5145\uff1a\u5148\u53ea\u52a8\u524d\u7aef')
    expect(markup.indexOf('2. 哪些端？')).toBeLessThan(markup.indexOf('quickforge-ask-review-row--remark'))
  })

  it('omits the row when the user left the note empty', () => {
    const markup = render({
      askId: 'a1',
      questions,
      answers: [{ choices: ['A'] }, { choices: ['npm'] }],
      skipped: false,
    })
    expect(markup).not.toContain('quickforge-ask-review-row--remark')
    expect(markup).not.toContain('askUserRemarkLabel')
  })

  it('keeps the note visible for a skipped ask', () => {
    const markup = render({
      askId: 'a1',
      questions,
      answers: [],
      skipped: true,
      skipReason: 'timeout',
      remark: '这段现在会出现',
    })
    expect(markup).toContain('这段现在会出现')
    expect(markup).toContain('quickforge-ask-review-row--remark')
    expect(markup).toContain('askUserSkipReasonTimeout')
    expect(markup).toContain('quickforge-ask-review-row--skipped')
  })

  it('still renders the receipt when the server persisted answers: null', () => {
    const markup = render({
      askId: 'a1',
      questions,
      answers: null,
      skipped: true,
      skipReason: 'timeout',
      remark: '超时前我写了这句',
    })
    expect(markup).toContain('1. 方向？')
    expect(markup).toContain('askUserSkipReasonTimeout')
    expect(markup).toContain('超时前我写了这句')
    expect(markup).toContain('quickforge-ask-review-row')
    expect(markup).not.toContain('quickforge-ask-tool-questions')
  })

  it('renders a custom-only answer as the answer and labels only supplementary text', () => {
    const markup = render({
      askId: 'a1',
      questions,
      answers: [{ custom: '只要最小改动' }, { choices: ['npm'], custom: '别碰 dist' }],
      skipped: false,
    })
    expect(markup).not.toContain('askUserNoChoiceLabel')
    expect(markup.split('askUserExtraLabel')).toHaveLength(2)
    expect(markup).toContain('quickforge-ask-answer-extra')
    expect(markup).toContain('askUserExtraLabel')
    expect(markup).toContain('只要最小改动')
    expect(markup).toContain('别碰 dist')
    expect(markup).toContain('quickforge-ask-answer-chip')
    expect(markup).toContain('npm')
    expect(markup).not.toContain('npm\u3000\u8865\u5145\uff1a\u522b\u78b0 dist')
  })

  it('omits the note block when the answer is choices only', () => {
    const markup = render({
      askId: 'a1',
      questions,
      answers: [{ choices: ['A'] }],
      skipped: false,
    })
    expect(markup).toContain('quickforge-ask-answer-chip')
    expect(markup).not.toContain('quickforge-ask-answer-extra')
  })

  it('keeps detailed mode on the raw view (no receipt rows at all)', () => {
    const markup = render({
      askId: 'a1',
      questions,
      answers: [{ choices: ['A'] }],
      skipped: false,
      remark: '先只动前端',
    }, true)
    expect(markup).not.toContain('quickforge-ask-review-row')
  })

  it('trims the persisted note and ignores non-string values', () => {
    expect(askUserReviewRowsFromDetails({ questions, answers: [], remark: '  前后空白  ' })?.remark).toBe('前后空白')
    expect(askUserReviewRowsFromDetails({ questions, answers: [], remark: '   ' })?.remark).toBeUndefined()
    expect(askUserReviewRowsFromDetails({ questions, answers: [], remark: 42 })?.remark).toBeUndefined()
  })
})
