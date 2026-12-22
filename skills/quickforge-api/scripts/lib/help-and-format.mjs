export const HELP = `QuickForge local API client (built-in skill: quickforge-api)

Read-only:
  whoami                        Where the API is and who am I
  context [--sessionId ID]      My context budget: used/window/remaining tokens
  agents                        List live (in-memory) sessions
  sessions [--limit N]          List stored sessions, newest first
  show <sessionId> [--tail N]   Read-only session view (does not wake it)
  messages <sessionId> [--from N] [--limit N]
  result <sessionId> [--project ID] [--turn ID]   Read latest turn without waking it
        outcome: running|completed|failed|cancelled|empty|unknown; only completed has a summary.
  instructions [--projectId ID] [--system-prompt]
  skills [--projectId ID]       Skills this session can activate

Self control (own session by default):
  title <text> [--sessionId ID]
  model <modelRef> [--sessionId ID]
  thinking <off|low|medium|high|xhigh> [--sessionId ID]
  goal <action> [--objective TEXT]   action: confirm/pause/resume/cancel/revise/accept
  compact [--sessionId ID] [--reason TEXT]
        Ask the server to compact THIS session's context. Idle -> compacts now
        and returns the summary text; running (which is what happens when I
        call it on myself) -> queues ONE forced compaction that lands before
        the next model request, so the same turn carries on with the summary.
        Response field scheduled=true means "queued, not done yet".
  wait [--sessionId ID] [--timeout S] [--interval S] [--project ID] [--turn ID]
        Poll result while running. timedOut does not mean failure; no prompt is retried.

Other sessions:
  spawn [--title T] [--message M] [--project ID] [--model JSON] [--thinking LEVEL]
        [--access-mode default|full-access]
        --model: pass show.modelRef as one JSON argument (custom or legacy-custom).
        Otherwise inherits my model; modelSource=flag|inherited|fallback (server default).
        title defaults to "Sub session"; thinking defaults to my current level; access-mode defaults to
        full-access (sub session runs without per-tool approvals)
  prompt <sessionId> <message...>
  abort <sessionId>

Scheduled tasks (create, reversible actions, plus deleting your own shift):
  tasks [--status enabled|paused]
  task-add --title T --instruction I --schedule <type> ...
        daily:    --time 09:00
        weekly:   --time 09:00 --days 1,3,5      (0 = Sunday)
        monthly:  --time 09:00 --day 15
        interval: --every 30 --unit minute|hour|day --at "<first run datetime>"
        once:     --at "<datetime>"
        cron:     --cron "0 9 * * *"             (5 fields, no seconds)
        extras:   [--model ID] [--thinking LEVEL] [--project ID|none] [--paused]
                  [--self-scheduled]  mark this as MY shift: title gets the
                  "[自约]" prefix and I am allowed to delete it later
                  model defaults to the model I am using right now
  task-pause <taskId> | task-resume <taskId>
  task-run <taskId> [--timeout S]   fire once now; waits for that run (default 300s)
  task-runs [--taskId ID] [--status S] [--page N] [--pageSize N]
  task-parse --instruction "..."    natural language -> cron draft (does not create)
  task-delete <taskId>              ONLY tasks created with --self-scheduled
  Editing an existing task is NOT exposed; do that in the UI.

Projects (list / create / open an existing folder):
  projects                        List projects and which one is active (read-only)
  project-create --name N         Create a folder under the default workspace root and
                                  register it as the ACTIVE project
  project-open --path DIR         Register an existing folder as the ACTIVE project
  Creating/opening switches the active project — say so before calling.
  Deleting a project, reordering, and switching the active project without
  registering are NOT exposed; do that in the UI.

Bots (persistent companion sessions; list/detail/create/read/wake):
  bots                            List every bot: busy/status/heartbeat summary
  bot <name|id>                   One bot: session, thinking level, heartbeat detail
  bot-create --name N [--thinking LEVEL] [--model ID]
         [--heartbeat-minutes N] [--no-heartbeat]
         Heartbeat defaults to ON; --no-heartbeat creates it asleep.
  bot-messages <name|id> [--tail N]
         Read its conversation tail (read-only, does not wake the session)
  bot-memory <name|id>            Read its MEMORY.md (read-only)
  bot-wake <name|id>              Fire one heartbeat now (a real model run, costs tokens)
  Names are globally unique, so name or id both work.
  Deleting/editing a bot and writing its memory are NOT exposed; do that in the UI.

Global options:
  --api <baseUrl>   override detected API base (default: $QUICKFORGE_API_BASE or probe)
  --pretty          pretty-print JSON
  --help            this text

Identity comes from QUICKFORGE_SESSION_ID / QUICKFORGE_PROJECT_ID, which the
run_command tool injects for every child process. Run "whoami" first.`

