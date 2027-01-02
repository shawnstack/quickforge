import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'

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
