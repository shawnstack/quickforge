import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EXPERIENCE_INDEX_FILE_NAME,
  MAX_EXPERIENCE_INDEX_CHARS,
  MAX_EXPERIENCE_INDEX_LINES,
  buildExperienceIndex,
  experiencesDir,
  listArchivedExperiences,
  listExperiences,
  moveExperience,
  readExperienceIndex,
  readExperiencesPrompt,
  writeExperience,
} from '../../server/experiences.mjs'
import {
  MAX_NOTE_NAME_CHARS,
  NoteStoreError,
  normalizeNoteName,
  noteTitleOfName,
} from '../../server/note-store.mjs'
import {
  describeMovedNote,
  toolMoveMemoryNote,
  toolReadMemoryNote,
} from '../../server/tools/memory-notes.mjs'
import {
  listWorkingMemoryNotes,
  moveWorkingMemoryNote,
  readWorkingMemoryNote,
  writeWorkingMemoryNote,
  workingMemoryDir,
} from '../../server/working-memory.mjs'

let directory

const recordedReads = vi.hoisted(() => [])

vi.mock('../../server/sqlite/experience-usage-repository.mjs', () => ({
  createExperienceUsageRepository: () => ({
    recordRead(name) {
      recordedReads.push(name)
      return { name, readAt: Date.now() }
    },
    listUsage: () => new Map(),
  }),
}))

beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'qf-memory-notes-'))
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

describe('note names', () => {
  it('appends the .md suffix and strips it for display', () => {
    expect(normalizeNoteName('构建失败先清 dist')).toBe('构建失败先清 dist.md')
    expect(normalizeNoteName('already.md')).toBe('already.md')
    expect(noteTitleOfName('already.md')).toBe('already')
  })

  it('rejects path separators, Windows-illegal characters and dot-leading names', () => {
    for (const name of ['a/b', 'a\\b', 'a:b', 'a?b', '.hidden', 'a..b', '']) {
      expect(() => normalizeNoteName(name), name).toThrow(NoteStoreError)
    }
  })

  it('enforces MAX_NOTE_NAME_CHARS by default and allows bypassing length checks for existing files', () => {
    const atLimit = '字'.repeat(MAX_NOTE_NAME_CHARS)
    const overLimit = '字'.repeat(MAX_NOTE_NAME_CHARS + 1)

    expect(normalizeNoteName(atLimit)).toBe(`${atLimit}.md`)
    expect(normalizeNoteName(`${atLimit}.md`)).toBe(`${atLimit}.md`)
    expect(() => normalizeNoteName(overLimit)).toThrow(new RegExp(`longer than ${MAX_NOTE_NAME_CHARS} characters`))
    expect(normalizeNoteName(overLimit, { enforceMaxLength: false })).toBe(`${overLimit}.md`)
    expect(() => normalizeNoteName(`../${overLimit}`, { enforceMaxLength: false })).toThrow(NoteStoreError)
  })
})

