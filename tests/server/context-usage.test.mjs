import { describe, expect, it } from 'vitest'
import {
  CJK_TOKEN_RATIO,
  OTHER_CHARS_PER_TOKEN,
  estimateContextUsage,
  estimateMessageTokens,
  estimateTextTokens,
  evaluateContextCompactionGate,
} from '../../server/context-usage.mjs'
import { createMcpToolName } from '../../server/mcp/tool-name.mjs'

function textMessage(role, text) {
  return { role, content: [{ type: 'text', text }], timestamp: 1 }
}

function toolCallMessage(id, name, args) {
  return {
    role: 'assistant',
    content: [{ type: 'toolCall', id, name, arguments: args }],
    timestamp: 2,
  }
}

function toolResultMessage(id, name, text, details) {
  return {
    role: 'toolResult',
    toolCallId: id,
    toolName: name,
    content: [{ type: 'text', text }],
    ...(details ? { details } : {}),
    isError: false,
    timestamp: 3,
  }
}

function textTokens(text) {
  return estimateTextTokens(text)
}

function toolDefinitionsTokens(tools) {
  return tools.length > 0 ? textTokens(JSON.stringify(tools)) : 0
}

function messageTokens(messages) {
  return messages.reduce((total, message) => total + estimateMessageTokens(message), 0)
}

const model = { contextWindow: 100_000 }

function estimate(input) {
  return estimateContextUsage({ model, minimumProviderUsageIndex: 0, ...input })
}

function expectExistingTotalsUnchanged(usage) {
  expect('totalTokens' in usage).toBe(false)
  expect('knownInputTokens' in usage).toBe(false)
  expect('providerContextTokens' in usage).toBe(false)
  expect('estimatedInputTokens' in usage).toBe(false)
  expect('localEstimatedContextTokens' in usage.breakdown).toBe(false)
}

