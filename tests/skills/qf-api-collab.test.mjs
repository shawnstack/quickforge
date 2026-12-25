import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseArgs } from '../../skills/quickforge-api/scripts/lib/client.mjs'
import { commandMessages, commandResult, commandShow, commandSpawn, commandWait } from '../../skills/quickforge-api/scripts/lib/session-commands.mjs'
import { listModelCatalog, resolveModelBinding } from '../../server/model-catalog.mjs'

vi.mock('../../server/storage.mjs', () => ({ readStore: async () => [{
  id: 'local',
  models: ['global', 'parent', 'chosen', 'hidden'].map((id) => ({
    id, provider: 'demo', api: 'mock', baseUrl: 'https://example.invalid', quickforgeHidden: id === 'hidden',
  })),
}] }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

const ref = (modelId) => ({ version: 1, source: 'custom', providerId: 'local', modelId })
const text = (value) => ({ type: 'text', text: value })
const assistant = (content, stopReason = 'stop') => ({ role: 'assistant', content, stopReason })
const call = { type: 'toolCall', name: 'run_command', arguments: { command: 'PRIVATE' } }
const tool = { role: 'toolResult', toolName: 'run_command', content: [text('PRIVATE')], details: { code: 0, stdout: 'PRIVATE' } }
const user = { role: 'user', content: 'hello', timestamp: 10 }
const messages = [user, assistant([text('首'), { type: 'thinking', thinking: 'PRIVATE' }, text('尾')]),
  assistant([call], 'toolUse'), tool, assistant([{ type: 'image', data: 'PRIVATE' }]), assistant([]),
  assistant(text('单段')), assistant([text('中'.repeat(500))])]

describe('preview', () => {
  it('show: parts, safe types, tail only', async () => {
    const get = vi.fn(async () => ({ messages, messagesAfter: 12, messagesSummary: { count: 20 } }))
    const view = await commandShow({ get }, ['child'], { tail: '8' })
    expect(get.mock.calls).toEqual([['/api/sessions/child/view?tail=8']])
    expect(view).toMatchObject({ messagesAfter: 12, totalMessages: 20 })
    expect(view.messages.map((m) => m.preview)).toEqual(['hello', '首尾', '[tool call]', '[tool result]', '[image]', '[empty]', '单段', '中'.repeat(200)])
    expect(view.messages.at(-1).chars).toBe(500)
  })
  it('messages: structured text and paging', async () => {
    const get = vi.fn(async () => ({ messages, from: 12, total: 20, logVersion: 3 }))
    const page = await commandMessages({ get }, ['child'], { from: '12', limit: '8' })
    expect(get).toHaveBeenCalledWith('/api/agents/child/messages?from=12&limit=8')
    expect(page).toMatchObject({ from: 12, total: 20, logVersion: 3 })
    expect(page.messages[1].preview).toBe('首尾')
    expect(page.messages.at(-1).preview).toHaveLength(400)
    expect(JSON.stringify(page)).not.toContain('PRIVATE')
  })
  it('blocks raw logs, reasoning and credentials before slicing', async () => {
    const samples = [...messages, { ...tool, content: 'PRIVATE' }, assistant('token=PRIVATE'),
      assistant('<think>PRIVATE</think>'), assistant([text('Authorization: Bear'), text('er PRIVATE')]),
      assistant('data:image/png;base64,PRIVATE'), assistant('PRIVATE', 'error'),
      { role: 'user-with-attachments', content: '', attachments: [{ type: 'image', content: 'PRIVATE' }] }]
    for (const command of [commandShow, commandMessages]) {
      const page = await command({ get: async () => ({ messages: samples }) }, ['child'], {})
      expect(JSON.stringify(page)).not.toContain('PRIVATE')
      expect(page.messages.at(-1).preview).toBe('[image]')
    }
  })
})

function fixture(modelRef = ref('parent')) {
  vi.stubEnv('QUICKFORGE_SESSION_ID', 'parent')
  vi.stubEnv('QUICKFORGE_PROJECT_ID', 'work')
  const post = vi.fn(async (path, body) => {
    const binding = await resolveModelBinding(body.modelRef ? body : ref('global'))
    return { sessionId: path.split('/').at(-1), modelRef: binding.modelRef }
  })
  const postWithHeaders = vi.fn(async (path, body, headers) => {
    const result = await post(path, body)
    return { ...result, headers }
  })
  return {
    get: vi.fn(async (path) => {
      if (path === '/api/models/catalog') return { models: await listModelCatalog() }
      if (path === '/api/agents/parent/state') return { modelRef, thinkingLevel: 'high' }
      throw new Error('unexpected GET')
    }),
    post,
    postWithHeaders,
  }
}

const done = assistant([text('done')])
const view = (messages, extra = {}) => ({ sessionId: 'child', projectId: 'work', messages, status: 'idle', finishedAt: 50, ...extra })
const options = { sessionId: 'child', timeout: '1' }

describe('0558 projections', () => {
  const envelope = JSON.stringify({ role: 'toolResult', content: [text('fixture-only')] })
  it.each([
    ['nested', JSON.stringify({ wrapper: { rows: [envelope] } })],
    ['twice', JSON.stringify(envelope)],
    ['no role', JSON.stringify({ toolCallId: 'a', toolName: 'demo', content: 'fixture-only' })],
    ['access pair', 'access_token=fixture-only'],
    ['encoded call', JSON.stringify({ data: JSON.stringify({ type: 'tool_call', arguments: 'fixture-only' }) })],
    ['split wrapper', JSON.stringify({ padding: 'x'.repeat(1250), payload: envelope })],
  ])('%s stays private before truncation', async (_, value) => {
    for (const body of [value, [text(value.slice(0, 8)), text(value.slice(8))]]) {
      const client = { get: async () => view([user, assistant(body)]) }
      const results = [await commandResult(client, ['child'], options), await commandWait(client, options)]
      const pages = [await commandShow(client, ['child'], {}), await commandMessages(client, ['child'], {})]
      expect.soft([...pages, ...results].map((page) => JSON.stringify(page).includes('fixture-only'))).toEqual([false, false, false, false])
      expect.soft(pages.map((page) => page.messages[1].preview === '[redacted]')).toEqual([true, true])
      for (const result of results) {
        expect.soft([result.outcome, result.delivery, result.summary === null]).toEqual(['empty', 'unavailable', true])
      }
    }
  })
  it('does not expose an encoded block between public parts', async () => {
    const block = JSON.stringify({ payload: envelope })
    for (const body of [[text('首'), text(block), text('尾')], [text('首' + block.slice(0, 8)), text(block.slice(8) + '尾')]]) {
      const client = { get: async () => view([user, assistant(body)]) }
      const projections = [await commandShow(client, ['child'], {}), await commandMessages(client, ['child'], {}),
        await commandResult(client, ['child'], options), await commandWait(client, options)]
      expect.soft(projections.map((item) => JSON.stringify(item).includes('fixture-only'))).toEqual([false, false, false, false])
    }
  })
  it('keeps public JSON, multi-part text and limits', async () => {
    const ordinary = JSON.stringify({ type: 'report', toolName: 'guide', content: JSON.stringify({ result: 'ok' }) })
    for (const value of [ordinary, JSON.stringify(ordinary), '正文'.repeat(650)]) {
      const body = [text(value.slice(0, 5)), { type: 'thinking', thinking: 'fixture-only' }, text(value.slice(5))]
      const client = { get: async () => view([user, assistant(body)]) }
      const shown = await commandShow(client, ['child'], {})
      const page = await commandMessages(client, ['child'], {})
      expect(shown.messages[1]).toMatchObject({ preview: value.slice(0, 200), chars: value.length })
      expect(page.messages[1].preview).toBe(value.slice(0, 400))
      for (const result of [await commandResult(client, ['child'], options), await commandWait(client, options)]) {
        expect(result).toMatchObject({ summary: value.slice(0, 1200), summaryTruncated: value.length > 1200, delivery: 'available' })
      }
    }
  })
})

describe('second review', () => {
  it.each([
    ['call', JSON.stringify({ type: 'toolCall', arguments: { value: 'fixture-only' } })],
    ['result', JSON.stringify({ role: 'toolResult', content: [text('fixture-only')] })],
    ['array', JSON.stringify([{ type: 'tool_result', content: 'fixture-only' }])],
    ['tag', '<task-notification>fixture-only</task-notification>'],
    ['credential', 'password=fixture-only'],
    ['credential JSON', JSON.stringify({ password: 'fixture-only' })],
  ])('private-only %s has neither leaked text nor successful delivery', async (_, value) => {
    for (const body of [value, [text(value.slice(0, 8)), text(value.slice(8))]]) {
      const client = { get: async () => view([user, assistant(body)]) }
      const results = [await commandResult(client, ['child'], options), await commandWait(client, options)]
      for (const page of [await commandShow(client, ['child'], {}), await commandMessages(client, ['child'], {}), ...results]) {
        expect.soft(JSON.stringify(page).includes('fixture-only')).toBe(false)
      }
      for (const result of results) {
        expect.soft(result.delivery).toBe('unavailable')
        expect.soft(result.summary === null).toBe(true)
      }
    }
  })
  it('keeps ordinary JSON, public text and protected mixed content distinct', async () => {
    const ordinary = JSON.stringify({ result: 'ok', type: 'report', content: 'body' })
    for (const [body, expected] of [[ordinary, ordinary], ['public answer; password=fixture-only', '[redacted]']]) {
      const client = { get: async () => view([user, assistant(body)]) }
      expect((await commandResult(client, ['child'], options)).summary).toBe(expected)
      expect((await commandWait(client, options)).summary).toBe(expected)
    }
  })
  it('rejects missing and equals-style access flags even at the command boundary', async () => {
    for (const flags of [{ 'access-mode': true }, { 'access-mode=default': true }]) {
      const client = fixture()
      await expect(commandSpawn(client, flags)).rejects.toThrow(/access-mode/)
      expect(client.post).not.toHaveBeenCalled()
    }
  })
})

describe('rework privacy', () => {
  it.each(['reasoning_content', 'private_key', 'stdout', 'stderr'])('blocks embedded %s in every projection', async (field) => {
    const body = JSON.stringify({ nested: { [field]: 'fixture-only' } })
    const client = { get: async () => view([user, assistant([text(body.slice(0, 15)), text(body.slice(15))])]) }
    for (const command of [commandShow, commandMessages, commandResult]) {
      expect.soft(JSON.stringify(await command(client, ['child'], options)).includes('fixture-only')).toBe(false)
    }
    expect(JSON.stringify(await commandWait(client, options))).not.toContain('fixture-only')
  })
})

describe.each(['result', 'wait'])('rework %s', (name) => {
  const notice = { ...user, timestamp: 30, details: { quickforgeBackgroundCommand: { taskId: 'job' } } }
  const confirmation = assistant('later response')
  const delivered = (assistantSeq) => ({ beforeNotice: { userSeq: 0, assistantSeq, status: 'idle', finishedAt: 25 } })
  const failure = { ...assistant([], 'error'), errorMessage: '429' }
  const intermediate = assistant([text('in progress'), call], 'toolUse')
  const read = (snapshot, turn = '0:10') => {
    const client = { get: async (path) => {
      expect(path).toMatch(/^\/api\/sessions\/child\/view\?tail=/)
      return structuredClone(snapshot)
    } }
    const args = { ...options, turn }
    return name === 'result' ? commandResult(client, ['child'], args) : commandWait(client, args)
  }

  it.each([
    ['error', 'failed', 'generation_error', null],
    ['aborted', 'cancelled', 'cancelled', false],
  ])('terminal B: tool tail with %s keeps only the original evidence', async (status, outcome, type, retryable) => {
    const base = [user, intermediate, { ...tool, details: { code: 7 } }]
    const expected = { outcome, error: { type, retryable }, delivery: 'unavailable', summary: null, terminal: true,
      verification: [{ seq: 2, exitCode: 7 }], artifacts: [] }
    expect(await read(view(base, { status }))).toMatchObject(expected)
    const beforeNotice = { userSeq: 0, endSeq: 2, status, finishedAt: null }
    for (const tail of [[notice], [notice, confirmation], [notice, intermediate, tool, confirmation, notice, confirmation]]) {
      expect.soft(await read(view([...base, ...tail], { beforeNotice }))).toMatchObject(expected)
    }
    const explicit = { ...assistant([call], status), errorMessage: 'PRIVATE' }
    expect(await read(view([...base, explicit, notice, intermediate, tool, confirmation]))).toMatchObject(expected)
  })
  it('terminal B: stale failure and retry evidence cannot cross into a new user turn', async () => {
    const base = [user, done, notice, confirmation, { ...user, timestamp: 50 }]
    const stale = { status: 'error', errorMessage: 'PRIVATE 429', startedAt: 31, finishedAt: 45 }
    expect(await read(view(base, stale), '4:50')).toMatchObject({ outcome: 'unknown', error: null, summary: null })
  })
  it('terminal B: a session-only rate limit survives a later unrelated error', async () => {
    const beforeNotice = { userSeq: 0, assistantSeq: 1, status: 'error', errorType: 'rate_limited', finishedAt: null }
    const result = await read(view([user, done, notice, confirmation], { beforeNotice, status: 'error', errorMessage: 'PRIVATE' }))
    expect(result).toMatchObject({ outcome: 'failed', error: { type: 'rate_limited', retryable: true }, summary: null })
    expect(JSON.stringify(result)).not.toContain('PRIVATE')
  })
  it('terminal B: ambiguous reply after tools is not proof, continued tool work can deliver', async () => {
    const base = [user, intermediate, tool, notice]
    const unknown = { outcome: 'unknown', terminal: null, error: null, summary: null, verification: [{ seq: 2, exitCode: 0 }] }
    expect.soft(await read(view([...base, confirmation]))).toMatchObject(unknown)
    expect.soft(await read(view([...base, confirmation, notice, confirmation], delivered(4)))).toMatchObject(unknown)
    expect.soft(await read(view([...base, failure], { status: 'error', errorMessage: '429' }))).toMatchObject(unknown)
    expect(await read(view([...base, notice, intermediate, tool, done]))).toMatchObject({ outcome: 'completed', summary: 'done',
      verification: [{ seq: 2, exitCode: 0 }, { seq: 6, exitCode: 0 }] })
  })
  it('gap A: no original status is unknown, not a delivery or inferred failure', async () => {
    const base = [user, { ...done, timestamp: 20 }, notice, { ...confirmation, timestamp: 40 }]
    const unknown = { turnId: '0:10', outcome: 'unknown', terminal: null, delivery: 'unavailable', summary: null, error: null }
    expect.soft(await read(view(base))).toMatchObject(unknown)
    expect.soft(await read(view(base, { status: 'error', startedAt: 31 }))).toMatchObject(unknown)
    expect.soft(await read(view([...base, notice, confirmation]))).toMatchObject(unknown)
    expect(await read(view([...base, { ...user, timestamp: 45 }, done]), '4:45')).toMatchObject({ outcome: 'completed', summary: 'done' })
  })
  it.each([['error', 'failed'], ['aborted', 'cancelled']])('gap A: %s finished before the notice is still attributable', async (status, outcome) => {
    const snapshot = view([user, { ...done, timestamp: 20 }, notice, confirmation], { status, finishedAt: 25 })
    expect(await read(snapshot)).toMatchObject({ outcome, terminal: true, delivery: 'unavailable', summary: null })
  })
  it('retains the original delivery across repeated notices, late evidence and replay', async () => {
    const base = [user, intermediate, tool, done]
    const files = { ...tool, toolName: 'present_files', details: { type: 'present_files_result', files: [{ path: 'late.md' }] } }
    const expected = { outcome: 'completed', turnId: '0:10', summary: 'done', verification: [{ seq: 2, exitCode: 0 }], artifacts: [] }
    expect(await read(view(base))).toMatchObject(expected)
    const late = view([...base, notice, confirmation, notice, intermediate, tool, files, assistant('another response')], delivered(3))
    expect(await read(late)).toMatchObject(expected)
    expect(await read(late)).toMatchObject(expected)
  })
  it('keeps completion while the notification reply is still pending', async () => {
    const snapshot = view([user, done, notice], { ...delivered(1), status: 'running', isStreaming: true, finishedAt: null })
    expect(await read(snapshot)).toMatchObject({ outcome: 'completed', summary: 'done', terminal: true })
  })
  it('expands past a running notification window without joining snapshots', async () => {
    const messages = [user, done, ...Array(16).fill([notice, confirmation]).flat()]
    const get = async (path) => {
      const tail = Number(path.split('tail=')[1])
      return view(messages.slice(-tail), { ...delivered(1), messagesAfter: Math.max(0, messages.length - tail), status: 'running', isStreaming: true })
    }
    const args = { ...options, turn: '0:10' }
    const result = name === 'result' ? await commandResult({ get }, ['child'], args) : await commandWait({ get }, args)
    expect(result).toMatchObject({ outcome: 'completed', summary: 'done', turnId: '0:10' })
  })
  it('early notices and tool use do not hide the actual final answer', async () => {
    const base = [user, intermediate, tool, notice, notice, intermediate, tool]
    expect(await read(view(base))).toMatchObject({ outcome: 'unknown', summary: null })
    expect(await read(view([...base, done, notice, confirmation], delivered(base.length)))).toMatchObject({ outcome: 'completed', summary: 'done' })
    expect(await read(view([user, notice, done]))).toMatchObject({ summary: 'done' })
  })
  it.each([[failure, 'failed', 'rate_limited'], [assistant([], 'aborted'), 'cancelled', 'cancelled'],
    [assistant([]), 'empty', 'empty_completion']])('preserves %s before notification', async (end, outcome, type) => {
    expect(await read(view([user, end, notice, confirmation]))).toMatchObject({ outcome, summary: null, error: { type } })
  })
  it('separates private-only output from visible redacted text', async () => {
    const hidden = assistant([text('<think>1 < '), text('2</think>')])
    expect(await read(view([user, hidden]))).toMatchObject({ outcome: 'empty', summary: null, delivery: 'unavailable' })
    expect(await read(view([user, assistant('completed; password=fixture-only')]))).toMatchObject({ outcome: 'completed', summary: '[redacted]' })
  })
  it('new user turn fences old delivery even on timeout and failure', async () => {
    vi.useFakeTimers()
    const next = [user, done, notice, confirmation, { ...user, timestamp: 45 }]
    const active = view(next, { status: 'running', isStreaming: true, finishedAt: null })
    const pending = read(active, '4:45')
    await vi.advanceTimersByTimeAsync(1100)
    expect(await pending).toMatchObject({ outcome: 'running', summary: null, error: null, ...(name === 'wait' ? { timedOut: true } : {}) })
    expect(await read(view([...next, failure]), '4:45')).toMatchObject({ outcome: 'failed', summary: null, error: { type: 'rate_limited' } })
    expect(await read(view([...next, failure]))).toMatchObject({ outcome: 'unknown', summary: null, error: { type: 'turn_mismatch' } })
  })
})

describe('guards', () => {
  it('expanded tail replaces rather than splices stale turn, cap stays explicit', async () => {
    const client = { get: vi.fn().mockResolvedValueOnce(view([...Array(31).fill(tool), done], { messagesAfter: 2 }))
      .mockResolvedValueOnce(view([user, done, { ...user, timestamp: 40 }])) }
    expect(await commandResult(client, ['child'], {})).toMatchObject({ outcome: 'unknown', turnId: '2:40', summary: null, verification: [] })
    expect(client.get.mock.calls.map(([path]) => path)).toEqual(['/api/sessions/child/view?tail=32', '/api/sessions/child/view?tail=64'])
    const long = { get: async () => view([tool, done], { messagesAfter: 3000 }) }
    expect(await commandResult(long, ['child'], {})).toMatchObject({ outcome: 'unknown', historyIncomplete: true, summary: null })
  })
  it('background notification preserves command reference and original turn', async () => {
    const snapshot = view([user, tool, { ...user, timestamp: 30, details: { quickforgeBackgroundCommand: {} } }, done])
    const result = await commandResult({ get: async () => snapshot }, ['child'], {})
    expect(result).toMatchObject({ turnId: '0:10', verification: [{ seq: 1, exitCode: 0 }] })
  })
  it('turn and project fences, no old success', async () => {
    const client = { get: async () => view([user, done]) }
    await expect(commandResult(client, ['child'], { project: 'other' })).rejects.toThrow(/access_denied/)
    expect(await commandResult(client, ['child'], { turn: '1:20' })).toMatchObject({ outcome: 'unknown', error: { type: 'turn_mismatch' }, summary: null })
  })
  it('background command log and credential-like metadata are not previews', async () => {
    const messages = [{ ...user, content: '<task-notification>PRIVATE</task-notification>', details: { quickforgeBackgroundCommand: {} } }]
    const result = await commandShow({ get: async () => view(messages, { title: 'password=PRIVATE', modelRef: { ...ref('parent'), apiKey: 'PRIVATE' } }) }, ['child'], {})
    expect(JSON.stringify(result)).not.toContain('PRIVATE')
  })
  it('a structured failure does not need a provider error string', async () => {
    const last = { ...assistant([], 'error'), errorMessage: { status: 429, message: 'PRIVATE' } }
    const result = await commandResult({ get: async () => view([user, last]) }, ['child'], {})
    expect(result.error).toEqual({ type: 'rate_limited', retryable: true })
    expect(JSON.stringify(result)).not.toContain('PRIVATE')
  })
  it('catalog errors never leak or downgrade explicit model', async () => {
    const client = fixture()
    client.get.mockRejectedValue(Object.assign(new Error('PRIVATE'), { status: 403 }))
    await expect(commandSpawn(client, { model: JSON.stringify(ref('chosen')), thinking: 'off' })).rejects.toThrow(/access_denied/)
    expect(client.post).not.toHaveBeenCalled()
  })
  it('new streaming snapshot settles on next poll, not old tool or idle status', async () => {
    vi.useFakeTimers()
    const get = vi.fn().mockResolvedValueOnce(view([user, tool], { isStreaming: true }))
      .mockResolvedValueOnce(view([user, tool, done]))
    const pending = commandWait({ get }, { ...options, timeout: '3', interval: '1' })
    await vi.advanceTimersByTimeAsync(1100)
    expect(await pending).toMatchObject({ outcome: 'completed', summary: 'done', timedOut: false })
    expect(get).toHaveBeenCalledTimes(2)
  })
})

describe('delivery', () => {
  it('latest turn only, evidence, safe replay', async () => {
    const files = { ...tool, toolName: 'present_files', details: { type: 'present_files_result', files: [
      { path: 'docs/proof.md', description: 'PRIVATE' }, { path: '../PRIVATE' }, { path: '.env' }, { path: 'C:/PRIVATE' },
    ] } }
    const snapshot = view([user, tool, done, { ...user, timestamp: 20 }, tool, files, done], { messagesAfter: 42 })
    const client = { get: vi.fn(async () => snapshot) }
    const first = await commandWait(client, options)
    expect(first).toMatchObject({ sessionId: 'child', turnId: '45:20', outcome: 'completed', terminal: true, delivery: 'available', summary: 'done',
      verification: [{ seq: 46, exitCode: 0 }], artifacts: ['docs/proof.md'], error: null, timedOut: false })
    expect(JSON.stringify(first)).not.toMatch(/PRIVATE|\.env/)
    expect(await commandWait(client, options)).toEqual(first)
    expect(client.get).toHaveBeenCalledTimes(2)
  })
  it.each([
    ['idle without turn', [], {}, 'unknown', null],
    ['unanswered new turn', [user, done, { ...user, timestamp: 100 }], {}, 'unknown', null],
    ['tool use', [user, assistant([call], 'toolUse')], {}, 'unknown', null],
    ['tool result', [user, done, tool], {}, 'unknown', null],
    ['empty stop', [user, assistant([])], {}, 'empty', 'empty_completion'],
    ['stale assistant predates new turn', [user, { ...done, timestamp: 5 }], {}, 'unknown', null],
    ['only private text', [user, assistant('<think>PRIVATE</think>')], {}, 'empty', 'empty_completion'],
    ['only reasoning', [user, assistant([{ type: 'thinking', thinking: 'PRIVATE' }])], {}, 'empty', 'empty_completion'],
    ['idle error', [user, { ...assistant('PRIVATE', 'error'), errorMessage: 'PRIVATE 429' }], {}, 'failed', 'rate_limited'],
    ['session error', [user, done], { status: 'error', errorMessage: 'PRIVATE' }, 'failed', 'generation_error'],
    ['length', [user, assistant('partial', 'length')], {}, 'failed', 'length_limit'],
    ['abort', [user, done], { status: 'aborted' }, 'cancelled', 'cancelled'],
    ['no stop or finish', [user, { role: 'assistant', content: 'old' }], { finishedAt: null }, 'unknown', null],
  ])('%s', async (_, messages, extra, outcome, type) => {
    const result = await commandWait({ get: async () => view(messages, extra) }, options)
    expect(result.outcome).toBe(outcome)
    expect(result.terminal).toBe(outcome === 'unknown' ? null : true)
    expect(result.summary).toBeNull()
    expect(result.error?.type ?? null).toBe(type)
    if (type === 'rate_limited') expect(result.error.retryable).toBe(true)
    expect(JSON.stringify(result)).not.toContain('PRIVATE')
  })
  it('wait timeout is not failure and does not use previous success', async () => {
    vi.useFakeTimers()
    const client = { get: vi.fn(async () => view([user, done], { status: 'running', isStreaming: true, finishedAt: null })) }
    const wait = commandWait(client, options)
    await vi.advanceTimersByTimeAsync(2000)
    expect(await wait).toMatchObject({ outcome: 'running', terminal: false, delivery: 'pending', summary: null, timedOut: true, error: null })
    expect(client.get).toHaveBeenCalledTimes(1)
  })
  it('read denial is sanitized, not a failed child or a fallback request', async () => {
    const get = vi.fn().mockRejectedValue(Object.assign(new Error('PRIVATE'), { status: 403 }))
    await expect(commandWait({ get }, options)).rejects.toThrow(/access_denied/)
    expect(get).toHaveBeenCalledTimes(1)
    expect(get.mock.calls[0][0]).toMatch(/^\/api\/sessions\/child\/view/)
  })
  it('prompt failure keeps session id and sanitized 429, never resends', async () => {
    const client = fixture()
    client.post.mockResolvedValueOnce({}).mockRejectedValueOnce(Object.assign(new Error('PRIVATE'), { status: 429 }))
    const error = await commandSpawn(client, { message: 'start' }).catch((err) => err)
    const childId = client.post.mock.calls[0][0].split('/').at(-1)
    expect(error.message).toContain(childId)
    expect(error.message).not.toContain('PRIVATE')
    expect(error).toMatchObject({ sessionId: childId, type: 'rate_limited', retryable: true })
    expect(client.post).toHaveBeenCalledTimes(2)
  })
})

describe('spawn', () => {
  it('passes the parent session header when creating a project child', async () => {
    const client = fixture()
    await commandSpawn(client, { project: 'other' })
    expect(client.postWithHeaders).toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/agents\//),
      expect.objectContaining({ scope: 'project', projectId: 'other' }),
      { 'x-quickforge-agent-session': 'parent' },
    )
  })

  it('JSON argv resolves through real binding', async () => {
    const client = fixture()
    const { options } = parseArgs(['--model', JSON.stringify(ref('chosen')), '--access-mode', 'default'])
    const result = await commandSpawn(client, options)
    expect(client.post.mock.calls[0][1]).toMatchObject({ modelRef: ref('chosen'), thinkingLevel: 'high', accessMode: 'default' })
    expect(result.modelSource).toBe('flag')
  })
  it('inherits parent over global even with thinking override', async () => {
    const client = fixture()
    const result = await commandSpawn(client, { thinking: 'low', project: 'other' })
    expect(client.post.mock.calls[0][1]).toMatchObject({ modelRef: ref('parent'), scope: 'project', projectId: 'other', thinkingLevel: 'low', accessMode: 'full-access' })
    expect(result.modelSource).toBe('inherited')
  })
  it('legacy provider and id alias', async () => {
    const result = await commandSpawn(fixture(), { model: JSON.stringify({ source: 'legacy-custom', provider: 'demo', id: 'chosen', api: 'mock', baseUrl: 'https://example.invalid/' }) })
    expect(result.modelSource).toBe('flag')
  })
  it('rejects invalid, hidden and missing before create', async () => {
    const client = fixture()
    for (const model of ['bad', true, '', '[]', '{}', JSON.stringify(ref('hidden')), JSON.stringify(ref('missing')), JSON.stringify(ref(123))]) {
      await expect(commandSpawn(client, { model })).rejects.toThrow(/--model/)
      expect(client.post).not.toHaveBeenCalled()
    }
  })
  it('a mismatched create response cannot redirect prompt to the parent', async () => {
    const client = fixture()
    client.post.mockResolvedValue({ sessionId: 'parent' })
    await expect(commandSpawn(client, { message: 'start' })).rejects.toThrow(/session_mismatch/)
    expect(client.post).toHaveBeenCalledTimes(1)
  })
  it('does not ignore malformed equals-style model option', async () => {
    const client = fixture()
    await expect(commandSpawn(client, parseArgs(['--model=bad']).options)).rejects.toThrow(/--model/)
    expect(client.post).not.toHaveBeenCalled()
  })
  it('marks unavailable parent fallback', async () => {
    for (const parent of [null, ref('hidden')]) {
      const client = fixture(parent)
      const result = await commandSpawn(client, {})
      expect(result.modelSource).toBe('fallback')
      expect(result.modelFallbackReason).toBeTruthy()
      expect(client.post.mock.calls[0][1]).not.toHaveProperty('modelRef')
      expect(result.thinkingSource).toBe('inherited')
    }
  })
})