describe('working memory notes', () => {
  it('writes, lists and reads a note, using the heading as the title', async () => {
    await writeWorkingMemoryNote(options(), '构建先清 dist', '# 构建先清 dist\n\n删掉 dist 再 build。')
    const notes = await listWorkingMemoryNotes(options())
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ name: '构建先清 dist.md', heading: '构建先清 dist' })
    await expect(readWorkingMemoryNote(options(), '构建先清 dist')).resolves.toMatchObject({
      content: expect.stringContaining('删掉 dist 再 build'),
    })
  })

  it('refuses to erase a note by writing an empty body', async () => {
    await writeWorkingMemoryNote(options(), '一', '# 一\n\n原文')
    await expect(writeWorkingMemoryNote(options(), '一', '   ')).rejects.toThrow(/empty/i)
    await expect(readWorkingMemoryNote(options(), '一')).resolves.toMatchObject({
      content: expect.stringContaining('原文'),
    })
  })

  it('requires a title line', async () => {
    await expect(writeWorkingMemoryNote(options(), '无标题', '正文')).rejects.toThrow(/# title/)
  })

  it('does not cap how long a note can be', async () => {
    const body = '字'.repeat(20000)
    const written = await writeWorkingMemoryNote(options(), '长笔记', `# 长笔记\n\n${body}`)
    expect(written.chars).toBe(body.length + '# 长笔记\n\n'.length)
    await expect(readWorkingMemoryNote(options(), '长笔记')).resolves.toMatchObject({
      content: expect.stringContaining(body),
    })
  })

  it('retires a note into _archive instead of deleting it', async () => {
    await writeWorkingMemoryNote(options(), '过时', '# 过时\n\n旧结论')
    await moveWorkingMemoryNote(options(), '过时', '_archive/过时')
    expect(await listWorkingMemoryNotes(options())).toHaveLength(0)
    const archived = await readFile(path.join(workingMemoryDir(options()), '_archive', '过时.md'), 'utf8')
    expect(archived).toContain('旧结论')
  })

  it('leaves a note without front matter byte for byte alone when it is renamed', async () => {
    await writeWorkingMemoryNote(options(), '旧名', '# 旧名\n\n内容')
    await expect(moveWorkingMemoryNote(options(), '旧名', '新名')).resolves.toMatchObject({
      changed: true,
      titleSynced: null,
    })
    const content = await readFile(path.join(workingMemoryDir(options()), '新名.md'), 'utf8')
    expect(content).toBe('# 旧名\n\n内容\n')
  })

  it('renames a note and refuses to overwrite the target', async () => {
    await writeWorkingMemoryNote(options(), '旧名', '# 旧名\n\n内容')
    await writeWorkingMemoryNote(options(), '已存在', '# 已存在\n\n另一个')
    await expect(moveWorkingMemoryNote(options(), '旧名', '已存在')).rejects.toThrow(/already exists/)
    await expect(moveWorkingMemoryNote(options(), '旧名', '更准的名字')).resolves.toMatchObject({ changed: true })
    expect((await listWorkingMemoryNotes(options())).map((note) => note.name))
      .toEqual(expect.arrayContaining(['更准的名字.md', '已存在.md']))
  })

  it('allows reading, recalling, shortening, and archiving pre-existing overlong notes while blocking new overlong writes', async () => {
    const overlong = '超'.repeat(MAX_NOTE_NAME_CHARS + 15)
    const workingDir = workingMemoryDir(options())
    await mkdir(workingDir, { recursive: true })
    await writeFile(path.join(workingDir, `${overlong}.md`), `# ${overlong}\n\n历史超长笔记正文。\n`, 'utf8')

    await expect(writeWorkingMemoryNote(options(), overlong, `# ${overlong}\n\n新写入`))
      .rejects.toThrow(new RegExp(`longer than ${MAX_NOTE_NAME_CHARS} characters`))

    const readDirect = await readWorkingMemoryNote(options(), overlong)
    expect(readDirect.content).toContain('历史超长笔记正文。')

    const readTool = await toolReadMemoryNote({ scope: 'working', name: overlong }, options())
    expect(readTool.content).toContain('历史超长笔记正文。')
    expect(readTool.details.recall.calls).toBe(1)

    await expect(moveWorkingMemoryNote(options(), overlong, `${overlong}再长一点`))
      .rejects.toThrow(new RegExp(`longer than ${MAX_NOTE_NAME_CHARS} characters`))

    await expect(toolMoveMemoryNote({ scope: 'working', from: overlong, to: `_archive/${overlong}` }, options()))
      .resolves.toMatchObject({ details: { changed: true, archived: true } })

    const archivedRead = await toolReadMemoryNote({ scope: 'working', name: overlong, archived: true }, options())
    expect(archivedRead.content).toContain('历史超长笔记正文。')

    await expect(toolMoveMemoryNote({ scope: 'working', from: `_archive/${overlong}`, to: '已改短的笔记' }, options()))
      .resolves.toMatchObject({ details: { changed: true, restored: true, name: '已改短的笔记.md' } })
  })
})

