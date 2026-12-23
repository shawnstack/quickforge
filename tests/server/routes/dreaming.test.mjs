import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeSqliteStorage, initializeSqliteStorage } from '../../../server/sqlite/database.mjs'
import { handleDreamingApi } from '../../../server/routes/dreaming.mjs'
import { createDreamingRepository } from '../../../server/sqlite/dreaming-repository.mjs'
import { createExperienceUsageRepository } from '../../../server/sqlite/experience-usage-repository.mjs'
import { normalizeDreamingSettings } from '../../../server/dreaming/settings.mjs'

const settingsState = { current: normalizeDreamingSettings(null) }
vi.mock('../../../server/dreaming/settings.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    readDreamingSettings: async () => settingsState.current,
    saveDreamingSettings: async (patch) => {
      settingsState.current = actual.normalizeDreamingSettings({ ...settingsState.current, ...patch })
      return settingsState.current
    },
  }
})

vi.mock('../../../server/global-memory.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    isGlobalMemoryEnabled: async () => true,
    readGlobalMemory: async () => ({ file: 'MEMORY.md', markdown: '# 交互习惯\n' }),
  }
})

vi.mock('../../../server/working-memory.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    isWorkingMemoryEnabled: async () => true,
  }
})

const experiencesState = { entries: [], index: '' }
vi.mock('../../../server/experiences.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    listExperiences: async (options = {}) => (options?.dataDir ? actual.listExperiences(options) : experiencesState.entries),
    queryExperiences: async (options = {}, queryOptions = {}) => {
      if (options?.dataDir) return actual.queryExperiences(options, queryOptions)
      const q = String(queryOptions.query ?? '').trim().toLowerCase()
      const filtered = q
        ? experiencesState.entries.filter((entry) => (
            `${entry.title || ''} ${entry.description || ''} ${entry.whenToUse || ''}`.toLowerCase().includes(q)
          ))
        : experiencesState.entries
      const offset = Math.max(0, Number(queryOptions.offset) || 0)
      const limit = Number.isFinite(queryOptions.limit) ? Math.max(1, Number(queryOptions.limit)) : 20
      const notes = filtered.slice(offset, offset + limit)
      return { notes, total: filtered.length, offset, limit, truncated: offset + notes.length < filtered.length }
    },
    readExperienceIndex: async (options = {}) => (
      options?.dataDir
        ? actual.readExperienceIndex(options)
        : {
            markdown: experiencesState.index,
            entries: experiencesState.entries,
            changed: false,
            file: '/tmp/index.md',
          }
    ),
    listArchivedExperiences: async (options = {}) => (options?.dataDir ? actual.listArchivedExperiences(options) : []),
  }
})

let directory
let storage

function request(method, body) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = method
  req.headers = {}
  return req
}

function response() {
  return {
    status: 0,
    body: '',
    setHeader() {},
    writeHead(status) { this.status = status },
    end(chunk = '') { this.body = String(chunk) },
  }
}

async function call(method, pathname, body, options) {
  const res = response()
  await handleDreamingApi(request(method, body), res, new URL(`http://localhost${pathname}`), options)
  return { status: res.status, json: JSON.parse(res.body) }
}

beforeEach(async () => {
  settingsState.current = normalizeDreamingSettings(undefined)
  experiencesState.entries = []
  experiencesState.index = ''
  directory = await mkdtemp(path.join(os.tmpdir(), 'qf-dreaming-routes-'))
  storage = await initializeSqliteStorage({ dataDir: directory, databasePath: path.join(directory, 'quickforge.sqlite3') })
})

afterEach(async () => {
  await closeSqliteStorage()
  await rm(directory, { recursive: true, force: true })
})

describe('GET /api/dreaming', () => {
  it('reports the experience library and the generated index', async () => {
    experiencesState.entries = [
      { name: '构建失败先清 dist.md', title: '构建失败先清 dist', whenToUse: '构建报错时', candidateSkill: true, chars: 90, updatedAt: 1 },
      { name: '改配置前先备份.md', title: '改配置前先备份', whenToUse: '', candidateSkill: false, chars: 60, updatedAt: 2 },
    ]
    experiencesState.index = '# 经验库索引\n\n- ★ 构建失败先清 dist —— 构建报错时\n'
    const { status, json } = await call('GET', '/api/dreaming')
    expect(status).toBe(200)
    expect(json.counts).toMatchObject({ experiences: 2, candidateSkills: 1 })
    expect(json.experienceIndex).toContain('★ 构建失败先清 dist')
    expect(json.manual).toContain('交互习惯')
    expect(json.settings).toMatchObject({ enabled: true, executeTime: '03:00', allowSensitive: true })
  })

  it('defaults a missing switch on without changing other settings or accepting malformed switches', () => {
    expect(normalizeDreamingSettings({ executeTime: '04:15', allowSensitive: false })).toMatchObject({
      enabled: true, executeTime: '04:15', allowSensitive: false,
    })
    expect(normalizeDreamingSettings({ enabled: 'true' }).enabled).toBe(false)
  })

  it('does not carry the removed pruning knobs', async () => {
    const { json } = await call('GET', '/api/dreaming')
    expect(json.settings).not.toHaveProperty('pruneStaleNotes')
    expect(json.settings).not.toHaveProperty('pruneUnusedDays')
    expect(json.settings).not.toHaveProperty('pruneMaxRecalls')
    expect(json.settings).not.toHaveProperty('pruneMinNotes')
  })
})

