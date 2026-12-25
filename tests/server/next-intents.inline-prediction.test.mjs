import { describe, expect, it } from 'vitest'
import {
  normalizeIntentLine,
  stripNextIntentsFromText,
} from '../../server/next-intents/parser.mjs'
import { buildSidecarTurnSummary } from '../../server/next-intents/sidecar.mjs'
import { finalizeNextIntentsBeforePersistSync } from '../../server/next-intents/service.mjs'

function createFakeSession(messages) {
  return {
    sessionId: 'sess-inline-opt',
    source: null,
    agentProfile: null,
    activeHeartbeat: null,
    goalRun: null,
    goal: null,
    projectContext: { project: { id: 'p1', kind: 'project' } },
    planMode: false,
    sseConnected: true,
    persistedMessageStorage: null,
    nextIntentsGeneration: 0,
    nextIntentsTimer: null,
    nextIntentsAbortController: null,
    model: { provider: 'openai', id: 'gpt-4o-mini' },
    getApiKey: async () => 'test-key',
    agent: {
      state: {
        isStreaming: false,
        messages,
      },
    },
  }
}

describe('next-intents inline prediction parser & sidecar polish', () => {
  it('strips only balanced outer wrappers in normalizeIntentLine and preserves inner backticks or brackets', () => {
    expect(normalizeIntentLine('"直接改吧"')).toBe('直接改吧')
    expect(normalizeIntentLine('「跑下测试」')).toBe('跑下测试')
    expect(normalizeIntentLine('`npm run test`')).toBe('npm run test')
    expect(normalizeIntentLine('跑下 `npm test`')).toBe('跑下 `npm test`')
    expect(normalizeIntentLine('把 `a` 改成 `b`')).toBe('把 `a` 改成 `b`')
    expect(normalizeIntentLine('看下数组 [0]')).toBe('看下数组 [0]')
  })

  it('strips trailing unclosed <next> blocks even when finalized without leaking truncated items', () => {
    const truncated = '已经改完。\n<next>\n跑下测'
    const parsed = stripNextIntentsFromText(truncated, { streaming: false })
    expect(parsed.changed).toBe(true)
    expect(parsed.text).toBe('已经改完。')
    expect(parsed.items).toEqual([])

    const fenced = '```xml\n<next>\n保留示例\n```'
    expect(stripNextIntentsFromText(fenced, { streaming: false }).text).toBe(fenced)
  })

  it('preserves inline-code and mid-body <next> mentions while stripping only trailing line-start blocks', () => {
    const inlineOnly = '先剥离 `<next>` 标记。\n接着处理剩余段落和说明。'
    expect(stripNextIntentsFromText(inlineOnly, { streaming: false })).toEqual({
      text: inlineOnly,
      items: [],
      changed: false,
    })
    expect(stripNextIntentsFromText(inlineOnly, { streaming: true }).text).toBe(inlineOnly)

    const inlineWithTrailer = `${inlineOnly}\n<next>\n继续优化\n</next>`
    const parsedTrailer = stripNextIntentsFromText(inlineWithTrailer, { streaming: false })
    expect(parsedTrailer.changed).toBe(true)
    expect(parsedTrailer.text).toBe(inlineOnly)
    expect(parsedTrailer.items.map((item) => item.label)).toEqual(['继续优化'])

    const bareMidLine = '自动模式回复末尾自带 <next> 标记\n独立模型异步调用'
    expect(stripNextIntentsFromText(bareMidLine, { streaming: false }).text).toBe(bareMidLine)
    expect(stripNextIntentsFromText(`${bareMidLine}\n<next>\n帮我改一下\n</next>`, { streaming: false }).text).toBe(bareMidLine)

    const midBodyExample = '格式如下：\n<next>\n示例一\n</next>\n请按上面格式使用。'
    expect(stripNextIntentsFromText(midBodyExample, { streaming: false }).text).toBe(midBodyExample)

    const lineStartProse = '<next> 标签说明\n第二段正文'
    expect(stripNextIntentsFromText(lineStartProse, { streaming: false }).text).toBe(lineStartProse)
    expect(stripNextIntentsFromText(lineStartProse, { streaming: true }).text).toBe(lineStartProse)

    expect(stripNextIntentsFromText('条件满足 a <', { streaming: true }).text).toBe('条件满足 a <')
    expect(stripNextIntentsFromText('剥离 `<ne', { streaming: true }).text).toBe('剥离 `<ne')
    expect(stripNextIntentsFromText('已完成。\n  <ne', { streaming: true }).text).toBe('已完成。')
  })

  it('includes attachment count hints in sidecar turn summary for user-with-attachments turns', () => {
    const attachmentOnlyTurn = [
      {
        role: 'user-with-attachments',
        content: '',
        attachments: [{ type: 'image', fileName: 'err.png' }, { type: 'file', fileName: 'a.log' }],
      },
      { role: 'assistant', id: 'a-att', content: [{ type: 'text', text: '我看到报错截图了。' }] },
    ]
    const attSummary = buildSidecarTurnSummary(attachmentOnlyTurn, attachmentOnlyTurn)
    expect(attSummary).toContain('User:\n[attached 2 files]')
    expect(attSummary).toContain('Assistant:\n我看到报错截图了。')

    const textAndAttachmentTurn = [
      {
        role: 'user-with-attachments',
        content: '帮我看下这个报错',
        attachments: [{ type: 'image', fileName: 'err.png' }],
      },
      { role: 'assistant', id: 'a-att-2', content: [{ type: 'text', text: '定位到原因了。' }] },
    ]
    const mixedSummary = buildSidecarTurnSummary(textAndAttachmentTurn, textAndAttachmentTurn)
    expect(mixedSummary).toContain('User:\n帮我看下这个报错\n[attached 1 file]')
  })

  it('keeps sidecar initial prediction null on idle end so rule text does not flash before model returns', () => {
    const session = createFakeSession([
      { role: 'user', content: '改下校验' },
      {
        role: 'assistant',
        id: 'a-sidecar',
        content: [
          { type: 'toolCall', id: 'c1', name: 'edit_file', arguments: { path: 'src/auth.ts' } },
          { type: 'text', text: '改好了。' },
        ],
      },
    ])
    const fin = finalizeNextIntentsBeforePersistSync(session, {
      endStatus: 'idle',
      settingsOverride: { enabled: true, mode: 'sidecar', inlineEnabled: true, pillsEnabled: true, modelRef: null },
    })
    expect(fin.shouldScheduleSidecar).toBe(true)
    expect(fin.items.length).toBeGreaterThan(0)
    expect(fin.prediction).toBeNull()
    expect(session.agent.state.messages[1].details.quickforgeNextIntents.prediction).toBeNull()

    const disabledSession = createFakeSession([
      { role: 'user', content: '改下校验' },
      {
        role: 'assistant',
        id: 'a-disabled',
        content: [
          { type: 'toolCall', id: 'c1', name: 'edit_file', arguments: { path: 'src/auth.ts' } },
          { type: 'text', text: '改好了。' },
        ],
      },
    ])
    const skippedFin = finalizeNextIntentsBeforePersistSync(disabledSession, {
      endStatus: 'idle',
      settingsOverride: { enabled: true, mode: 'sidecar', inlineEnabled: false, pillsEnabled: false, modelRef: null },
    })
    expect(skippedFin.items).toEqual([])
    expect(skippedFin.prediction).toBeNull()
    expect(skippedFin.shouldScheduleSidecar).toBe(false)
  })
})