describe('experience library', () => {
  it('builds the index from the files, not the other way round', async () => {
    await writeExperience(options(), '构建失败先清 dist', EXPERIENCE_BODY('构建失败先清 dist', '构建报奇怪的 chunk 错时'))
    await writeExperience(options(), '改配置前先备份', EXPERIENCE_BODY('改配置前先备份', '动 config 目录前'))

    const index = await readExperienceIndex(options())
    expect(index.entries).toHaveLength(2)
    expect(index.markdown).toContain('- 构建失败先清 dist')
    expect(index.markdown).toContain('- 改配置前先备份')
    expect(index.markdown).not.toContain('构建报奇怪的 chunk 错时')

    await writeFile(path.join(experiencesDir(options()), EXPERIENCE_INDEX_FILE_NAME), 'stale', 'utf8')
    const rebuilt = await readExperienceIndex(options())
    expect(rebuilt.changed).toBe(true)
    expect(rebuilt.markdown).not.toBe('stale')
  })

  it('still reads the flags from notes written before front matter existed', async () => {
    await writeExperience(options(), '可升级', '# 可升级\n\n- 何时用：某天\n- 候选技能：是')
    await writeExperience(options(), '不可升级', '# 不可升级\n\n- 何时用：另一天\n- 候选技能：否')
    const entries = await listExperiences(options())
    const star = entries.find((entry) => entry.title === '可升级')
    expect(star?.candidateSkill).toBe(true)
    expect(star?.description).toBe('某天')
    expect(buildExperienceIndex(entries)).toContain('★ 可升级')
  })

  it('reads general and candidate_skill from front matter and marks special entries', async () => {
    await writeExperience(options(), '通用做法', `---
title: 通用做法
description: 任何项目都这么做时
general: true
candidate_skill: true
---

- 怎么做：照做
`)
    await writeExperience(options(), '本项目做法', `---
title: 本项目做法
description: 只在这个仓库成立
general: false
candidate_skill: false
---

- 怎么做：先改 src/app.ts 里那个函数
`)

    const entries = await listExperiences(options())
    const byTitle = Object.fromEntries(entries.map((entry) => [entry.title, entry]))
    expect(byTitle['通用做法']).toMatchObject({
      general: true,
      candidateSkill: true,
      description: '任何项目都这么做时',
    })
    expect(byTitle['本项目做法']).toMatchObject({ general: false, candidateSkill: false })

    const markdown = buildExperienceIndex(entries)
    expect(markdown).toContain('- ★ 通用做法')
    expect(markdown).toContain('- 本项目做法（特殊）')
    expect(markdown).not.toContain('只在这个仓库成立')
  })

  it('refuses to mark a special experience as a skill candidate', async () => {
    await expect(writeExperience(options(), '特殊还想当技能', `---
title: 特殊还想当技能
general: false
candidate_skill: true
---

- 怎么做：x
`)).rejects.toThrow(/must also be `general: true`/)
    expect(await listExperiences(options())).toHaveLength(0)
  })

  it('reads 是 / 否 as booleans, because that is how the curator writes them', async () => {
    await writeExperience(options(), '中文否', `---
title: 中文否
general: 否
---

- 怎么做：x
`)
    await writeExperience(options(), '英文否', `---
title: 英文否
general: no
---

- 怎么做：x
`)
    const entries = await listExperiences(options())
    const byTitle = Object.fromEntries(entries.map((entry) => [entry.title, entry]))
    expect(byTitle['中文否'].general).toBe(false)
    expect(byTitle['英文否'].general).toBe(false)
    expect(buildExperienceIndex(entries)).toContain('- 中文否（特殊）')
  })

  it('defaults to general when the header is missing or unreadable', async () => {
    await writeExperience(options(), '坏头部', '---\ntitle: 坏头部\ngeneral: false\n\n# 坏头部\n\n- 怎么做：x')
    const [entry] = await listExperiences(options())
    expect(entry).toMatchObject({ title: '坏头部', general: true })
    expect(buildExperienceIndex([entry])).toContain('- 坏头部')
    expect(buildExperienceIndex([entry])).not.toContain('- 坏头部（特殊）')
  })

  it('rejects a front matter title that disagrees with the file name', async () => {
    await expect(writeExperience(options(), '文件名', '---\ntitle: 另一个标题\n---\n\n- 怎么做：x'))
      .rejects.toThrow(/must equal the note name/)
  })

  it('keeps the index bounded even when the folder is not', async () => {
    const entries = Array.from({ length: 210 }, (_, index) => ({
      name: `e${index}.md`,
      title: `经验 ${index}`,
      description: '总是',
      general: true,
      candidateSkill: false,
      chars: 40,
      updatedAt: 1000 + index,
    }))
    const markdown = buildExperienceIndex(entries)
    const bulletLines = markdown.split('\n').filter((line) => line.startsWith('- '))
    expect(bulletLines).toHaveLength(201)
    expect(markdown).toContain('还有 10 条较旧的经验没进索引')
  })

  it('fits the worst-case line at the line cap without the character cap biting', () => {
    const entries = Array.from({ length: MAX_EXPERIENCE_INDEX_LINES }, (_, index) => ({
      name: `e${index}.md`,
      title: `经验 ${index}`.padEnd(MAX_NOTE_NAME_CHARS, '照'),
      description: '',
      general: false,
      candidateSkill: true,
      chars: 40,
      updatedAt: 1000 + index,
    }))
    const markdown = buildExperienceIndex(entries)
    expect(markdown).toContain('（特殊）')
    expect(markdown.split('\n').filter((line) => line.startsWith('- '))).toHaveLength(MAX_EXPERIENCE_INDEX_LINES)
    expect(markdown.length).toBeLessThanOrEqual(MAX_EXPERIENCE_INDEX_CHARS)
  })

  it('still truncates at the character cap if the line cap is ever raised', () => {
    const entries = Array.from({ length: MAX_EXPERIENCE_INDEX_LINES }, (_, index) => ({
      name: `e${index}.md`,
      title: '长'.repeat(400),
      description: '',
      general: true,
      candidateSkill: false,
      chars: 40,
      updatedAt: 1000 + index,
    }))
    const markdown = buildExperienceIndex(entries)
    expect(markdown.length).toBe(MAX_EXPERIENCE_INDEX_CHARS + 1)
  })

  it('returns null instead of an empty block when there is nothing to inject', async () => {
    await expect(readExperiencesPrompt(options())).resolves.toBeNull()
  })

  it('points at the index instead of injecting it', async () => {
    await writeExperience(options(), '构建失败先清 dist', EXPERIENCE_BODY('构建失败先清 dist', '构建报错时'))
    const prompt = await readExperiencesPrompt(options())
    expect(prompt.index).toBeUndefined()
    expect(prompt.count).toBe(1)
    expect(prompt.displayPath).toContain('memory/experiences')
  })

  it('renames and archives without ever deleting the text', async () => {
    await writeExperience(options(), '旧结论', '# 旧结论\n\n- 何时用：以前')
    await moveExperience(options(), '旧结论', '新结论')
    expect((await listExperiences(options())).map((entry) => entry.name)).toEqual(['新结论.md'])
    await moveExperience(options(), '新结论', '_archive/新结论')
    expect(await listExperiences(options())).toHaveLength(0)
    const archived = await listArchivedExperiences(options())
    expect(archived.map((note) => note.name)).toEqual(['新结论.md'])
  })

  it('renames the front matter title together with the file, so the note stays writable', async () => {
    await writeExperience(options(), '旧结论', `---
title: 旧结论
description: 某天
general: false
---

- 怎么做：x
`)

    await expect(moveExperience(options(), '旧结论', '新结论')).resolves.toMatchObject({ changed: true, titleSynced: true })

    const content = await readFile(path.join(experiencesDir(options()), '新结论.md'), 'utf8')
    expect(content).toContain('title: 新结论')
    expect(content).not.toContain('title: 旧结论')
    expect(content).toContain('description: 某天')
    expect(content).toContain('general: false')
    expect(content).toContain('- 怎么做：x')

    await expect(writeExperience(options(), '新结论', content.trimEnd())).resolves.toMatchObject({ title: '新结论' })
    const entries = await listExperiences(options())
    expect(entries.map((entry) => entry.title)).toEqual(['新结论'])
    expect(buildExperienceIndex(entries)).toContain('- 新结论（特殊）')
  })

  it('rewrites the title when a note is archived under a different name', async () => {
    await writeExperience(options(), '旧结论', '---\ntitle: 旧结论\ngeneral: true\n---\n\n- 怎么做：x\n')
    await expect(moveExperience(options(), '旧结论', '_archive/归档名')).resolves.toMatchObject({
      changed: true,
      archived: true,
      titleSynced: true,
    })
    const archived = await readFile(path.join(experiencesDir(options()), '_archive', '归档名.md'), 'utf8')
    expect(archived).toContain('title: 归档名')
  })

  it('quotes the rewritten title when it would otherwise be read as a YAML comment', async () => {
    await writeExperience(options(), '旧结论', '---\ntitle: 旧结论\n---\n\n- 怎么做：x\n')
    await moveExperience(options(), '旧结论', '结论 #1')
    const content = await readFile(path.join(experiencesDir(options()), '结论 #1.md'), 'utf8')
    expect(content).toContain('title: "结论 #1"')
    await expect(writeExperience(options(), '结论 #1', content.trimEnd())).resolves.toMatchObject({ title: '结论 #1' })
  })

  it('leaves a block scalar title untouched instead of half-rewriting the header', async () => {
    const original = '---\ntitle: |\n  旧结论\ngeneral: true\n---\n\n- 怎么做：x\n'
    await writeExperience(options(), '旧结论', original)
    await expect(moveExperience(options(), '旧结论', '新结论')).resolves.toMatchObject({
      changed: true,
      titleSynced: false,
    })
    const content = await readFile(path.join(experiencesDir(options()), '新结论.md'), 'utf8')
    expect(content).toBe(original)
    await expect(writeExperience(options(), '新结论', content.trimEnd())).rejects.toThrow(/must equal the note name/)
  })

  it('does not list the generated index as an experience', async () => {
    await mkdir(experiencesDir(options()), { recursive: true })
    await writeFile(path.join(experiencesDir(options()), EXPERIENCE_INDEX_FILE_NAME), '# 索引\n', 'utf8')
    expect(await listExperiences(options())).toHaveLength(0)
  })

  it('allows reading, recalling, and shortening a pre-existing overlong experience', async () => {
    const overlong = '经'.repeat(MAX_NOTE_NAME_CHARS + 12)
    await mkdir(experiencesDir(options()), { recursive: true })
    await writeFile(
      path.join(experiencesDir(options()), `${overlong}.md`),
      `---\ntitle: ${overlong}\ndescription: 历史经验\ngeneral: true\n---\n\n- 怎么做：照做\n`,
      'utf8',
    )

    const readTool = await toolReadMemoryNote({ scope: 'experience', name: overlong }, options())
    expect(readTool.content).toContain('- 怎么做：照做')
    expect(readTool.details.recall.calls).toBe(1)

    await expect(moveExperience(options(), overlong, '精简后的经验')).resolves.toMatchObject({
      changed: true,
      name: '精简后的经验.md',
      titleSynced: true,
    })
    const renamed = await readFile(path.join(experiencesDir(options()), '精简后的经验.md'), 'utf8')
    expect(renamed).toContain('title: 精简后的经验')
  })
})

