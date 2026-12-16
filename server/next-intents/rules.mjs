const MAX_RULE_ITEMS = 3
const CONTEXT_COMPACT_THRESHOLD_PERCENT = 75

const WRITE_TOOL_NAMES = new Set([
  'edit_file',
  'write_file',
  'create_file',
  'patch_file',
  'apply_patch',
  'delete_file',
])

const COMMAND_TOOL_NAMES = new Set([
  'run_command',
  'execute_command',
  'bash',
  'shell',
])

const VERIFY_COMMAND_RE = /\b(test|vitest|jest|pytest|mocha|cargo\s+test|go\s+test|tsc|eslint|lint|typecheck|build|check)\b/i

const CJK_RE = /[\u4e00-\u9fff]/

/** Detect whether the current turn is predominantly Chinese or English. */
export function detectTurnLanguage(turnMessages = []) {
  for (let index = turnMessages.length - 1; index >= 0; index -= 1) {
    const msg = turnMessages[index]
    if (!msg || (msg.role !== 'user' && msg.role !== 'user-with-attachments' && msg.role !== 'assistant')) continue
    const text = extractRawText(msg.content)
    if (!text) continue
    if (CJK_RE.test(text)) return 'zh'
    if (/[a-zA-Z]{4,}/.test(text)) return 'en'
  }
  return 'zh'
}

function extractRawText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
}

function summarizeTurnSignals(turnMessages = []) {
  let wroteFiles = false
  let ranVerifyAfterWrite = false
  let lastCommandFailed = false
  let latestTodoItems = null

  const toolCallsById = new Map()

  for (const msg of turnMessages) {
    if (!msg || typeof msg !== 'object') continue
    if (msg.role === 'assistant' && Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block?.type !== 'toolCall') continue
        const name = String(block.name || '')
        const args = block.arguments && typeof block.arguments === 'object' ? block.arguments : {}
        if (block.id) toolCallsById.set(block.id, { name, args })
        if (WRITE_TOOL_NAMES.has(name)) {
          wroteFiles = true
          ranVerifyAfterWrite = false
        }
        if (COMMAND_TOOL_NAMES.has(name)) {
          const cmd = String(args.command || args.CommandLine || '')
          if (wroteFiles && VERIFY_COMMAND_RE.test(cmd)) {
            ranVerifyAfterWrite = true
          }
        }
        if (name === 'todo_write' && Array.isArray(args.todos)) {
          latestTodoItems = args.todos
        }
      }
    } else if (msg.role === 'toolResult') {
      const call = msg.toolCallId ? toolCallsById.get(msg.toolCallId) : null
      const name = String(msg.toolName || call?.name || '')
      if (COMMAND_TOOL_NAMES.has(name)) {
        lastCommandFailed = Boolean(msg.isError)
      }
    }
  }

  let nextPendingTodo = null
  if (Array.isArray(latestTodoItems)) {
    const candidate = latestTodoItems.find((item) => item?.status === 'in_progress')
      || latestTodoItems.find((item) => item?.status === 'pending')
    if (candidate && typeof candidate.content === 'string' && candidate.content.trim()) {
      const trimmed = candidate.content.trim()
      nextPendingTodo = trimmed.length > 24 ? `${trimmed.slice(0, 23)}…` : trimmed
    }
  }

  return {
    wroteFiles,
    ranVerifyAfterWrite,
    lastCommandFailed,
    nextPendingTodo,
  }
}

/** Generate zero-token deterministic next-step suggestions from structured turn signals. */
export function buildRuleNextIntents({
  turnMessages = [],
  endStatus = 'idle',
  contextUsage = null,
  planMode = false,
} = {}) {
  const lang = detectTurnLanguage(turnMessages)
  const zh = lang === 'zh'
  const items = []
  const push = (item) => {
    if (items.length >= MAX_RULE_ITEMS) return
    if (items.some((existing) => existing.id === item.id)) return
    items.push(item)
  }

  if (endStatus === 'error') {
    push({
      id: 'rule-fix-error',
      label: zh ? '排查并修复刚才的报错' : 'Diagnose and fix the last error',
      prompt: zh ? '请排查刚才失败的原因并修复。' : 'Diagnose why the last turn failed and fix it.',
      kind: 'action',
      source: 'rule',
    })
    push({
      id: 'rule-retry',
      label: zh ? '重试上一轮' : 'Retry the last turn',
      prompt: zh ? '请重试刚才未完成的步骤。' : 'Please retry the last step.',
      kind: 'action',
      source: 'rule',
    })
    return items
  }

  if (endStatus === 'aborted') {
    push({
      id: 'rule-retry',
      label: zh ? '继续刚才的任务' : 'Continue where we left off',
      prompt: zh ? '请继续刚才中断的步骤。' : 'Please continue from where we stopped.',
      kind: 'action',
      source: 'rule',
    })
    return items
  }

  const signals = summarizeTurnSignals(turnMessages)

  if (signals.lastCommandFailed) {
    push({
      id: 'rule-fix-error',
      label: zh ? '排查并修复刚才的报错' : 'Diagnose and fix the last error',
      prompt: zh ? '请分析刚才命令的报错并修复。' : 'Analyze the command failure above and fix it.',
      kind: 'action',
      source: 'rule',
    })
  }

  if (signals.nextPendingTodo) {
    push({
      id: 'rule-next-todo',
      label: zh ? `继续下一项：${signals.nextPendingTodo}` : `Continue next task: ${signals.nextPendingTodo}`,
      prompt: zh ? `继续推进待办：${signals.nextPendingTodo}` : `Continue with the next task: ${signals.nextPendingTodo}`,
      kind: 'action',
      source: 'rule',
    })
  }

  if (signals.wroteFiles && !signals.ranVerifyAfterWrite) {
    push({
      id: 'rule-verify-changes',
      label: zh ? '运行测试验证改动' : 'Run tests to verify changes',
      prompt: zh ? '请运行相关测试与检查，验证刚才的改动。' : 'Run the relevant tests and checks to verify the recent changes.',
      kind: 'action',
      source: 'rule',
    })
    push({
      id: 'rule-review-diff',
      label: zh ? '查看当前 git 改动' : 'Inspect current git diff',
      prompt: zh ? '请用 git diff 帮我检查一下刚才改了哪些内容。' : 'Review the current git diff and summarize the changes.',
      kind: 'action',
      source: 'rule',
    })
  }

  if (planMode && !signals.wroteFiles) {
    push({
      id: 'rule-start-implement',
      label: zh ? '按当前方案开始实现' : 'Start implementing the plan',
      prompt: zh ? '方案可以，按这个方案开始实现吧。' : 'The plan looks good. Go ahead and implement it.',
      kind: 'action',
      source: 'rule',
    })
  }

  if (contextUsage && Number.isFinite(contextUsage.percent) && contextUsage.percent >= CONTEXT_COMPACT_THRESHOLD_PERCENT) {
    push({
      id: 'rule-compact-context',
      label: zh ? '整理压缩上下文（/compact）' : 'Compact conversation context (/compact)',
      prompt: '/compact',
      kind: 'command',
      source: 'rule',
    })
  }

  return items
}