describe('PUT /api/dreaming/settings', () => {
  it('schedules the next run when dreaming is turned on', async () => {
    settingsState.current = normalizeDreamingSettings({ enabled: false })
    const { json } = await call('PUT', '/api/dreaming/settings', { enabled: true })
    expect(json.enabled).toBe(true)
    expect(json.nextRunAt).toBeGreaterThan(Date.now())
  })

  it('drops the schedule when dreaming is turned off', async () => {
    settingsState.current = normalizeDreamingSettings({ enabled: true, nextRunAt: Date.now() + 60_000 })
    const { json } = await call('PUT', '/api/dreaming/settings', { enabled: false })
    expect(json).toMatchObject({ enabled: false, nextRunAt: null })
    const updated = await call('PUT', '/api/dreaming/settings', { executeTime: '05:30' })
    expect(updated.json).toMatchObject({ enabled: false, nextRunAt: null, executeTime: '05:30' })
  })

  it('ignores pruning fields an older client might still send', async () => {
    const { json } = await call('PUT', '/api/dreaming/settings', { pruneStaleNotes: true, pruneUnusedDays: 3 })
    expect(json).not.toHaveProperty('pruneStaleNotes')
    expect(json).not.toHaveProperty('pruneUnusedDays')
  })
})

describe('GET /api/dreaming/experiences', () => {
  it('lists experiences with their generated index', async () => {
    experiencesState.entries = [
      { name: '一.md', title: '一', whenToUse: '某天', candidateSkill: false, chars: 10, updatedAt: 1 },
    ]
    experiencesState.index = '# 经验库索引\n\n- 一 —— 某天\n'
    const { status, json } = await call('GET', '/api/dreaming/experiences')
    expect(status).toBe(200)
    expect(json.experiences).toHaveLength(1)
    expect(json.index).toContain('- 一 —— 某天')
    expect(json.archived).toBe(0)
    expect(json.experiences[0]).toMatchObject({ readCount: 0, lastReadAt: null })
  })

  it('reports how often each experience was opened and when', async () => {
    experiencesState.entries = [
      { name: '一.md', title: '一', whenToUse: '某天', candidateSkill: false, chars: 10, updatedAt: 1 },
      { name: '二.md', title: '二', whenToUse: '另一天', candidateSkill: false, chars: 10, updatedAt: 2 },
    ]
    const repository = createExperienceUsageRepository()
    repository.recordRead('一.md', 1_700_000_000_000)
    repository.recordRead('一.md', 1_700_000_100_000)

    const { json } = await call('GET', '/api/dreaming/experiences')
    expect(json.experiences.find((entry) => entry.name === '一.md'))
      .toMatchObject({ readCount: 2, lastReadAt: 1_700_000_100_000 })
    expect(json.experiences.find((entry) => entry.name === '二.md'))
      .toMatchObject({ readCount: 0, lastReadAt: null })
  })

  it('paginates and searches beyond the legacy 200-item cap on real disk files and reports full overview count', async () => {
    const dir = path.join(directory, 'memory', 'experiences')
    await mkdir(dir, { recursive: true })
    await Promise.all(
      Array.from({ length: 215 }, (_, index) => {
        const label = index < 25 ? `热点经验${String(index).padStart(3, '0')}` : `普通经验${String(index).padStart(3, '0')}`
        return writeFile(
          path.join(dir, `${label}.md`),
          `---\ntitle: ${label}\ndescription: 描述 ${label}\ngeneral: true\ncandidate_skill: false\n---\n\n- 怎么做：步骤 ${index}\n`,
          'utf8',
        )
      }),
    )

    const overviewRes = await call('GET', '/api/dreaming', undefined, { dataDir: directory })
    expect(overviewRes.status).toBe(200)
    expect(overviewRes.json.counts.experiences).toBe(215)

    const page1 = await call('GET', '/api/dreaming/experiences?page=1&pageSize=20', undefined, { dataDir: directory })
    expect(page1.json).toMatchObject({ page: 1, pageSize: 20, total: 215 })
    expect(page1.json.experiences).toHaveLength(20)

    const tailPage = await call('GET', '/api/dreaming/experiences?page=11&pageSize=20', undefined, { dataDir: directory })
    expect(tailPage.json).toMatchObject({ page: 11, pageSize: 20, total: 215 })
    expect(tailPage.json.experiences).toHaveLength(15)

    const clamped = await call('GET', '/api/dreaming/experiences?page=99&pageSize=20', undefined, { dataDir: directory })
    expect(clamped.json).toMatchObject({ page: 11, pageSize: 20, total: 215 })
    expect(clamped.json.experiences).toHaveLength(15)

    const searched = await call('GET', '/api/dreaming/experiences?page=2&pageSize=20&query=%E7%83%AD%E7%82%B9%E7%BB%8F%E9%AA%8C', undefined, { dataDir: directory })
    expect(searched.json).toMatchObject({ page: 2, pageSize: 20, total: 25 })
    expect(searched.json.experiences).toHaveLength(5)
  })
})

