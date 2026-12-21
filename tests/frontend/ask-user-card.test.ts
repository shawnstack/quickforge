import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import { appCss } from '../helpers/app-css'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }), { virtual: true })

import { buildAskDisplaySignature, isAskAnswered, splitAskAnswer } from '../../src/components/chat/panel-decoration/ask-user-card'

describe('isAskAnswered', () => {
  it('requires choices or non-empty custom text', () => {
    expect(isAskAnswered(undefined)).toBe(false)
    expect(isAskAnswered({})).toBe(false)
    expect(isAskAnswered({ choices: [] })).toBe(false)
    expect(isAskAnswered({ custom: '   ' })).toBe(false)
    expect(isAskAnswered({ choices: ['a'] })).toBe(true)
    expect(isAskAnswered({ custom: '我的想法' })).toBe(true)
  })
})

describe('splitAskAnswer', () => {
  it('splits choices from the free-form note and drops empty values', () => {
    expect(splitAskAnswer(undefined)).toEqual({ choices: [], custom: '' })
    expect(splitAskAnswer({ choices: ['a', '', '  ', 'b'] })).toEqual({ choices: ['a', 'b'], custom: '' })
    expect(splitAskAnswer({ custom: '  我的想法  ' })).toEqual({ choices: [], custom: '我的想法' })
    expect(splitAskAnswer({ choices: ['a'], custom: 'x' })).toEqual({ choices: ['a'], custom: 'x' })
  })
})

describe('buildAskDisplaySignature', () => {
  it('keys on ask identity, question count, and disabled state', () => {
    const ask = { askId: 'a1', questions: [{ question: 'q1' }, { question: 'q2' }] } as never
    expect(buildAskDisplaySignature(ask, false)).not.toBe(buildAskDisplaySignature(ask, true))
    expect(buildAskDisplaySignature(ask, false)).not.toBe(buildAskDisplaySignature({ ...ask, askId: 'a2' } as never, false))
  })
})

