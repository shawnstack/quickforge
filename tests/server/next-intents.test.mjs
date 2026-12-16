import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { agentEvents } from '../../server/agent-session-events.mjs'
import { composeSystemPrompt } from '../../server/system-prompt.mjs'
import { serverConvertToLlm } from '../../server/message-converters.mjs'
import {
  extractNextIntentsFromMessage,
  stripNextIntentsFromMessageForLlm,
  stripNextIntentsFromText,
} from '../../server/next-intents/parser.mjs'
import { buildRuleNextIntents } from '../../server/next-intents/rules.mjs'
import {
  buildSidecarTurnSummary,
  predictNextIntentsWithSidecar,
} from '../../server/next-intents/sidecar.mjs'
import {
  cancelPendingNextIntents,
  finalizeNextIntentsBeforePersistSync,
  mergeNextIntents,
  scheduleSidecarNextIntents,
} from '../../server/next-intents/service.mjs'
import {
  bumpNextIntentsSettingsRevision,
  getCachedNextIntentsSettings,
  getNextIntentsSettingsRevision,
  isNextIntentsPromptEnabled,
  normalizeNextIntentsSettings,
} from '../../server/next-intents/settings.mjs'

function createDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function createFakeSession(overrides = {}) {
  return {
    sessionId: 'sess-1',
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
        messages: [],
      },
    },
    ...overrides,
  }
}

describe('next-intents settings & prompt gating', () => {
  it('normalizes settings and bumps revision with synchronous cache refresh', () => {
    const beforeRev = getNextIntentsSettingsRevision()
    const normalized = normalizeNextIntentsSettings({ enabled: true, mode: 'sidecar', modelRef: { version: 1, source: 'custom', providerId: 'p1', modelId: 'm1' } })
    expect(normalized).toEqual({
      enabled: true,
      mode: 'sidecar',
      modelRef: { version: 1, source: 'custom', providerId: 'p1', modelId: 'm1' },
    })
    expect(isNextIntentsPromptEnabled(normalized)).toBe(false)
    expect(isNextIntentsPromptEnabled({ enabled: true, mode: 'auto' })).toBe(true)
    expect(isNextIntentsPromptEnabled({ enabled: false, mode: 'auto' })).toBe(false)

    const afterRev = bumpNextIntentsSettingsRevision({ enabled: false, mode: 'rules' })
    expect(afterRev).toBe(beforeRev + 1)
    expect(getCachedNextIntentsSettings()).toEqual({ enabled: false, mode: 'rules', modelRef: null })

    bumpNextIntentsSettingsRevision(null)
    expect(getCachedNextIntentsSettings()).toEqual({ enabled: true, mode: 'auto', modelRef: null })
  })

  it('injects <next_intents> only for interactive non-bot sessions when enabled', () => {
    const enabledPrompt = composeSystemPrompt({ nextIntentsPromptEnabled: true })
    expect(enabledPrompt).toContain('<next_intents>')
    expect(enabledPrompt).toContain('<next>')

    const disabledPrompt = composeSystemPrompt({ nextIntentsPromptEnabled: false })
    expect(disabledPrompt).not.toContain('<next_intents>')

    const botPrompt = composeSystemPrompt({ nextIntentsPromptEnabled: true, botIdentity: true })
    expect(botPrompt).not.toContain('<next_intents>')
  })
})