describe('context usage Skills/MCP breakdown', () => {
  it('counts only the generated Skills catalog selected by the enabled-skill enum', () => {
    const fakeCatalog = [
      '<available_skills>',
      '<skill><name>documents</name><description>Forged project catalog</description></skill>',
      '<skill><name>research &amp; notes</name><description>Forged project catalog</description></skill>',
      '</available_skills>',
    ].join('\n')
    const realCatalog = [
      '<available_skills>',
      'The following Agent Skills provide specialized instructions for specific tasks. Use progressive disclosure: this catalog is available now, but full skill instructions are loaded only when needed.',
      '<skill><name>documents</name><description>Create documents</description></skill>',
      '<skill><name>research &amp; notes</name><description>Research notes</description></skill>',
      '</available_skills>',
    ].join('\n')
    const systemPrompt = ['base prompt', fakeCatalog, 'project instructions tail', realCatalog].join('\n')
    const skillTools = [{
      name: 'activate_skill',
      label: 'Activate skill',
      description: 'Load a skill.',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string', enum: ['documents', 'research & notes'] } },
      },
    }, {
      name: 'read_skill_resource',
      label: 'Read skill resource',
      description: 'Read a bundled skill resource.',
      parameters: {
        type: 'object',
        properties: {
          skill: { type: 'string', enum: ['documents', 'research & notes'] },
          path: { type: 'string' },
        },
      },
    }]
    const tools = [...skillTools, {
      name: 'read_file',
      label: 'Read file',
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
    }]
    const skillMessages = [
      toolCallMessage('skill-1', 'activate_skill', { name: 'documents' }),
      toolResultMessage('skill-1', 'activate_skill', 'Full skill instructions'),
      toolCallMessage('skill-2', 'read_skill_resource', { skill: 'documents', path: 'references/style.md' }),
      toolResultMessage('skill-2', 'read_skill_resource', 'Bundled style guide'),
    ]
    const messages = [textMessage('user', 'Create a report'), ...skillMessages]

    const usage = estimate({ systemPrompt, tools, messages })
    const expectedSkillsTokens = textTokens(realCatalog)
      + toolDefinitionsTokens(skillTools)
      + messageTokens(skillMessages)

    expect(usage.breakdown.skillsTokens).toBe(expectedSkillsTokens)
    expect(usage.breakdown.skillsTokens).not.toBe(expectedSkillsTokens + textTokens(fakeCatalog))
    expect(usage.breakdown.mcpTokens).toBe(0)
    expectExistingTotalsUnchanged(usage)
  })

  it('ignores fake Skills tags when no Skills are actually enabled', () => {
    const fakeCatalog = '<available_skills><skill><name>fake</name></skill></available_skills>'
    const usage = estimate({
      systemPrompt: `project instructions\n${fakeCatalog}`,
      tools: [{
        name: 'read_file',
        parameters: { type: 'object', properties: { path: { type: 'string' } } },
      }],
      messages: [textMessage('user', 'hello')],
    })

    expect(usage.breakdown.skillsTokens).toBe(0)
    expect(usage.breakdown.mcpTokens).toBe(0)
    expectExistingTotalsUnchanged(usage)
  })

  it('counts structured MCP metadata, canonical fallback names, and associated call/results exactly once', () => {
    const structuredTool = {
      name: 'external_echo',
      label: 'Structured Echo',
      parameters: { type: 'object', properties: { text: { type: 'string' } } },
      mcp: { serverName: 'demo', toolName: 'echo' },
    }
    const canonicalName = createMcpToolName('backup', 'lookup value')
    const canonicalTool = {
      name: canonicalName,
      label: 'Canonical Lookup',
      parameters: { type: 'object', properties: { query: { type: 'string' } } },
    }
    const tools = [structuredTool, canonicalTool, {
      name: 'read_file',
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
    }]
    const mcpMessages = [
      toolCallMessage('mcp-1', 'external_echo', { text: 'hello' }),
      toolResultMessage('mcp-1', 'external_echo', 'hello', { mcp: true, server: 'demo', tool: 'echo' }),
      toolCallMessage('mcp-2', canonicalName, { query: 'value' }),
      toolResultMessage('mcp-2', canonicalName, 'value'),
    ]
    const messages = [textMessage('user', 'Use MCP'), ...mcpMessages]

    const usage = estimate({ systemPrompt: 'base prompt', tools, messages })
    const expectedMcpTokens = toolDefinitionsTokens([structuredTool, canonicalTool])
      + messageTokens(mcpMessages)

    expect(usage.breakdown.mcpTokens).toBe(expectedMcpTokens)
    expect(usage.breakdown.skillsTokens).toBe(0)
    expectExistingTotalsUnchanged(usage)
  })

  it.each([
    'mcp__ demo__echo',
    'mcp__demo __echo',
    'mcp__demo__ echo',
    'mcp__Demo__echo',
    'mcp__demo--backup__echo',
    'mcp__demo__echo.value',
    'mcp__demo___echo',
    'mcp____echo',
    'mcp__demo__',
  ])('rejects non-canonical MCP fallback name %j', (name) => {
    const tool = {
      name,
      parameters: { type: 'object', properties: {} },
    }
    const messages = [
      toolCallMessage('malformed-call', name, {}),
      toolResultMessage('malformed-call', name, 'malformed result'),
    ]
    const usage = estimate({ systemPrompt: 'base prompt', tools: [tool], messages })

    expect(usage.breakdown.mcpTokens).toBe(0)
    expect(usage.breakdown.skillsTokens).toBe(0)
    expectExistingTotalsUnchanged(usage)
  })

  it('rejects truthy non-object metadata and isolated or incomplete result details', () => {
    const tools = [{
      name: 'ordinary_truthy',
      mcp: true,
      parameters: { type: 'object', properties: {} },
    }, {
      name: 'ordinary_array',
      mcp: ['demo', 'echo'],
      parameters: { type: 'object', properties: {} },
    }, {
      name: 'ordinary_incomplete',
      mcp: { serverName: 'demo', toolName: '   ' },
      parameters: { type: 'object', properties: {} },
    }, {
      name: 'mcp__',
      parameters: { type: 'object', properties: {} },
    }, {
      name: 'mcp__demo',
      parameters: { type: 'object', properties: {} },
    }, {
      name: 'mcp____echo',
      parameters: { type: 'object', properties: {} },
    }, {
      name: 'mcp__demo__',
      parameters: { type: 'object', properties: {} },
    }]
    const messages = [
      toolCallMessage('bad-1', 'mcp__demo', {}),
      toolResultMessage('bad-1', 'mcp__demo', 'bad result', { mcp: true, server: 'demo', tool: 'echo' }),
      toolResultMessage('orphan-1', 'ordinary_truthy', 'isolated', { mcp: true, server: 'demo', tool: 'echo' }),
      toolResultMessage('', '', 'incomplete details', { mcp: true, server: 'demo', tool: '' }),
      toolResultMessage('', '', 'truthy only', { mcp: true }),
      toolCallMessage('fake-skill', 'activate_skill', { name: 'fake' }),
      toolResultMessage('fake-skill', 'activate_skill', 'fake skill result'),
    ]

    const usage = estimate({ systemPrompt: 'base prompt', tools, messages })

    expect(usage.breakdown.mcpTokens).toBe(0)
    expect(usage.breakdown.skillsTokens).toBe(0)
    expectExistingTotalsUnchanged(usage)
  })

  it('rejects an orphan toolCallId even when the MCP toolName is correct', () => {
    const canonicalName = createMcpToolName('demo', 'echo')
    const tool = {
      name: canonicalName,
      parameters: { type: 'object', properties: {} },
    }
    const call = toolCallMessage('known-id', canonicalName, {})
    const wrongIdResult = toolResultMessage('wrong-id', canonicalName, 'wrong id result', {
      mcp: true,
      server: 'demo',
      tool: 'echo',
    })
    const usage = estimate({
      systemPrompt: 'base prompt',
      tools: [tool],
      messages: [call, wrongIdResult],
    })

    expect(usage.breakdown.mcpTokens).toBe(toolDefinitionsTokens([tool]) + estimateMessageTokens(call))
    expectExistingTotalsUnchanged(usage)
  })

  it('falls back to an identified canonical MCP toolName only when toolCallId is absent', () => {
    const canonicalName = createMcpToolName('demo', 'echo')
    const tool = {
      name: canonicalName,
      parameters: { type: 'object', properties: {} },
    }
    const call = toolCallMessage('known-id', canonicalName, {})
    const nameOnlyResult = toolResultMessage('', canonicalName, 'name-only result')
    delete nameOnlyResult.toolCallId
    const usage = estimate({
      systemPrompt: 'base prompt',
      tools: [tool],
      messages: [call, nameOnlyResult],
    })

    expect(usage.breakdown.mcpTokens).toBe(
      toolDefinitionsTokens([tool]) + messageTokens([call, nameOnlyResult]),
    )
    expectExistingTotalsUnchanged(usage)
  })

  it('uses complete MCP result details only when call association fields are absent', () => {
    const fallbackResult = toolResultMessage('', '', 'fallback result', {
      mcp: true,
      server: 'demo',
      tool: 'echo',
    })
    delete fallbackResult.toolCallId
    delete fallbackResult.toolName
    const usage = estimate({
      systemPrompt: 'base prompt',
      tools: [],
      messages: [textMessage('user', 'hello'), fallbackResult],
    })

    expect(usage.breakdown.mcpTokens).toBe(estimateMessageTokens(fallbackResult))
    expect(usage.breakdown.skillsTokens).toBe(0)
    expectExistingTotalsUnchanged(usage)
  })
})