export function summarizeSession(session) {
  return {
    sessionId: session.sessionId,
    title: session.title ?? null,
    status: session.status ?? null,
    isStreaming: session.isStreaming ?? null,
    scope: session.scope ?? null,
    projectId: session.projectId ?? null,
    messageCount: session.messageCount ?? null,
    lastModified: session.lastModified ?? null,
  }
}

export function summarizeProject(project, activeProjectId) {
  const summary = {
    id: project?.id ?? null,
    name: project?.name ?? null,
    path: project?.path ?? null,
  }
  if (project?.kind != null) summary.kind = project.kind
  summary.active = project?.id === activeProjectId
  return summary
}

export function summarizeOpenedProject(project) {
  return {
    id: project?.id ?? null,
    name: project?.name ?? null,
    path: project?.path ?? null,
    active: project?.kind !== 'bot',
  }
}

export function summarizeTask(task) {
  if (!task || typeof task !== 'object') return null
  return {
    id: task.id ?? null,
    title: task.title ?? null,
    status: task.status ?? null,
    scheduleType: task.scheduleType ?? null,
    scheduleRule: task.scheduleRule ?? null,
    nextRunAt: task.nextRunAt ?? null,
    lastRunAt: task.lastRunAt ?? null,
    executionMode: task.executionMode ?? null,
    createdBy: task.createdBy ?? 'user',
    projectId: task.projectId ?? null,
    modelId: task.modelRef?.modelId ?? task.model?.id ?? null,
    thinkingLevel: task.thinkingLevel ?? null,
  }
}

export function summarizeRun(run) {
  return {
    id: run?.id ?? null,
    taskId: run?.taskId ?? null,
    status: run?.status ?? null,
    trigger: run?.trigger ?? null,
    startedAt: run?.startedAt ?? null,
    finishedAt: run?.finishedAt ?? null,
    sessionId: run?.sessionId ?? null,
    error: run?.error ? String(run.error).slice(0, 300) : null,
  }
}

export function summarizeBotListItem(bot) {
  const heartbeat = bot?.heartbeat ?? {}
  return {
    id: bot.id ?? null,
    name: bot.name ?? null,
    busy: bot.busy ?? null,
    status: bot.status ?? null,
    heartbeatEnabled: heartbeat.enabled ?? null,
    alwaysWake: heartbeat.alwaysWake ?? null,
    intervalMinutes: heartbeat.intervalMinutes ?? null,
    nextRunAt: heartbeat.nextRunAt ?? null,
    lastWakeAt: heartbeat.lastWakeAt ?? null,
    lastIdleReason: heartbeat.lastIdleReason ?? null,
    lastError: heartbeat.lastError ?? null,
  }
}

