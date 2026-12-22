import { spawn, spawnSync } from 'node:child_process'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const CLI = 'skills/quickforge-api/scripts/qf-api.mjs'
const DEAD_API = ['--api', 'http://127.0.0.1:9']
const VALIDATION_HINT = /Unknown command|missing --|needs a|needs one of|needs text|needs <|positive integer|comma-separated|must be/

function runCli(argv) {
  const run = spawnSync(process.execPath, [CLI, ...DEAD_API, ...argv], { encoding: 'utf8', timeout: 20_000 })
  return { status: run.status, stdout: run.stdout ?? '', stderr: run.stderr ?? '' }
}

// 进程内起 stub 时不能用 spawnSync：它会卡住事件循环，stub 永远回不了话。
// 所以这里异步 spawn，把 stdout/stderr 收齐、等退出码。
function runCliAsync(argv, apiBase, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, '--api', apiBase, ...argv], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`qf-api CLI 超时未退出：${JSON.stringify(argv)}`))
    }, 20_000)
    child.on('error', (error) => { clearTimeout(timer); reject(error) })
    child.on('close', (status) => { clearTimeout(timer); resolve({ status, stdout, stderr }) })
  })
}

// 临时 HTTP stub 当 --api：只回答 POST /api/project/path，返回给定项目。
// 全程不碰真实 QuickForge API，也不切换任何真实项目。
async function startProjectPathStub(project) {
  const requests = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      let parsed
      try { parsed = body ? JSON.parse(body) : null } catch { parsed = body }
      requests.push({ method: req.method, url: req.url, body: parsed })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ project, projects: [project] }))
    })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address()
  return {
    apiBase: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => {
      server.closeAllConnections()
      server.close(resolve)
    }),
  }
}

const rejected = [
  ['未知命令', ['foo']],
  ['show 缺 sessionId', ['show']],
  ['messages 缺 sessionId', ['messages']],
  ['title 缺文本', ['title']],
  ['model 缺值', ['model']],
  ['thinking 缺值', ['thinking']],
  ['thinking 非法值', ['thinking', 'bogus']],
  ['goal 缺 action', ['goal']],
  ['goal 非法 action', ['goal', 'bogus']],
  ['task-add 全缺', ['task-add']],
  ['weekly --days 含非数字', ['task-add', '--title', 't', '--instruction', 'i', '--schedule', 'weekly', '--time', '09:00', '--days', '1,x']],
  ['monthly --day 99', ['task-add', '--title', 't', '--instruction', 'i', '--schedule', 'monthly', '--time', '09:00', '--day', '99']],
  ['interval --every 0', ['task-add', '--title', 't', '--instruction', 'i', '--schedule', 'interval', '--every', '0']],
  ['once 缺 --at', ['task-add', '--title', 't', '--instruction', 'i', '--schedule', 'once']],
  ['--schedule 非法', ['task-add', '--title', 't', '--instruction', 'i', '--schedule', 'hourly']],
  ['cron 缺 --cron', ['task-add', '--title', 't', '--instruction', 'i', '--schedule', 'cron']],
  ['task-delete 缺 taskId', ['task-delete']],
  ['bot 缺参数', ['bot']],
  ['project-create 缺 --name', ['project-create']],
  ['project-open 缺 --path', ['project-open']],
  ['bot-memory 缺参数', ['bot-memory']],
  ['prompt 缺参数', ['prompt']],
  ['abort 缺 sessionId', ['abort']],
  // spawn 不在此列：--title 是可选的（默认 "Sub session"），缺它不算参数错误——它本来就该发请求。
]

describe('qf-api CLI：参数校验先于请求', () => {
  it.each(rejected)('%s → 本地拒绝，不打 API', (_label, argv) => {
    const { status, stderr } = runCli(argv)
    expect(status).toBe(1)
    expect(stderr.startsWith('qf-api: ')).toBe(true)
    expect(stderr).not.toContain('fetch failed')
    expect(stderr).toMatch(VALIDATION_HINT)
  })

  it('永远不把 JS 内部错误漏到 stderr', () => {
    for (const [, argv] of rejected) {
      const { stderr } = runCli(argv)
      expect(stderr).not.toMatch(/^\s+at\s/m)
      expect(stderr).not.toMatch(/TypeError|Cannot read propert|is not a function/)
    }
  }, 30_000)
})