describe('askUserReviewRowsFromDetails', () => {
  const askUserRendererSource = readFileSync('src/lib/tool-renderers/ask-user-tool-renderer.tsx', 'utf8')

  function extractTranspiledFunction(name: string): string {
    const output = ts.transpileModule(askUserRendererSource, {
      fileName: 'ask-user-tool-renderer.tsx',
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2023,
        jsx: ts.JsxEmit.React,
      },
    }).outputText
    const sourceFile = ts.createSourceFile('local-tools.js', output, ts.ScriptTarget.ES2023, true, ts.ScriptKind.JS)
    const fn = sourceFile.statements.find(
      (statement): statement is ts.FunctionDeclaration => ts.isFunctionDeclaration(statement) && statement.name?.text === name,
    )
    if (!fn) throw new Error(`Transpiled ${name} not found`)
    return output.slice(fn.getStart(sourceFile), fn.end).replace(/^export\s+/, '')
  }

  type AskUserReviewRowsLike = {
    questions: Array<{ question: string }>
    answers: Array<{ choices?: string[]; custom?: string } | undefined>
    skipped: boolean
    skipReason?: string
    remark?: string
  } | null

  const askUserReviewRowsFromDetails = new Function(
    `${extractTranspiledFunction('askUserReviewRowsFromDetails')}\nreturn askUserReviewRowsFromDetails`,
  )() as (details: unknown) => AskUserReviewRowsLike

  it('extracts normalized questions with answers aligned to question length', () => {
    const rows = askUserReviewRowsFromDetails({
      questions: [{ question: 'Q1' }, { question: 'Q2' }, { question: 'Q3' }],
      answers: [{ choices: ['A'], custom: 'note' }, {}],
    })
    expect(rows?.questions).toEqual([{ question: 'Q1' }, { question: 'Q2' }, { question: 'Q3' }])
    expect(rows?.answers).toEqual([
      { choices: ['A'], custom: 'note' },
      { choices: undefined, custom: undefined },
      undefined,
    ])
    expect(rows?.skipped).toBe(false)
    expect(rows?.skipReason).toBeUndefined()
  })

  it('keeps skip state and reason', () => {
    const rows = askUserReviewRowsFromDetails({
      questions: [{ question: 'Q1' }],
      answers: [],
      skipped: true,
      skipReason: 'timeout',
    })
    expect(rows?.skipped).toBe(true)
    expect(rows?.skipReason).toBe('timeout')
  })

  it('filters non-string choices and drops non-string custom text', () => {
    const rows = askUserReviewRowsFromDetails({
      questions: [{ question: 'Q1' }],
      answers: [{ choices: ['ok', 7, null], custom: 42 }],
    })
    expect(rows?.answers[0]).toEqual({ choices: ['ok'], custom: undefined })
  })

  it('returns null for malformed details shapes', () => {
    expect(askUserReviewRowsFromDetails(undefined)).toBeNull()
    expect(askUserReviewRowsFromDetails(null)).toBeNull()
    expect(askUserReviewRowsFromDetails('nope')).toBeNull()
    expect(askUserReviewRowsFromDetails([])).toBeNull()
    expect(askUserReviewRowsFromDetails({ answers: [{ choices: ['A'] }] })).toBeNull()
    expect(askUserReviewRowsFromDetails({ questions: [], answers: [] })).toBeNull()
    expect(askUserReviewRowsFromDetails({ questions: [{ question: 1 }], answers: [] })).toBeNull()
  })

  it('tolerates a missing or null answers list on the skip path', () => {
    for (const answers of [undefined, null]) {
      const rows = askUserReviewRowsFromDetails({
        questions: [{ question: 'Q1' }],
        answers,
        skipped: true,
        skipReason: 'timeout',
        remark: '超时前我写了这句',
      })
      expect(rows?.questions).toEqual([{ question: 'Q1' }])
      expect(rows?.answers).toEqual([undefined])
      expect(rows?.skipped).toBe(true)
      expect(rows?.remark).toBe('超时前我写了这句')
    }
  })
})