export function summarizeBotDetail(bot, extra = {}) {
  const heartbeat = bot?.heartbeat ?? {}
  return {
    id: bot.id ?? null,
    name: bot.name ?? null,
    sessionId: bot.sessionId ?? null,
    busy: bot.busy ?? null,
    status: bot.status ?? null,
    thinkingLevel: bot.thinkingLevel ?? null,
    accessMode: bot.accessMode ?? null,
    heartbeat: {
      enabled: heartbeat.enabled ?? null,
      intervalMinutes: heartbeat.intervalMinutes ?? null,
      nextRunAt: heartbeat.nextRunAt ?? null,
      lastWakeAt: heartbeat.lastWakeAt ?? null,
      lastIdleReason: heartbeat.lastIdleReason ?? null,
      lastError: heartbeat.lastError ?? null,
    },
    createdAt: bot.createdAt ?? null,
    updatedAt: bot.updatedAt ?? null,
    ...extra,
  }
}

const privateField = /(?:reasoning(?:[-_ ]?content)?|thinking|private[-_ ]?key|stdout|stderr)["']?\s*[:=]/i

const toolEnvelope = /["'](?:role|type)["']\s*:\s*["'](?:tool(?:[_-]?(?:call|use|result|output))?|function[_-]?call(?:_output)?)["']|["'](?:tool[_-]?(?:calls?|results?|outputs?|input)|arguments)["']\s*:/i
const credentialField = /(?:api[-_ ]?key|token|password|passwd|secret|authorization|cookie|密码|密钥)["']?\s*[:=]/i

export function sensitiveText(text) {
  return privateField.test(text) || toolEnvelope.test(text) || credentialField.test(text)
    || /<\/?(?:think(?:ing)?|analysis|reasoning|tool_call|tool_result|task-notification)\b|data:[^\s,]*;base64,|-----BEGIN [^-]*PRIVATE KEY|\b(?:bearer|basic)\s+\S|\b(?:sk-|gh[pousr]_|github_pat_|AKIA)[\w-]{6,}|:\/\/[^/\s]+@|\beyJ[\w-]+\.[\w-]+\.|(?:stdout|stderr) preview:/i.test(text)
}

export function hasToolCall(message) {
  const parts = Array.isArray(message?.content) ? message.content : [message?.content]
  return parts.some((part) => ['toolCall', 'tool_use', 'tool_call'].includes(part?.type))
}

/** Only visible user/assistant text is eligible; never stringify arbitrary parts or tool output. */
export function messageDisplay(message, maxChars) {
  const summary = (type, visible = false) => ({ chars: null, preview: `[${type}]`.slice(0, maxChars), visible })
  if (message?.details?.quickforgeBackgroundCommand || ['toolResult', 'tool'].includes(message?.role)) return summary('tool result')
  if (!['user', 'user-with-attachments', 'assistant'].includes(message?.role)) return summary('non-text')
  if (message.stopReason === 'error' || message.errorMessage) return summary('error')
  const content = message.content
  const parts = Array.isArray(content) ? content : [content]
  const text = typeof content === 'string' ? content : parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text).join('')
  if (text.trim()) {
    const publicText = text.replace(/<(think(?:ing)?|analysis|reasoning|tool_call|tool_result|task-notification)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '').trim()
    if (!publicText) return summary('non-text')
    if (sensitiveText(text)) {
      const prefix = publicText.split(credentialField, 1)[0]
      const visible = !privateField.test(publicText) && !toolEnvelope.test(publicText)
        && !sensitiveText(prefix) && !/^[{[]/.test(prefix) && /[\p{L}\p{N}]/u.test(prefix)
      return summary('redacted', visible)
    }
    return { chars: text.length, preview: text.slice(0, maxChars), visible: true }
  }
  if (hasToolCall(message)) return summary('tool call')
  if (parts.some((p) => p?.type === 'image') || message.attachments?.some?.((p) => p?.type === 'image')) return summary('image', true)
  if (message.attachments?.length || parts.some((p) => p && typeof p === 'object' && p.type !== 'text')) return summary('non-text')
  return { chars: 0, preview: '[empty]', visible: false }
}

export function messagePreview(message, maxChars) {
  const { chars, preview } = messageDisplay(message, maxChars)
  return { chars, preview }
}