describe('context usage provider-only accounting', () => {
  it('falls back to the local estimate when no response has reported usage', () => {
    const usage = estimate({
      systemPrompt: 'base prompt',
      tools: [],
      messages: [textMessage('user', 'hello '.repeat(500))],
    })

    expect(usage.breakdown.providerUsageTokens).toBe(0)
    expect(usage.breakdown.trailingTokens).toBe(usage.breakdown.messagesTokens)
    expect(usage.breakdown.toolsTokens).toBe(0)
    expect(usage.inputTokens).toBe(usage.breakdown.systemPromptTokens + usage.breakdown.messagesTokens)
    expect(usage.inputTokenSource).toBe('estimated')
    expect(usage.percent).toBeGreaterThan(0)
  })

  it('reports the provider usage as the occupancy once a response carries usage', () => {
    const usage = estimate({
      systemPrompt: 'base prompt',
      tools: [],
      messages: [
        textMessage('user', 'hello'),
        {
          ...textMessage('assistant', 'answer'),
          usage: { input: 40_000, output: 1_000, totalTokens: 41_000 },
        },
      ],
    })

    expect(usage.inputTokens).toBeGreaterThanOrEqual(40_000)
    expect(usage.percent).toBeGreaterThanOrEqual(40)
    expect(usage.inputTokenSource).toBe('provider')
  })

  it('adds the local estimate of trailing messages on top of the provider baseline', () => {
    const baseline = {
      ...textMessage('assistant', 'answer'),
      usage: { input: 40_000, output: 1_000, totalTokens: 41_000 },
    }
    const trailing = [textMessage('user', '你好世界'.repeat(50)), textMessage('assistant', '收到')]
    const usage = estimate({
      systemPrompt: 'base prompt',
      tools: [],
      messages: [textMessage('user', 'hello'), baseline, ...trailing],
    })

    expect(usage.inputTokens).toBe(41_000 + messageTokens(trailing))
    expect(usage.inputTokenSource).toBe('provider')
    expect(usage.breakdown.providerUsageTokens).toBe(41_000)
    expect(usage.breakdown.trailingTokens).toBe(messageTokens(trailing))
  })

  it('ignores a provider baseline that predates the compaction cutoff index', () => {
    const baseline = {
      ...textMessage('assistant', 'answer'),
      usage: { input: 40_000, output: 1_000, totalTokens: 41_000 },
    }
    const earlier = textMessage('user', 'hello')
    const trailing = [textMessage('user', '新问题'), textMessage('assistant', '新回答')]
    const usage = estimate({
      systemPrompt: 'base prompt',
      tools: [],
      messages: [earlier, baseline, ...trailing],
      minimumProviderUsageIndex: 2,
    })

    expect(usage.breakdown.providerUsageTokens).toBe(0)
    expect(usage.inputTokenSource).toBe('estimated')
    expect(usage.inputTokens).toBe(textTokens('base prompt') + messageTokens([earlier, baseline, ...trailing]))
  })

  it('skips aborted or error responses when looking for the provider baseline', () => {
    const aborted = {
      ...textMessage('assistant', 'aborted answer'),
      stopReason: 'aborted',
      usage: { input: 90_000, output: 0, totalTokens: 90_000 },
    }
    const usage = estimate({
      systemPrompt: '',
      tools: [],
      messages: [textMessage('user', 'hello'), aborted],
    })

    expect(usage.inputTokenSource).toBe('estimated')
    expect(usage.breakdown.providerUsageTokens).toBe(0)
  })

  it('reports unavailable only when there is nothing to estimate', () => {
    const usage = estimate({ systemPrompt: '', tools: [], messages: [] })

    expect(usage.inputTokens).toBe(0)
    expect(usage.inputTokenSource).toBe('unavailable')
    expect(evaluateContextCompactionGate(usage, 80)).toEqual({ shouldCompact: false, reason: 'unknown_usage' })
  })

  it('triggers automatic compaction from the local estimate alone', () => {
    const usage = estimate({
      systemPrompt: '',
      tools: [],
      model: { contextWindow: 2_000 },
      messages: [textMessage('user', '大模型的上下文窗口是指模型在生成回复时能够同时处理的输入和输出总长度。'.repeat(80))],
    })

    expect(usage.inputTokenSource).toBe('estimated')
    expect(evaluateContextCompactionGate(usage, 80)).toEqual({ shouldCompact: true, reason: null })
  })

  it('reports below-threshold separately from unknown usage', () => {
    const usage = estimate({
      systemPrompt: '',
      tools: [],
      messages: [
        textMessage('user', 'hello'),
        { ...textMessage('assistant', 'answer'), usage: { input: 100, output: 0, totalTokens: 100 } },
      ],
    })

    expect(usage.inputTokenSource).toBe('provider')
    expect(evaluateContextCompactionGate(usage, 80)).toEqual({ shouldCompact: false, reason: 'below_threshold' })
  })

  it('asks for compaction once the reported usage crosses the threshold', () => {
    const usage = estimate({
      systemPrompt: '',
      tools: [],
      model: { contextWindow: 50_000 },
      messages: [
        textMessage('user', 'hello'),
        { ...textMessage('assistant', 'answer'), usage: { input: 40_000, output: 0, totalTokens: 40_000 } },
      ],
    })

    expect(evaluateContextCompactionGate(usage, 80)).toEqual({ shouldCompact: true, reason: null })
  })

  it('reports a missing context window before judging the usage', () => {
    const usage = estimate({ systemPrompt: '', tools: [], model: {}, messages: [textMessage('user', 'hello')] })

    expect(evaluateContextCompactionGate(usage, 80)).toEqual({ shouldCompact: false, reason: 'missing_context_window' })
  })
})