describe('removed endpoints', () => {
  it('no longer exposes the note list or single-note deletion', async () => {
    await expect(call('GET', '/api/dreaming/notes')).rejects.toMatchObject({ statusCode: 404 })
    await expect(call('DELETE', '/api/dreaming/notes/abc')).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('experience library open actions', () => {
  const experienceDir = () => path.join(directory, 'memory', 'experiences')

  it('reveals one experience file in the file manager', async () => {
    await mkdir(experienceDir(), { recursive: true })
    const file = path.join(experienceDir(), '构建 9 秒.md')
    await writeFile(file, '# 构建 9 秒\n', 'utf8')
    const opened = []
    const { status, json } = await call('POST', '/api/dreaming/experiences/open', { name: '构建 9 秒' }, {
      dataDir: directory,
      openPath: async (target) => { opened.push(target) },
    })

    expect(status).toBe(200)
    expect(json).toEqual({ ok: true, name: '构建 9 秒.md' })
    expect(opened).toEqual([file])
  })

  it('reveals an existing experience whose filename exceeds the 60-character write limit', async () => {
    await mkdir(experienceDir(), { recursive: true })
    const longName = 'compact 排了没见 percent 降，先读 context 的 isCompacted 与 breakdown，percent 算的是计费输入不是消息历史.md'
    const file = path.join(experienceDir(), longName)
    await writeFile(file, '# long experience\n', 'utf8')
    const opened = []
    const { status, json } = await call('POST', '/api/dreaming/experiences/open', { name: longName }, {
      dataDir: directory,
      openPath: async (target) => { opened.push(target) },
    })

    expect(status).toBe(200)
    expect(json).toEqual({ ok: true, name: longName })
    expect(opened).toEqual([file])
  })

  it('rejects remote experience open requests with 403', async () => {
    await mkdir(experienceDir(), { recursive: true })
    const file = path.join(experienceDir(), '构建 9 秒.md')
    await writeFile(file, '# 构建 9 秒\n', 'utf8')
    const opened = []
    await expect(call('POST', '/api/dreaming/experiences/open', { name: '构建 9 秒.md' }, {
      dataDir: directory,
      requestContext: { isLocalRequest: false },
      openPath: async (target) => { opened.push(target) },
    })).rejects.toMatchObject({ statusCode: 403 })
    await expect(call('POST', '/api/dreaming/experiences/open-folder', undefined, {
      dataDir: directory,
      requestContext: { isLocalRequest: false },
      openPath: async (target) => { opened.push(target) },
    })).rejects.toMatchObject({ statusCode: 403 })
    expect(opened).toEqual([])
  })

  it('refuses a name that escapes the folder', async () => {
    let opened = 0
    await expect(call('POST', '/api/dreaming/experiences/open', { name: '../MEMORY.md' }, {
      dataDir: directory,
      openPath: async () => { opened += 1 },
    })).rejects.toThrow('cannot contain')
    expect(opened).toBe(0)
  })

  it('refuses to open an experience that does not exist', async () => {
    let opened = 0
    await expect(call('POST', '/api/dreaming/experiences/open', { name: '不存在' }, {
      dataDir: directory,
      openPath: async () => { opened += 1 },
    })).rejects.toThrow('does not exist')
    expect(opened).toBe(0)
  })

  it('requires a name', async () => {
    await expect(call('POST', '/api/dreaming/experiences/open', {}, {
      dataDir: directory,
      openPath: async () => undefined,
    })).rejects.toThrow('Experience name is required.')
  })

  it('opens the folder itself, creating it on a fresh install', async () => {
    const opened = []
    const { status, json } = await call('POST', '/api/dreaming/experiences/open-folder', undefined, {
      dataDir: directory,
      openPath: async (target) => { opened.push(target) },
    })

    expect(status).toBe(200)
    expect(json.ok).toBe(true)
    expect(opened).toEqual([experienceDir()])
    await expect(stat(experienceDir())).resolves.toBeDefined()
  })
})

describe('POST /api/dreaming/run', () => {
  it('refuses to run while dreaming is disabled', async () => {
    settingsState.current = normalizeDreamingSettings({ enabled: false })
    await expect(call('POST', '/api/dreaming/run')).rejects.toMatchObject({ statusCode: 403 })
  })

  it('reports a skip when the window has no sessions', async () => {
    createDreamingRepository(storage)
    const { status, json } = await call('POST', '/api/dreaming/run')
    expect(status).toBe(200)
    expect(json).toMatchObject({ skipped: true, reason: 'no_sessions' })
  })
})