describe('qf-api CLI：帮助与网络失败', () => {
  it('无参数与 --help 都打印帮助并退出 0', () => {
    for (const argv of [[], ['--help'], ['help']]) {
      const { status, stdout } = runCli(argv)
      expect(status).toBe(0)
      expect(stdout).toContain('QuickForge local API client')
    }
  })

  it('API 打不通时给一行可读错误并退出 1', () => {
    for (const argv of [['whoami'], ['agents'], ['sessions']]) {
      const { status, stderr } = runCli(argv)
      expect(status).toBe(1)
      expect(stderr.startsWith('qf-api: ')).toBe(true)
      expect(stderr.trim().split('\n')).toHaveLength(1)
    }
  }, 30_000)
})

describe('qf-api CLI：子会话交付', () => {
  it('0558 spawn: invalid argv cannot create or dispatch; valid argv binds once', async () => {
    const model = (modelId) => ({ version: 1, source: 'custom', providerId: 'demo', modelId })
    const chosen = JSON.stringify(model('chosen'))
    const posts = []
    const server = http.createServer(async (req, res) => {
      let raw = ''
      for await (const chunk of req) raw += chunk
      if (req.method === 'POST') posts.push({ url: req.url, body: JSON.parse(raw) })
      if (req.url === '/api/models/catalog') return res.end(JSON.stringify({ models: ['parent', 'chosen'].map((id) => ({ quickforgeModelRef: model(id) })) }))
      if (req.url.endsWith('/state')) return res.end(JSON.stringify({ modelRef: model('parent'), thinkingLevel: 'high' }))
      res.end('{}')
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const api = `http://127.0.0.1:${server.address().port}`
      const message = '保留正文 --model bad --thinking=bad 和空格'
      const run = (flags) => runCliAsync(['spawn', '--message', message, '--project', 'work', ...flags], api, { QUICKFORGE_SESSION_ID: 'parent' })
      const low = ['--thinking', 'low']
      const repeatedThinking = [
        ['bad', ['--thinking', 'bad']], ['empty', ['--thinking', '']], ['missing', ['--thinking']],
      ].flatMap(([name, invalid]) => [
        [`${name} thinking first`, [...invalid, ...low]],
        [`${name} thinking last`, [...low, ...invalid]],
        [`${name} thinking middle`, ['--thinking', 'off', ...invalid, ...low]],
      ])
      for (const [name, flags] of [
        ...repeatedThinking,
        ['bad first', ['--model', 'bad', '--model', chosen]], ['missing first', ['--model', '--model', chosen]],
        ['hidden first', ['--model', JSON.stringify(model('hidden')), '--model', chosen]],
        ['missing level', ['--thinking']], ['equals level', ['--thinking=bad']], ['empty level', ['--thinking', '']],
        ['invalid level', ['--thinking', 'bad']], ['invalid model', ['--model', 'bad']], ['equals model', ['--model=bad']],
      ]) {
        const { status } = await run(flags)
        const writes = posts.splice(0)
        const prompts = writes.filter(({ url }) => url.endsWith('/prompt')).length
        expect.soft([status, writes.length - prompts, prompts], name).toEqual([1, 0, 0])
      }
      for (const [flags, modelId, thinkingLevel, accessMode] of [
        [[], 'parent', 'high', 'full-access'],
        [['--other', 'value'], 'parent', 'high', 'full-access'],
        [['--thinking', 'off', ...low], 'parent', 'low', 'full-access'],
        [['--model', chosen, '--thinking', 'low', '--access-mode', 'default'], 'chosen', 'low', 'default'],
      ]) {
        expect((await run(flags)).status).toBe(0)
        const writes = posts.splice(0)
        expect(writes).toHaveLength(2)
        expect(writes[0].url).toMatch(/^\/api\/agents\/[^/]+$/)
        expect(writes[0].body).toMatchObject({ scope: 'project', projectId: 'work', modelRef: model(modelId), thinkingLevel, accessMode })
        expect(writes[1]).toEqual({ url: `${writes[0].url}/prompt`, body: { message } })
      }
    } finally {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    }
  }, 30_000)

  it('second review: explicit access mode never falls through to a wider permission', async () => {
    const stub = await startProjectPathStub({})
    try {
      const argv = ['spawn', '--message', 'go', '--project', 'work']
      for (const flags of [
        ['--access-mode'], ['--access-mode', ''], ['--access-mode', 'invalid'],
        ['--access-mode=default'], ['--access-mode=full-access'], ['--access-mode='],
        ['--access-mode', 'default', '--access-mode', 'full-access'], ['--access-mode', '--thinking', 'off'],
        ['--access-mode', 'default', 'full-access'], ['--accessMode', 'default'], ['--', '--access-mode', 'default'],
      ]) {
        const result = await runCliAsync([...argv, ...flags], stub.apiBase)
        const writes = stub.requests.splice(0).filter((request) => request.method === 'POST')
        expect.soft(writes.length, flags.join(' ')).toBe(0)
        expect.soft(result.status, flags.join(' ')).toBe(1)
      }
      for (const mode of ['default', 'full-access']) {
        const result = await runCliAsync([...argv, '--access-mode', mode], stub.apiBase)
        const writes = stub.requests.splice(0).filter((request) => request.method === 'POST')
        expect(result.status).toBe(0)
        expect(writes).toHaveLength(2)
        expect(writes[0].body).toMatchObject({ accessMode: mode, scope: 'project', projectId: 'work' })
        expect(writes[1].url).toBe(`${writes[0].url}/prompt`)
      }
    } finally {
      await stub.close()
    }
  }, 30_000)

  it('单个 JSON argv 经 HTTP 发对象，prompt 429 留 id，result 只走 GET', async () => {
    const modelRef = { version: 1, source: 'custom', providerId: 'demo', modelId: 'chosen' }
    const posts = []
    const server = http.createServer(async (req, res) => {
      let raw = ''
      for await (const chunk of req) raw += chunk
      if (req.method === 'POST') posts.push({ url: req.url, body: JSON.parse(raw) })
      if (req.url === '/api/models/catalog') return res.end(JSON.stringify({ models: [{ quickforgeModelRef: modelRef }] }))
      if (req.url.endsWith('/prompt')) {
        res.writeHead(429)
        return res.end(JSON.stringify({ error: 'PRIVATE' }))
      }
      if (req.method === 'POST') return res.end(JSON.stringify({ sessionId: req.url.split('/').at(-1) }))
      if (req.url === '/api/sessions/child/view?tail=32') return res.end(JSON.stringify({
        sessionId: 'child', status: 'idle', messages: [{ role: 'user', content: 'go' }, { role: 'assistant', content: 'ok', stopReason: 'stop' }],
      }))
      res.writeHead(403)
      res.end('{}')
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const api = `http://127.0.0.1:${server.address().port}`
      const spawn = await runCliAsync(['spawn', '--model', JSON.stringify(modelRef), '--thinking', 'off', '--message', 'go'], api)
      expect(spawn.status).toBe(1)
      expect(posts).toHaveLength(2)
      expect(posts[0].body.modelRef).toEqual(modelRef)
      expect(posts[1].url).toBe(`${posts[0].url}/prompt`)
      expect(spawn.stderr).toContain(posts[0].url.split('/').at(-1))
      expect(spawn.stderr).toContain('rate_limited')
      expect(spawn.stderr).not.toContain('PRIVATE')
      const read = await runCliAsync(['result', 'child'], api)
      expect(read.status).toBe(0)
      expect(JSON.parse(read.stdout)).toMatchObject({ outcome: 'completed', summary: 'ok' })
      expect(posts).toHaveLength(2)
    } finally {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    }
  })
})

describe('qf-api CLI：project-open 如实回报项目是否真的被激活', () => {
  it('kind=bot 的目录 → project.active=false、activeProjectChanged=false', async () => {
    const botProject = {
      id: 'bot-project-1',
      name: 'bot-alpha',
      path: path.join(os.tmpdir(), 'qf-api-stub-bot-alpha'),
      kind: 'bot',
    }
    const stub = await startProjectPathStub(botProject)
    try {
      const { status, stdout, stderr } = await runCliAsync(['project-open', '--path', botProject.path], stub.apiBase)
      expect(stderr).toBe('')
      expect(status).toBe(0)
      const payload = JSON.parse(stdout)
      expect(payload.project).toEqual({
        id: botProject.id,
        name: botProject.name,
        path: botProject.path,
        active: false,
      })
      expect(payload.activeProjectChanged).toBe(false)
      expect(stub.requests).toEqual([{ method: 'POST', url: '/api/project/path', body: { path: botProject.path } }])
    } finally {
      await stub.close()
    }
  }, 30_000)

  it('普通项目 → project.active=true、activeProjectChanged=true', async () => {
    const project = {
      id: 'project-1',
      name: 'real-project',
      path: path.join(os.tmpdir(), 'qf-api-stub-real-project'),
    }
    const stub = await startProjectPathStub(project)
    try {
      const { status, stdout, stderr } = await runCliAsync(['project-open', '--path', project.path], stub.apiBase)
      expect(stderr).toBe('')
      expect(status).toBe(0)
      const payload = JSON.parse(stdout)
      expect(payload.project).toEqual({
        id: project.id,
        name: project.name,
        path: project.path,
        active: true,
      })
      expect(payload.activeProjectChanged).toBe(true)
      expect(stub.requests).toEqual([{ method: 'POST', url: '/api/project/path', body: { path: project.path } }])
    } finally {
      await stub.close()
    }
  }, 30_000)
})