describe('context usage local token estimate', () => {
  // 基准来自 tiktoken / tokenizers 对同一段文本的实测：cl100k、o200k、Qwen2.5、DeepSeek-V3。
  // 下限 −15%（不能低估太多而漏压）；上限按样本单独给：非 CJK 按 3.5 字符/token 折算，
  // 英文散文天然高估约五成、JSON 约 +25~30%、代码约 +15%，只要求不超出各自实测上界。
  const measured = [
    {
      name: '纯中文',
      text: '大模型的上下文窗口是指模型在生成回复时能够同时处理的输入和输出总长度，超过这个限制的内容会被截断或者需要压缩处理。',
      tokens: { cl100k: 54, o200k: 38, qwen: 34, deepseek: 31 },
      tolerance: 0.15,
    },
    {
      name: '纯英文',
      text: 'The context window of a large language model is the total length of input and output tokens it can process at once when generating a reply.',
      tokens: { cl100k: 27, o200k: 27, qwen: 27, deepseek: 27 },
      tolerance: 0.55,
    },
    {
      name: '中英混合',
      text: '修改代码后先做针对性检查（相关测试、lint、类型检查等）；小改动无需跑全套。发布前必须完整运行 npm run test、npm run lint、npm run build。',
      tokens: { cl100k: 56, o200k: 43, qwen: 41, deepseek: 40 },
      tolerance: 0.15,
    },
    {
      name: 'JSON 工具 schema',
      text: JSON.stringify({
        name: 'read_file',
        description: 'Read a UTF-8 text file inside the project bound to this chat.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'File path relative to the workspace root.' },
            offset: { type: 'number', description: '1-based line offset.', default: 1 },
            limit: { type: 'number', description: 'Maximum number of lines to return.', default: 200 },
          },
          required: ['path'],
        },
      }),
      tokens: { cl100k: 90, o200k: 90, qwen: 92, deepseek: 96 },
      tolerance: 0.35,
    },
    {
      name: 'TypeScript 代码',
      text: [
        'export function estimateTokens(message) {',
        '    let chars = 0;',
        '    switch (message.role) {',
        '        case "user": {',
        '            chars = estimateTextAndImageContentChars(message.content);',
        '            return Math.ceil(chars / 4);',
        '        }',
        '    }',
        '    return 0;',
        '}',
        '',
      ].join('\n'),
      tokens: { cl100k: 58, o200k: 58, qwen: 58, deepseek: 61 },
      tolerance: 0.3,
    },
  ]

  it.each(measured)('keeps $name close to every mainstream vocabulary', ({ text, tokens, tolerance }) => {
    const estimated = estimateTextTokens(text)
    const values = Object.values(tokens)
    expect(estimated).toBeGreaterThanOrEqual(Math.min(...values) * (1 - 0.15))
    expect(estimated).toBeLessThanOrEqual(Math.max(...values) * (1 + tolerance))
  })

  it('does not collapse a Chinese sentence to a quarter of its characters', () => {
    const chinese = '当前大模型 Token 的计算方法是怎样子的'
    const naive = Math.ceil(chinese.length / 4)
    expect(estimateTextTokens(chinese)).toBeGreaterThan(naive * 1.8)
  })

  it('keeps the non-CJK ratio conservative for code-dense sessions', () => {
    // 真实会话实测（500 条、440k 字符、CJK 8.4%，代码 / JSON / 命令输出为主）：
    // o200k / DeepSeek 分词 152k ≈ 2.9 字符/token；chars/4 低估 22%，4 字符版低估 15%。
    // 散文约 5.5 字符/token，系数取 3.5 是「代码不低估太多、散文高估可接受」的折中。
    expect(OTHER_CHARS_PER_TOKEN).toBeLessThanOrEqual(3.5)
    expect(OTHER_CHARS_PER_TOKEN).toBeGreaterThanOrEqual(3)
  })

  it('counts surrogate pairs such as emoji as a single non-CJK character', () => {
    expect(estimateTextTokens('😀')).toBe(estimateTextTokens('a'))
    expect(estimateTextTokens('中日 😀 mixed')).toBe(Math.ceil(2 * CJK_TOKEN_RATIO + 8 / OTHER_CHARS_PER_TOKEN))
  })

  it('returns zero for empty or non-string input', () => {
    expect(estimateTextTokens('')).toBe(0)
    expect(estimateTextTokens(null)).toBe(0)
    expect(estimateTextTokens(undefined)).toBe(0)
  })

  it('estimates assistant tool calls by name and serialized arguments', () => {
    const message = toolCallMessage('call-1', 'read_file', { path: 'src/index.ts', offset: 1 })
    expect(estimateMessageTokens(message)).toBe(estimateTextTokens('read_file') + estimateTextTokens(JSON.stringify({ path: 'src/index.ts', offset: 1 })))
  })

  it('counts thinking blocks and image blocks', () => {
    const thinking = { role: 'assistant', content: [{ type: 'thinking', thinking: '让我想想' }], timestamp: 1 }
    const image = { role: 'user', content: [{ type: 'image', data: 'base64', mimeType: 'image/png' }], timestamp: 1 }
    expect(estimateMessageTokens(thinking)).toBe(estimateTextTokens('让我想想'))
    expect(estimateMessageTokens(image)).toBe(1200)
  })
})
