import { mkdtemp, readFile, rm, stat, utimes, writeFile, mkdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EXPERIENCE_INDEX_FILE_NAME,
  experiencesDir,
  getExperiencesRevision,
  listExperiences,
  readExperienceIndex,
  writeExperience,
} from '../../server/experiences.mjs'
import {
  MAX_RECENT_RECALLS,
  formatLocalDate,
  formatLocalDateTime,
  noteMatchesProject,
  parseRecallMeta,
} from '../../server/note-store.mjs'
import {
  toolListMemoryNotes,
  toolMoveMemoryNote,
  toolReadMemoryNote,
} from '../../server/tools/memory-notes.mjs'
import {
  getWorkingMemoryRevision,
  moveWorkingMemoryNote,
  writeWorkingMemoryNote,
  workingMemoryDir,
} from '../../server/working-memory.mjs'

let directory

vi.mock('../../server/sqlite/experience-usage-repository.mjs', () => ({
  createExperienceUsageRepository: () => ({
    recordRead: () => ({ name: '', readAt: Date.now() }),
    listUsage: () => new Map(),
  }),
}))

beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'qf-memory-notes-recall-'))
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

const options = () => ({ dataDir: directory })

const EXPERIENCE_BODY = (title, when) => `# ${title}

- 何时用：${when}
- 怎么做：看一眼就知道
- 坑：无
- 来源：工作记忆
- 候选技能：否
`