describe('ask-user card wiring', () => {
  const css = appCss
  const host = [
    readFileSync('src/components/chat/ChatPanelHost.tsx', 'utf8'),
    readFileSync('src/components/chat/panel-wiring/approval-cards.ts', 'utf8'),
  ].join('\n')
  const serverAgent = readFileSync('src/lib/server-agent/approval-actions.ts', 'utf8')
  const sseClient = readFileSync('src/lib/global-agent-sse-client.ts', 'utf8')
  const i18n = readFileSync('src/lib/i18n.ts', 'utf8')
  const card = readFileSync('src/components/chat/panel-decoration/ask-user-card.ts', 'utf8')
  const localTools = readFileSync('src/lib/local-tools.ts', 'utf8')
  const askUserRenderer = readFileSync('src/lib/tool-renderers/ask-user-tool-renderer.tsx', 'utf8')

  it('styles every card building block', () => {
    for (const selector of [
      '.quickforge-ask-card',
      '.quickforge-ask-dot',
      '.quickforge-ask-options',
      '.quickforge-ask-option--picked',
      '.quickforge-ask-check',
      '.quickforge-ask-custom-input',
      '.quickforge-ask-review-row',
      '.quickforge-ask-answer-choice',
      '.quickforge-ask-answer-extra',
      '.quickforge-ask-answer-extra-text',
      '.quickforge-ask-actions',
      '.quickforge-ask-body--enter',
    ]) {
      expect(css).toContain(selector)
    }
  })

  it('ChatPanelHost injects and removes the card plus SSE event handling', () => {
    expect(host).toContain('injectAskUserCard')
    expect(host).toContain('removeAskUserCard')
    expect(host).toContain("'ask_user_required'")
    expect(host).toContain("'ask_user_answered'")
    expect(host).toContain('onAnswerAsk')
    const effectBlock = host.slice(host.indexOf('propsRef.current = {', host.indexOf('Keep ref in sync')))
    expect(effectBlock.slice(0, 900)).toContain('onAnswerAsk')
  })

  it('local-tools registers an ask_user renderer that follows tool display settings', () => {
    expect(localTools).toContain("registerToolRenderer('ask_user'")
    expect(askUserRenderer).toContain('class AskUserToolRenderer')
    const rendererBlock = askUserRenderer.slice(askUserRenderer.indexOf('class AskUserToolRenderer'))
    expect(rendererBlock).toContain('const detailed = toolDisplayDetailed()')
  })

  it('history tool messages reuse the review receipt layout for resolved asks', () => {
    expect(askUserRenderer).toContain("import { splitAskAnswer } from '@/components/chat/panel-decoration/ask-user-card'")
    expect(askUserRenderer).toContain('const review = askUserReviewRowsFromDetails(result?.details)')
    expect(askUserRenderer).toContain('const reviewActive = review !== null && !detailed')
    expect(askUserRenderer).toContain("const output = reviewActive ? '' : resultText(result)")
    expect(askUserRenderer).toContain('questions.length && !detailed && review === null')
    const rendererBlock = askUserRenderer.slice(askUserRenderer.indexOf('class AskUserToolRenderer'))
    expect(rendererBlock).toContain('className="quickforge-ask-review"')
    expect(rendererBlock).toContain('quickforge-ask-review-row${review?.skipped ? \' quickforge-ask-review-row--skipped\' : \'\'}')
    expect(rendererBlock).toContain('className="quickforge-ask-review-content"')
    expect(rendererBlock).toContain('className="quickforge-ask-review-question"')
    expect(rendererBlock).toContain('className="quickforge-ask-review-answer"')
    expect(rendererBlock).toContain('className="quickforge-ask-answer-choice"')
    expect(rendererBlock).toContain('className="quickforge-ask-answer-chip"')
    expect(rendererBlock).toContain('className="quickforge-ask-answer-extra"')
    expect(rendererBlock).toContain('className="quickforge-ask-answer-extra-text"')
    expect(rendererBlock).toContain("t('askUserExtraLabel')")
    expect(rendererBlock).toContain('askUserSkipReasonText(review.skipReason)')
    expect(rendererBlock).not.toContain('quickforge-ask-review-edit')
  })

  it('maps ask_user skip reasons to dedicated i18n copy', () => {
    expect(askUserRenderer).toContain('const ASK_USER_SKIP_REASON_KEYS')
    expect(askUserRenderer).toContain("timeout: 'askUserSkipReasonTimeout'")
    expect(askUserRenderer).toContain("aborted: 'askUserSkipReasonAborted'")
    expect(askUserRenderer).toContain("'no-questions': 'askUserSkipReasonNoQuestions'")
    expect(askUserRenderer).toContain("'askUserSkipReasonUser'")
  })

  it('server-agent registers the events, state field, and answer API', () => {
    expect(sseClient).toContain("'ask_user_required', 'ask_user_answered'")
    expect(serverAgent).toContain('pendingAsk')
    expect(serverAgent).toContain('/answer-ask')
  })

  it('i18n carries every ask key in both locales', () => {
    for (const key of ['askUserTitle', 'askUserProgress', 'askUserSubmit', 'askUserSkip', 'askUserSkipConfirm', 'askUserNext', 'askUserBack', 'askUserCustomToggle', 'askUserCustomPlaceholder', 'askUserEdit', 'askUserFailed', 'askUserUnanswered', 'askUserComposerPlaceholder', 'askUserSkipReasonTimeout', 'askUserSkipReasonAborted', 'askUserSkipReasonNoQuestions', 'askUserSkipReasonUser', 'askUserExtraLabel', 'askUserSaveEdit', 'askUserSkipSingle', 'askUserOther', 'askUserClearChoice', 'askUserOptionRequired', 'askUserTextPlaceholder', 'askUserTooLong', 'askUserFilledHint']) {
      expect(i18n.match(new RegExp(`${key}:`, 'g'))?.length).toBeGreaterThanOrEqual(2)
    }
  })

  it('skip reason copy exists in both locales for the history review rows', () => {
    expect(i18n).toContain("askUserSkipReasonTimeout: 'Timed out waiting for answers'")
    expect(i18n).toContain("askUserSkipReasonTimeout: '等待回答超时'")
    expect(i18n).toContain("askUserSkipReasonAborted: 'Run stopped before answering'")
    expect(i18n).toContain("askUserSkipReasonAborted: '运行被停止，未作答'")
    expect(i18n).toContain("askUserSkipReasonNoQuestions: 'Invalid question list'")
    expect(i18n).toContain("askUserSkipReasonNoQuestions: '问题列表无效'")
    expect(i18n).toContain("askUserSkipReasonUser: 'User skipped the questions'")
    expect(i18n).toContain("askUserSkipReasonUser: '用户跳过了提问'")
  })

  it('skip copy states skipping all questions with a confirm step', () => {
    expect(i18n).toContain("askUserSkip: 'Skip all questions'")
    expect(i18n).toContain("askUserSkip: '跳过全部提问'")
    expect(i18n).toContain("askUserSkipConfirm: 'Click again to skip all questions'")
    expect(i18n).toContain("askUserSkipConfirm: '再次点击确认跳过'")
  })

  it('custom input copy reads as an optional note and review rows expose edit', () => {
    expect(i18n).toContain("askUserCustomToggle: 'Add a note (optional)'")
    expect(i18n).toContain("askUserCustomToggle: '补充说明（可选）'")
    expect(i18n).toContain("askUserCustomPlaceholder: 'Type a note or extra context…'")
    expect(i18n).toContain("askUserCustomPlaceholder: '输入补充说明或额外要求…'")
    expect(i18n).toContain("askUserEdit: 'Edit'")
    expect(i18n).toContain("askUserEdit: '修改'")
  })

  it('review step carries a card-level extra-note row', () => {
    expect(card).toContain('quickforge-ask-review-row--remark')
    expect(card).toContain('quickforge-ask-remark-field')
    expect(card).toContain('quickforge-ask-remark-input')
    expect(card).toContain('quickforge-ask-remark-optional')
    expect(card).toContain("t('askUserRemarkPlaceholder')")
    expect(card).toContain("t('askUserRemarkOptional')")
    expect(card).toContain('let remark = \'\'')
    expect(card).toContain('const trimmedRemark = remark.trim()')
    expect(card).toContain('deps.onSubmit(answers.map((answer) => ({ ...answer })), trimmedRemark || undefined)')
    for (const selector of ['.quickforge-ask-remark-field', '.quickforge-ask-remark-input', '.quickforge-ask-remark-optional', '.quickforge-ask-review-row--remark']) {
      expect(css).toContain(selector)
    }
    expect(css).toContain('.quickforge-ask-remark-optional { display: none; }')
  })

  it('the remark travels to the server and is persisted for history', () => {
    expect(host).toContain('propsRef.current.onAnswerAsk?.(capturedAskId, answers, false, remark)')
    expect(serverAgent).toContain('remark: payload.remark')
    expect(askUserRenderer).toContain("remark: typeof record.remark === 'string'")
    expect(askUserRenderer).toContain('const reviewRemark = review && reviewActive ? review.remark : undefined')
    expect(askUserRenderer).toContain("{t('askUserRemarkLabel')}")
    for (const key of ['askUserRemarkLabel', 'askUserRemarkPlaceholder', 'askUserRemarkOptional']) {
      expect(i18n.match(new RegExp(`${key}:`, 'g'))?.length).toBeGreaterThanOrEqual(2)
    }
  })
})