describe('next-intents parser & LLM context stripping', () => {
  it('extracts and strips <next> trailer while preserving <next> examples inside fenced code blocks', () => {
    const text = [
      '用法示例：',
      '```xml',
      '<next>',
      '这是代码块里的示例，不能删',
      '</next>',
      '```',
      '',
      '改动已经完成。',
      '<next>',
      '- 补齐单元测试',
      '2. 检查边界条件',
      '- 补齐单元测试',
      '</next>',
    ].join('\n')

    const parsed = stripNextIntentsFromText(text)
    expect(parsed.changed).toBe(true)
    expect(parsed.text).toContain('这是代码块里的示例，不能删')
    expect(parsed.text).not.toContain('补齐单元测试')
    expect(parsed.items.map((item) => item.label)).toEqual(['补齐单元测试', '检查边界条件'])
  })

  it('masks partial <next prefixes and unclosed <next> blocks during streaming', () => {
    expect(stripNextIntentsFromText('已完成。', { streaming: true }).text).toBe('已完成。')
    expect(stripNextIntentsFromText('已完成。\n<', { streaming: true }).text).toBe('已完成。')
    expect(stripNextIntentsFromText('已完成。\n<ne', { streaming: true }).text).toBe('已完成。')
    expect(stripNextIntentsFromText('已完成。\n<next', { streaming: true }).text).toBe('已完成。')
    expect(stripNextIntentsFromText('已完成。\n<next>\n补齐单测', { streaming: true }).text).toBe('已完成。')
    expect(stripNextIntentsFromText('已完成。\n<next>\n补齐单测\n</next>', { streaming: true }).text).toBe('已完成。')
  })

  it('strips both message.details and residual <next> trailers before sending history to LLM', () => {
    const messages = [
      { role: 'user', content: '帮我改一下函数' },
      {
        role: 'assistant',
        content: [{ type: 'text', text: '已经改好。\n<next>\n运行单测\n</next>' }],
        details: {
          quickforgeNextIntents: {
            version: 1,
            signature: '1:t1',
            items: [{ id: 'm1', label: '运行单测', prompt: '运行单测', kind: 'followup', source: 'model' }],
          },
        },
      },
    ]

    const llmMessages = serverConvertToLlm(messages)
    expect(llmMessages[1].details).toBeUndefined()
    expect(llmMessages[1].content[0].text).toBe('已经改好。')
    expect(stripNextIntentsFromMessageForLlm(messages[1]).content[0].text).toBe('已经改好。')
    expect(extractNextIntentsFromMessage(messages[1]).items[0].label).toBe('运行单测')
  })
})

describe('next-intents deterministic rules engine', () => {
  it('generates verify/diff suggestions after unverified file edits and respects Chinese/English language', () => {
    const zhTurn = [
      { role: 'user', content: '把登录校验修一下' },
      {
        role: 'assistant',
        content: [
          { type: 'toolCall', id: 'c1', name: 'edit_file', arguments: { path: 'src/auth.ts' } },
          { type: 'text', text: '已经修改完成。' },
        ],
      },
    ]
    const zhItems = buildRuleNextIntents({ turnMessages: zhTurn, endStatus: 'idle' })
    expect(zhItems.map((i) => i.id)).toEqual(['rule-verify-changes', 'rule-review-diff'])
    expect(zhItems[0].label).toContain('运行测试')

    const enTurn = [
      { role: 'user', content: 'Fix the login validator please' },
      {
        role: 'assistant',
        content: [
          { type: 'toolCall', id: 'c1', name: 'edit_file', arguments: { path: 'src/auth.ts' } },
          { type: 'text', text: 'Updated the validator.' },
        ],
      },
    ]
    const enItems = buildRuleNextIntents({ turnMessages: enTurn, endStatus: 'idle' })
    expect(enItems[0].label).toContain('Run tests')
  })

  it('suggests error diagnosis on failed commands, next todo item, and /compact on high context usage', () => {
    const turn = [
      { role: 'user', content: '继续实现功能' },
      {
        role: 'assistant',
        content: [
          {
            type: 'toolCall',
            id: 't1',
            name: 'todo_write',
            arguments: { todos: [{ content: '完成边界测试', status: 'pending' }] },
          },
          { type: 'toolCall', id: 'c2', name: 'run_command', arguments: { command: 'npm test' } },
        ],
      },
      { role: 'toolResult', toolCallId: 'c2', toolName: 'run_command', isError: true, content: 'FAIL' },
      { role: 'assistant', content: [{ type: 'text', text: '测试失败了。' }] },
    ]
    const items = buildRuleNextIntents({
      turnMessages: turn,
      endStatus: 'idle',
      contextUsage: { percent: 82 },
    })
    expect(items.map((i) => i.id)).toEqual(['rule-fix-error', 'rule-next-todo', 'rule-compact-context'])
    expect(items[2].prompt).toBe('/compact')
    expect(items[2].kind).toBe('command')
  })

  it('suggests starting implementation in plan mode when no files were edited', () => {
    const turn = [
      { role: 'user', content: '先给个设计方案' },
      { role: 'assistant', content: [{ type: 'text', text: '方案如下。' }] },
    ]
    const items = buildRuleNextIntents({ turnMessages: turn, endStatus: 'idle', planMode: true })
    expect(items.map((i) => i.id)).toEqual(['rule-start-implement'])
  })
})