describe('rename messages', () => {
  it('says out loud when the header did not follow the rename', () => {
    expect(describeMovedNote({ archived: false, name: '新结论.md', titleSynced: true }, '旧结论')).toBe('Renamed to "新结论".')
    expect(describeMovedNote({ archived: false, name: '新结论.md', titleSynced: null }, '旧结论')).toBe('Renamed to "新结论".')
    expect(describeMovedNote({ archived: true, name: '归档名.md', titleSynced: null }, '旧结论')).toBe('Retired "旧结论" into _archive/.')

    const stale = describeMovedNote({ archived: false, name: '新结论.md', titleSynced: false }, '旧结论')
    expect(stale).toContain('Renamed to "新结论".')
    expect(stale).toContain('cannot be written again')
    expect(stale).toContain('single `title:` line equal to "新结论"')
  })
})

describe('experience usage recording', () => {
  beforeEach(() => {
    recordedReads.length = 0
  })

  it('counts a read of an experience', async () => {
    const name = '读一次经验算一次'
    await writeExperience(options(), name, EXPERIENCE_BODY(name, '别人说这条能用'))
    await toolReadMemoryNote({ scope: 'experience', name }, options())
    expect(recordedReads).toEqual([`${name}.md`])
  })

  it('does not count a working-memory note', async () => {
    await writeWorkingMemoryNote(options(), '随手记', '# 随手记\n\n内容\n')
    await toolReadMemoryNote({ scope: 'working', name: '随手记' }, options())
    expect(recordedReads).toEqual([])
  })

  it('does not count the curator, whose reads are maintenance', async () => {
    const name = '整理员不算使用'
    await writeExperience(options(), name, EXPERIENCE_BODY(name, '去重时打开'))
    const result = await toolReadMemoryNote({ scope: 'experience', name }, { ...options(), countUsage: false })
    expect(recordedReads).toEqual([])
    expect(result.content).not.toContain('<!-- recall-meta')
    expect(result.details.recall).toEqual({ calls: 0, lastRecalled: null, recentRecalls: [] })
  })
})