describe('recall timestamp footer and listing metadata', () => {
  it('appends recall timestamps on read for both working memory and experience notes without moving mtime', async () => {
    const t1 = new Date(2026, 11, 1, 9, 12, 4).getTime()
    const t2 = new Date(2026, 11, 11, 10, 23, 49).getTime()
    const fixedEditTime = new Date(2026, 9, 15, 8, 0, 0)

    await writeWorkingMemoryNote(options(), '构建先清 dist', '# 构建先清 dist\n\n删掉 dist 再 build。')
    const workingFile = path.join(workingMemoryDir(options()), '构建先清 dist.md')
    await utimes(workingFile, fixedEditTime, fixedEditTime)

    const first = await toolReadMemoryNote({ scope: 'working', name: '构建先清 dist' }, { ...options(), now: t1 })
    expect(first.content).toContain('<!-- recall-meta')
    expect(first.content).toContain('calls: 1')
    expect(first.content).toContain(`last_recalled: ${formatLocalDateTime(t1)}`)

    const second = await toolReadMemoryNote({ scope: 'working', name: '构建先清 dist' }, { ...options(), now: t2 })
    expect(second.details.recall).toEqual({
      calls: 2,
      lastRecalled: formatLocalDateTime(t2),
      recentRecalls: [formatLocalDateTime(t1), formatLocalDateTime(t2)],
    })
    const diskStat = await stat(workingFile)
    expect(Math.trunc(diskStat.mtimeMs / 1000)).toBe(Math.trunc(fixedEditTime.getTime() / 1000))

    const expName = '经验也记调用时间'
    await writeExperience(options(), expName, EXPERIENCE_BODY(expName, '需要复现时'))
    const expRead = await toolReadMemoryNote({ scope: 'experience', name: expName }, { ...options(), now: t2 })
    expect(expRead.content).toContain(`last_recalled: ${formatLocalDateTime(t2)}`)
    expect(expRead.details.recall).toEqual({
      calls: 1,
      lastRecalled: formatLocalDateTime(t2),
      recentRecalls: [formatLocalDateTime(t2)],
    })
  })

  it('caps recent_recalls to the latest five entries while keeping the total call count', async () => {
    await writeWorkingMemoryNote(options(), '高频笔记', '# 高频笔记\n\n常用结论。')
    const times = Array.from({ length: MAX_RECENT_RECALLS + 2 }, (_, index) => new Date(2026, 11, 1 + index, 12, 0, 0).getTime())
    let latest
    for (const time of times) {
      latest = await toolReadMemoryNote({ scope: 'working', name: '高频笔记' }, { ...options(), now: time })
    }
    expect(latest.details.recall.calls).toBe(MAX_RECENT_RECALLS + 2)
    expect(latest.details.recall.recentRecalls).toEqual(times.slice(-MAX_RECENT_RECALLS).map((time) => formatLocalDateTime(time)))
    expect(latest.details.recall.lastRecalled).toBe(formatLocalDateTime(times.at(-1)))
  })

  it('preserves existing recall metadata when rewriting a note body without the footer', async () => {
    const t1 = new Date(2026, 11, 5, 14, 30, 11).getTime()
    await writeWorkingMemoryNote(options(), '保留调用记录', '# 保留调用记录\n\n旧正文。')
    await toolReadMemoryNote({ scope: 'working', name: '保留调用记录' }, { ...options(), now: t1 })

    await writeWorkingMemoryNote(options(), '保留调用记录', '# 保留调用记录\n\n更新后的正文。')
    const onDisk = await readFile(path.join(workingMemoryDir(options()), '保留调用记录.md'), 'utf8')
    expect(onDisk).toContain('更新后的正文。')
    expect(parseRecallMeta(onDisk)).toEqual({
      calls: 1,
      lastRecalled: formatLocalDateTime(t1),
      recentRecalls: [formatLocalDateTime(t1)],
    })

    await expect(
      writeWorkingMemoryNote(options(), '保留调用记录', `<!-- recall-meta\ncalls: 1\nlast_recalled: ${formatLocalDateTime(t1)}\nrecent_recalls: ${formatLocalDateTime(t1)}\n-->`),
    ).rejects.toThrow(/empty/i)
  })

  it('does not lose counts or timestamps when concurrent reads and writes hit the same note', async () => {
    const t1 = new Date(2026, 11, 10, 9, 0, 1).getTime()
    const t2 = new Date(2026, 11, 10, 9, 0, 2).getTime()
    const t3 = new Date(2026, 11, 10, 9, 0, 3).getTime()
    await writeWorkingMemoryNote(options(), '并发笔记', '# 并发笔记\n\n初始内容。')

    await Promise.all([
      toolReadMemoryNote({ scope: 'working', name: '并发笔记' }, { ...options(), now: t1 }),
      toolReadMemoryNote({ scope: 'working', name: '并发笔记' }, { ...options(), now: t2 }),
      toolReadMemoryNote({ scope: 'working', name: '并发笔记' }, { ...options(), now: t3 }),
    ])

    const afterReads = await readFile(path.join(workingMemoryDir(options()), '并发笔记.md'), 'utf8')
    const meta = parseRecallMeta(afterReads)
    expect(meta.calls).toBe(3)
    expect(meta.recentRecalls).toEqual(expect.arrayContaining([
      formatLocalDateTime(t1),
      formatLocalDateTime(t2),
      formatLocalDateTime(t3),
    ]))

    const t4 = new Date(2026, 11, 10, 9, 0, 4).getTime()
    await Promise.all([
      toolReadMemoryNote({ scope: 'working', name: '并发笔记' }, { ...options(), now: t4 }),
      writeWorkingMemoryNote(options(), '并发笔记', '# 并发笔记\n\n并发改写后的正文。'),
    ])
    const afterMixed = await readFile(path.join(workingMemoryDir(options()), '并发笔记.md'), 'utf8')
    expect(afterMixed).toContain('并发改写后的正文。')
    expect(parseRecallMeta(afterMixed).calls).toBe(4)
    expect(parseRecallMeta(afterMixed).recentRecalls).toContain(formatLocalDateTime(t4))
  })

  it('does not stamp recall metadata when curator reads with countUsage: false or when index.md is read', async () => {
    await writeWorkingMemoryNote(options(), '巡检笔记', '# 巡检笔记\n\n正文。')
    const curatorRead = await toolReadMemoryNote({ scope: 'working', name: '巡检笔记' }, { ...options(), countUsage: false })
    expect(curatorRead.content).not.toContain('<!-- recall-meta')
    expect(parseRecallMeta(await readFile(path.join(workingMemoryDir(options()), '巡检笔记.md'), 'utf8')).calls).toBe(0)

    await writeExperience(options(), '某经验', EXPERIENCE_BODY('某经验', '测试'))
    await readExperienceIndex(options())
    const indexRead = await toolReadMemoryNote({ scope: 'experience', name: EXPERIENCE_INDEX_FILE_NAME }, options())
    expect(indexRead.content).not.toContain('<!-- recall-meta')
  })

  it('surfaces updated date, calls and last_recalled in list_memory_notes output', async () => {
    const editedAt = new Date(2026, 10, 18, 10, 0, 0)
    const recalledAt = new Date(2026, 11, 10, 16, 42, 10).getTime()

    await writeWorkingMemoryNote(options(), '已调用笔记', '# 已调用笔记\n\n内容。')
    await writeWorkingMemoryNote(options(), '未调用笔记', '# 未调用笔记\n\n内容。')
    await utimes(path.join(workingMemoryDir(options()), '已调用笔记.md'), editedAt, editedAt)
    await toolReadMemoryNote({ scope: 'working', name: '已调用笔记' }, { ...options(), now: recalledAt })

    const workingList = await toolListMemoryNotes({ scope: 'working' }, options())
    expect(workingList.content).toContain(`updated: ${formatLocalDate(editedAt)} | calls: 1 | last_recalled: ${formatLocalDateTime(recalledAt)}`)
    expect(workingList.content).toContain('calls: 0 | last_recalled: never')

    await writeExperience(options(), '经验列出测试', EXPERIENCE_BODY('经验列出测试', '列出时'))
    await toolReadMemoryNote({ scope: 'experience', name: '经验列出测试' }, { ...options(), now: recalledAt })
    const expList = await toolListMemoryNotes({ scope: 'experience' }, options())
    expect(expList.content).toContain(`calls: 1 | last_recalled: ${formatLocalDateTime(recalledAt)}`)
  })

  it('supports keyword search, project boost/filter, activity/oldest/most_recalled sorting, pagination hints, and archived read-only lookup', async () => {
    const oldTime = new Date(2026, 0, 10, 9, 0, 0)
    const newerTime = new Date(2026, 6, 10, 9, 0, 0)
    const recentRecall = new Date(2026, 11, 10, 12, 0, 0).getTime()

    await writeWorkingMemoryNote(options(), '高频老笔记', '---\ntitle: 高频老笔记\nproject: alpha\n---\n\n部署前先清缓存。')
    await writeWorkingMemoryNote(options(), '较新冷笔记', '---\ntitle: 较新冷笔记\nproject: beta\n---\n\n普通记录。')
    await writeWorkingMemoryNote(options(), '最老冷笔记', '# 最老冷笔记\n\n很久以前的一次性记录。')
    await utimes(path.join(workingMemoryDir(options()), '高频老笔记.md'), oldTime, oldTime)
    await utimes(path.join(workingMemoryDir(options()), '较新冷笔记.md'), newerTime, newerTime)
    await utimes(path.join(workingMemoryDir(options()), '最老冷笔记.md'), new Date(2025, 0, 1), new Date(2025, 0, 1))

    await toolReadMemoryNote({ scope: 'working', name: '高频老笔记' }, { ...options(), now: recentRecall })
    await toolReadMemoryNote({ scope: 'working', name: '高频老笔记' }, { ...options(), now: recentRecall + 1000 })

    const byActivity = await toolListMemoryNotes({ scope: 'working' }, options())
    expect(byActivity.details.notes[0].title).toBe('高频老笔记')

    const byOldest = await toolListMemoryNotes({ scope: 'working', sort: 'oldest' }, options())
    expect(byOldest.details.notes[0].title).toBe('最老冷笔记')

    const byMostRecalled = await toolListMemoryNotes({ scope: 'working', sort: 'most_recalled' }, options())
    expect(byMostRecalled.details.notes[0].title).toBe('高频老笔记')

    const byQuery = await toolListMemoryNotes({ scope: 'working', query: '部署 缓存' }, options())
    expect(byQuery.details.notes.map((entry) => entry.title)).toEqual(['高频老笔记'])

    const byProject = await toolListMemoryNotes({ scope: 'working', project: 'beta' }, options())
    expect(byProject.details.notes.map((entry) => entry.title)).toEqual(['较新冷笔记'])

    const boosted = await toolListMemoryNotes({ scope: 'working' }, { ...options(), projectName: 'beta' })
    expect(boosted.details.notes[0].title).toBe('较新冷笔记')

    const paged = await toolListMemoryNotes({ scope: 'working', limit: 2, offset: 0 }, options())
    expect(paged.details.truncated).toBe(true)
    expect(paged.details.total).toBe(3)
    expect(paged.content).toContain('Showing 1-2 of 3 notes')
    expect(paged.content).toContain('offset: 2')

    await moveWorkingMemoryNote(options(), '最老冷笔记', '_archive/最老冷笔记')
    const archivedList = await toolListMemoryNotes({ scope: 'working', archived: true }, options())
    expect(archivedList.details.notes.map((entry) => entry.title)).toEqual(['最老冷笔记'])
    const archivedRead = await toolReadMemoryNote({ scope: 'working', name: '最老冷笔记', archived: true }, options())
    expect(archivedRead.content).toContain('很久以前的一次性记录')
    expect(archivedRead.content).not.toContain('<!-- recall-meta')

    await expect(
      toolListMemoryNotes({ scope: 'working' }, { ...options(), allowWorkingMemoryScope: false }),
    ).rejects.toMatchObject({ statusCode: 403 })
  })

  it('does not let index.md consume one of the 200 experience slots', async () => {
    await mkdir(experiencesDir(options()), { recursive: true })
    await writeFile(path.join(experiencesDir(options()), EXPERIENCE_INDEX_FILE_NAME), '# 索引\n', 'utf8')
    await Promise.all(
      Array.from({ length: 200 }, (_, index) => writeFile(
        path.join(experiencesDir(options()), `经验${String(index).padStart(3, '0')}.md`),
        `# 经验${String(index).padStart(3, '0')}\n\n内容\n`,
        'utf8',
      )),
    )
    const entries = await listExperiences(options())
    expect(entries).toHaveLength(200)
  })

  it('keeps folder revision stable across recall-footer reads so prompt cache is not busted', async () => {
    await writeWorkingMemoryNote(options(), '缓存稳定测试', '# 缓存稳定测试\n\n内容。')
    await writeExperience(options(), '经验缓存稳定测试', EXPERIENCE_BODY('经验缓存稳定测试', '每次读取'))

    const workingRevBefore = await getWorkingMemoryRevision({ ...options(), settings: { enabled: true, prompt: 'p' } })
    const expRevBefore = await getExperiencesRevision(options())

    const t1 = new Date(2026, 11, 10, 9, 0, 1).getTime()
    const t2 = new Date(2026, 11, 10, 9, 0, 2).getTime()
    await toolReadMemoryNote({ scope: 'working', name: '缓存稳定测试' }, { ...options(), now: t1 })
    await toolReadMemoryNote({ scope: 'working', name: '缓存稳定测试' }, { ...options(), now: t2 })
    await toolReadMemoryNote({ scope: 'experience', name: '经验缓存稳定测试' }, { ...options(), now: t1 })

    const workingRevAfter = await getWorkingMemoryRevision({ ...options(), settings: { enabled: true, prompt: 'p' } })
    const expRevAfter = await getExperiencesRevision(options())
    expect(workingRevAfter).toBe(workingRevBefore)
    expect(expRevAfter).toBe(expRevBefore)

    await writeWorkingMemoryNote(options(), '另一篇新笔记', '# 另一篇新笔记\n\n新增。')
    const workingRevChanged = await getWorkingMemoryRevision({ ...options(), settings: { enabled: true, prompt: 'p' } })
    expect(workingRevChanged).not.toBe(workingRevBefore)
  })

  it('restores archived notes, supports case-only renames, and avoids short ASCII project false positives', async () => {
    await writeWorkingMemoryNote(options(), 'foo', '# foo\n\n原文。')
    const renamed = await toolMoveMemoryNote({ scope: 'working', from: 'foo', to: 'Foo' }, options())
    expect(renamed.details.changed).toBe(true)
    expect(renamed.details.name).toBe('Foo.md')

    await toolMoveMemoryNote({ scope: 'working', from: 'Foo', to: '_archive/Foo' }, options())
    const restored = await toolMoveMemoryNote({ scope: 'working', from: '_archive/Foo', to: 'Foo' }, options())
    expect(restored.details.restored).toBe(true)
    expect(restored.content).toContain('Restored "Foo" from _archive/.')
    const backOnline = await toolReadMemoryNote({ scope: 'working', name: 'Foo' }, { ...options(), countUsage: false })
    expect(backOnline.content).toContain('原文。')

    await writeExperience(options(), '可恢复经验', EXPERIENCE_BODY('可恢复经验', '归档后恢复'))
    await toolMoveMemoryNote({ scope: 'experience', from: '可恢复经验', to: '_archive/可恢复经验' }, options())
    const restoredExp = await toolMoveMemoryNote({ scope: 'experience', from: '_archive/可恢复经验', to: '可恢复经验' }, options())
    expect(restoredExp.details.restored).toBe(true)
    const expIndex = await readExperienceIndex(options())
    expect(expIndex.entries.map((entry) => entry.name)).toContain('可恢复经验.md')

    expect(noteMatchesProject({ title: 'main container daily email', content: 'plain text' }, 'ai')).toBe(false)
    expect(noteMatchesProject({ title: '[ai] 服务部署', content: '说明' }, 'ai')).toBe(true)
    expect(noteMatchesProject({ project: 'ai', title: '无关键词标题', content: '内容' }, 'ai')).toBe(true)
  })
})