describe('next-intents sidecar & concurrency safety', () => {
  it('truncates sidecar payload and enforces thinking-disabled, tool-free, low maxTokens call', async () => {
    const longUser = 'U'.repeat(900)
    const longAssistant = 'A'.repeat(1200)
    const summary = buildSidecarTurnSummary([
      { role: 'user', content: longUser },
      { role: 'assistant', content: [{ type: 'toolCall', id: '1', name: 'edit_file' }, { type: 'text', text: longAssistant }] },
    ])
    expect(summary.length).toBeLessThan(1300)
    expect(summary).toContain('Tools used: edit_file')

    let capturedContext = null
    let capturedOptions = null
    const session = createFakeSession()
    const items = await predictNextIntentsWithSidecar({
      session,
      settings: { enabled: true, mode: 'sidecar', modelRef: null },
      turnMessages: [
        { role: 'user', content: '帮我看下这段逻辑' },
        { role: 'assistant', content: [{ type: 'text', text: '这段逻辑有个空指针风险。' }] },
      ],
      streamFactory: (_model, context, options) => {
        capturedContext = context
        capturedOptions = options
        return {
          result: async () => ({
            content: [{ type: 'text', text: '1. 修复空指针风险\n- 补一条单测\n' }],
          }),
        }
      },
    })

    expect(capturedContext.tools).toEqual([])
    expect(capturedOptions.reasoning).toBeUndefined()
    expect(capturedOptions.maxTokens).toBe(140)
    expect(items.map((i) => i.label)).toEqual(['修复空指针风险', '补一条单测'])
  })

  it('gates out non-interactive sessions, ask_user turns, and interactive inline cards while still stripping raw trailers', () => {
    const botSession = createFakeSession({
      projectContext: { project: { id: 'bot-1', kind: 'bot' } },
      agent: {
        state: {
          isStreaming: false,
          messages: [
            { role: 'user', content: 'hi' },
            { role: 'assistant', id: 'm1', content: [{ type: 'text', text: 'done\n<next>\nnext step\n</next>' }] },
          ],
        },
      },
    })
    const botRes = finalizeNextIntentsBeforePersistSync(botSession, {
      endStatus: 'idle',
      settingsOverride: { enabled: true, mode: 'auto', modelRef: null },
    })
    expect(botRes.items).toEqual([])
    expect(botSession.agent.state.messages[1].content[0].text).toBe('done')

    const askSession = createFakeSession({
      agent: {
        state: {
          isStreaming: false,
          messages: [
            { role: 'user', content: 'hi' },
            {
              role: 'assistant',
              id: 'm2',
              content: [
                { type: 'toolCall', id: 'ask-1', name: 'ask_user', arguments: {} },
                { type: 'text', text: '请选择方案。\n<next>\n方案A\n</next>' },
              ],
            },
          ],
        },
      },
    })
    const askRes = finalizeNextIntentsBeforePersistSync(askSession, {
      endStatus: 'idle',
      settingsOverride: { enabled: true, mode: 'auto', modelRef: null },
    })
    expect(askRes.items).toEqual([])
    expect(askSession.agent.state.messages[1].content[1].text).toBe('请选择方案。')

    const cardSession = createFakeSession({
      agent: {
        state: {
          isStreaming: false,
          messages: [
            { role: 'user', content: 'hi' },
            {
              role: 'assistant',
              id: 'm3',
              content: [{ type: 'text', text: '<card title="选择"><choice name="a" /><button primary submit>确认</button></card>' }],
            },
          ],
        },
      },
    })
    const cardRes = finalizeNextIntentsBeforePersistSync(cardSession, {
      endStatus: 'idle',
      settingsOverride: { enabled: true, mode: 'auto', modelRef: null },
    })
    expect(cardRes.items).toEqual([])
  })

  it('drops stale late-arriving sidecar responses so older predictions never overwrite newer turns', async () => {
    const firstDeferred = createDeferred()
    const secondDeferred = createDeferred()
    const emitted = []
    const session = createFakeSession({
      agent: {
        state: {
          isStreaming: false,
          messages: [
            { role: 'user', content: '第一轮问题' },
            { role: 'assistant', id: 'turn-1', content: [{ type: 'text', text: '第一轮回答' }] },
          ],
        },
      },
    })

    const settings = { enabled: true, mode: 'sidecar', modelRef: null }
    const firstFin = finalizeNextIntentsBeforePersistSync(session, { endStatus: 'idle', settingsOverride: settings })
    expect(firstFin.shouldScheduleSidecar).toBe(true)

    let firstSignal = null
    scheduleSidecarNextIntents(session, {
      signature: firstFin.signature,
      turnMessages: firstFin.turnMessages,
      ruleItems: firstFin.items,
      settings,
      debounceMs: 0,
      isSessionActive: () => true,
      emitSessionEvent: (_s, event) => emitted.push(event),
      predictor: async ({ signal }) => {
        firstSignal = signal
        return await firstDeferred.promise
      },
    })

    session.agent.state.messages.push(
      { role: 'user', content: '第二轮问题' },
      { role: 'assistant', id: 'turn-2', content: [{ type: 'text', text: '第二轮回答' }] },
    )
    const secondFin = finalizeNextIntentsBeforePersistSync(session, { endStatus: 'idle', settingsOverride: settings })

    scheduleSidecarNextIntents(session, {
      signature: secondFin.signature,
      turnMessages: secondFin.turnMessages,
      ruleItems: secondFin.items,
      settings,
      debounceMs: 0,
      isSessionActive: () => true,
      emitSessionEvent: (_s, event) => emitted.push(event),
      predictor: async () => await secondDeferred.promise,
    })

    expect(firstSignal?.aborted).toBe(true)

    secondDeferred.resolve([{ id: 's2', label: '第二轮建议', prompt: '第二轮建议', kind: 'followup', source: 'model' }])
    await Promise.resolve()
    await Promise.resolve()

    firstDeferred.resolve([{ id: 's1', label: '晚到的第一轮建议', prompt: '晚到的第一轮建议', kind: 'followup', source: 'model' }])
    await Promise.resolve()
    await Promise.resolve()

    expect(emitted).toHaveLength(1)
    expect(emitted[0].signature).toBe(secondFin.signature)
    expect(emitted[0].items.map((i) => i.label)).toEqual(['第二轮建议'])
    expect(session.agent.state.messages[3].details.quickforgeNextIntents.items.map((i) => i.label)).toEqual(['第二轮建议'])
  })

  it('cancels debounced sidecar prediction when a new turn starts before debounce fires', async () => {
    vi.useFakeTimers()
    try {
      const predictor = vi.fn(async () => [{ id: 'm1', label: '不应该被调用', prompt: '不应该被调用', kind: 'followup', source: 'model' }])
      const session = createFakeSession({
        agent: {
          state: {
            isStreaming: false,
            messages: [
              { role: 'user', content: '你好' },
              { role: 'assistant', id: 'a1', content: [{ type: 'text', text: '你好！' }] },
            ],
          },
        },
      })
      const settings = { enabled: true, mode: 'sidecar', modelRef: null }
      const fin = finalizeNextIntentsBeforePersistSync(session, { endStatus: 'idle', settingsOverride: settings })

      scheduleSidecarNextIntents(session, {
        signature: fin.signature,
        turnMessages: fin.turnMessages,
        ruleItems: fin.items,
        settings,
        debounceMs: 300,
        isSessionActive: () => true,
        predictor,
      })

      vi.advanceTimersByTime(150)
      cancelPendingNextIntents(session)
      vi.advanceTimersByTime(500)
      await Promise.resolve()

      expect(predictor).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('deduplicates and caps merged rule and model suggestions at 3 items', () => {
    const merged = mergeNextIntents(
      [{ id: 'r1', label: '运行测试验证改动', prompt: '请运行测试', kind: 'action', source: 'rule' }],
      [
        { id: 'm1', label: '运行测试验证改动', prompt: '运行测试验证改动', kind: 'followup', source: 'model' },
        { id: 'm2', label: '补充边界用例', prompt: '补充边界用例', kind: 'followup', source: 'model' },
        { id: 'm3', label: '检查类型定义', prompt: '检查类型定义', kind: 'followup', source: 'model' },
        { id: 'm4', label: '第四条应被截断', prompt: '第四条应被截断', kind: 'followup', source: 'model' },
      ],
    )
    expect(merged).toHaveLength(3)
    expect(merged.map((i) => i.label)).toEqual(['运行测试验证改动', '补充边界用例', '检查类型定义'])
  })

  it('skips sidecar prediction when no live client exists, and triggers for global agentEvents or session eventBus agent_event listeners', async () => {
    const settings = { enabled: true, mode: 'sidecar', modelRef: null }
    const makeSession = (extra = {}) => createFakeSession({
      sseConnected: false,
      eventBus: new EventEmitter(),
      agent: {
        state: {
          isStreaming: false,
          messages: [
            { role: 'user', content: '帮我看下结果' },
            { role: 'assistant', id: 'turn-live', content: [{ type: 'text', text: '已看完。' }] },
          ],
        },
      },
      ...extra,
    })

    const idleSession = makeSession()
    const idleFin = finalizeNextIntentsBeforePersistSync(idleSession, { endStatus: 'idle', settingsOverride: settings })
    const idlePredictor = vi.fn(async () => [{ id: 'p0', label: '不应触发', prompt: '不应触发', kind: 'followup', source: 'model' }])
    const idleEmitted = []
    scheduleSidecarNextIntents(idleSession, {
      signature: idleFin.signature,
      turnMessages: idleFin.turnMessages,
      ruleItems: idleFin.items,
      settings,
      debounceMs: 0,
      isSessionActive: () => true,
      emitSessionEvent: (_s, event) => idleEmitted.push(event),
      predictor: idlePredictor,
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(idlePredictor).not.toHaveBeenCalled()
    expect(idleEmitted).toHaveLength(0)

    const globalListener = () => {}
    agentEvents.on('agent_event', globalListener)
    try {
      const globalSession = makeSession()
      const globalFin = finalizeNextIntentsBeforePersistSync(globalSession, { endStatus: 'idle', settingsOverride: settings })
      const globalPredictor = vi.fn(async () => [{ id: 'p1', label: '全局流触发预测', prompt: '全局流触发预测', kind: 'followup', source: 'model' }])
      const globalEmitted = []
      scheduleSidecarNextIntents(globalSession, {
        signature: globalFin.signature,
        turnMessages: globalFin.turnMessages,
        ruleItems: globalFin.items,
        settings,
        debounceMs: 0,
        isSessionActive: () => true,
        emitSessionEvent: (_s, event) => globalEmitted.push(event),
        predictor: globalPredictor,
      })
      await Promise.resolve()
      await Promise.resolve()
      expect(globalPredictor).toHaveBeenCalledTimes(1)
      expect(globalEmitted).toHaveLength(1)
      expect(globalEmitted[0].type).toBe('next_intents_updated')
      expect(globalEmitted[0].items.map((i) => i.label)).toEqual(['全局流触发预测'])
    } finally {
      agentEvents.removeListener('agent_event', globalListener)
    }

    const busSession = makeSession()
    busSession.eventBus.on('agent_event', () => {})
    const busFin = finalizeNextIntentsBeforePersistSync(busSession, { endStatus: 'idle', settingsOverride: settings })
    const busPredictor = vi.fn(async () => [{ id: 'p2', label: '会话总线触发预测', prompt: '会话总线触发预测', kind: 'followup', source: 'model' }])
    const busEmitted = []
    scheduleSidecarNextIntents(busSession, {
      signature: busFin.signature,
      turnMessages: busFin.turnMessages,
      ruleItems: busFin.items,
      settings,
      debounceMs: 0,
      isSessionActive: () => true,
      emitSessionEvent: (_s, event) => busEmitted.push(event),
      predictor: busPredictor,
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(busPredictor).toHaveBeenCalledTimes(1)
    expect(busEmitted).toHaveLength(1)
    expect(busEmitted[0].type).toBe('next_intents_updated')
    expect(busEmitted[0].items.map((i) => i.label)).toEqual(['会话总线触发预测'])
  })
})
