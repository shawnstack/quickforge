import { existsSync, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { atomicProjectConfigUpdate, configDir, dataDir } from './storage.mjs'
import { getEnabledPluginSkillSources } from './plugins/registry.mjs'
import { logger } from './utils/logger.mjs'
import { parseSimpleYamlMap as parseSharedYamlMap } from './frontmatter.mjs'
import { clampNumber } from './tools/params.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const bundledSkillsDir = path.resolve(__dirname, '..', 'skills')
const userSkillsDir = path.join(dataDir, 'skills')
const sharedUserSkillsDir = path.join(os.homedir(), '.agents', 'skills')
const claudeUserSkillsDir = path.join(os.homedir(), '.claude', 'skills')
const opencodeUserSkillsDir = path.join(os.homedir(), '.opencode', 'skills')
const defaultSkillsMarkerFile = path.join(configDir, '.default-skills-v2')
const legacyDefaultSkillsMarkerFile = path.join(configDir, '.default-skills-v1')
const defaultGlobalSkillNames = ['skill-creator', 'plugin-creator', 'quickforge-api']
// 每个 marker 版本**新增**的默认 skill。存量安装只补这些，不重放整份名单：
// 用户可能早已手动取消过 `plugin-creator`，重放会把他的选择覆盖掉，而 v1 marker
// 存在的全部意义就是「取消后不要重开」。以后再加默认 skill 时，在这里登记并
// 升 marker 版本。
const defaultSkillsIntroducedInV2 = ['quickforge-api']
// 强制启用的内置 skill：不进技能页列表（用户看不到开关），也不受「已启用」名单控制——
// 每次按名单取技能时都并进来。它不是用户偏好，而是产品能力：`<continuity>` 与
// `<bot_identity>` 这两段提示词教的路（给自己排班、把项目活派给子会话）全在它的脚本里，
// 而系统提示词是按「它在不在这份名单里」决定写不写的。名单一旦能被清空，那两段就成了
// 教模型用不存在的东西，或者干脆消失。
// 以后再加强制 skill 在这里登记；技能页列表与保存两条路都会自动跟上。
const requiredGlobalSkillNames = ['quickforge-api']
const defaultEntry = 'SKILL.md'
const resourceDirs = ['scripts', 'references', 'assets', 'agents', 'eval-viewer']
const maxResourceFiles = 200

function isValidSkillName(value) {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 64 &&
    /^(?!.*--)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(value)
  )
}

function normalizeString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function normalizeSkillName(value) {
  return normalizeString(value)?.toLowerCase()
}

function normalizeStringArray(value) {
  if (!Array.isArray(value)) return []
  const result = []
  const seen = new Set()
  for (const item of value) {
    const text = normalizeString(item)
    if (!text || seen.has(text)) continue
    seen.add(text)
    result.push(text)
  }
  return result
}

export function normalizeSkillNames(value) {
  if (!Array.isArray(value)) return []
  const result = []
  const seen = new Set()
  for (const item of value) {
    const name = normalizeSkillName(item)
    if (!name || !isValidSkillName(name) || seen.has(name)) continue
    seen.add(name)
    result.push(name)
  }
  return result
}

function isPathInside(root, target) {
  const relative = path.relative(root, target)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

async function readJsonFile(file, defaultValue = {}) {
  try {
    const text = await fs.readFile(file, 'utf8')
    const json = text.trimStart()
    return json ? JSON.parse(json) : defaultValue
  } catch (error) {
    if (error?.code === 'ENOENT') return defaultValue
    throw error
  }
}

async function readOptionalText(file) {
  try {
    return await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

function parseFrontmatter(text) {
  const normalized = String(text || '').replace(/^\uFEFF/, '')
  const match = normalized.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/)
  if (!match) return null
  return {
    frontmatter: match[1],
    body: match[2].trim(),
  }
}

// 解析逻辑只在 `frontmatter.mjs` 一处维护。这里曾经是一份私有副本，两份实现悄悄分叉：
// 共享那份认 YAML 短横线列表，这份不认——仓库自带插件技能（metadata.tags 写成列表）的
// 标签因此一直读成空串。薄封装保留 `booleans: false`，技能清单里的值一律按字符串读。
function parseSimpleYamlMap(text) {
  return parseSharedYamlMap(text, { booleans: false })
}

function normalizeMetadata(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const metadata = {}
  for (const [key, item] of Object.entries(value)) {
    if (!key || item === undefined || item === null) continue
    // 数组（YAML 短横线列表）压成逗号串：metadata 在 API/前端是 Record<string, string>，
    // tags / triggers 再由 splitMetadataList 按逗号切回来。
    if (Array.isArray(item)) {
      metadata[key] = item.map((entry) => String(entry ?? '')).join(', ')
      continue
    }
    if (typeof item === 'object') continue
    metadata[key] = String(item)
  }
  return metadata
}

async function listSkillDirectories(root) {
  if (!root || !existsSync(root)) return []
  const entries = await fs.readdir(root, { withFileTypes: true })
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(root, entry.name))
}

function splitMetadataList(value) {
  if (Array.isArray(value)) return value.map((item) => String(item || '').trim()).filter(Boolean)
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

function metadataValue(metadata, key) {
  return normalizeString(metadata[key])
}

function skillFromStandardMarkdown(rootDir, source, text) {
  const parsed = parseFrontmatter(text)
  if (!parsed?.body) return null

  const rawManifest = parseSimpleYamlMap(parsed.frontmatter)
  const name = normalizeSkillName(rawManifest.name)
  const description = normalizeString(rawManifest.description)
  if (!name || !isValidSkillName(name)) return null
  if (!description || description.length > 1024) return null

  const metadata = normalizeMetadata(rawManifest.metadata)
  const compatibility = normalizeString(rawManifest.compatibility)

  return {
    name,
    displayName: metadataValue(metadata, 'displayName') || metadataValue(metadata, 'title'),
    description,
    license: normalizeString(rawManifest.license),
    compatibility: compatibility && compatibility.length <= 500 ? compatibility : undefined,
    metadata,
    allowedTools: normalizeString(rawManifest['allowed-tools']),
    version: metadataValue(metadata, 'version'),
    tags: splitMetadataList(metadata.tags),
    triggers: splitMetadataList(metadata.triggers),
    entry: defaultEntry,
    source,
    rootDir,
    location: path.join(rootDir, defaultEntry),
    instructions: parsed.body,
  }
}

async function loadLegacySkillDirectory(rootDir, source) {
  const rawManifest = await readJsonFile(path.join(rootDir, 'skill.json'), null)
  if (!rawManifest || typeof rawManifest !== 'object') return null
  if (rawManifest.enabled === false) return null

  const name = normalizeSkillName(rawManifest.name) || normalizeSkillName(path.basename(rootDir))
  if (!isValidSkillName(name)) return null

  const entry = normalizeString(rawManifest.entry) || defaultEntry
  const entryPath = path.resolve(rootDir, entry)
  if (!isPathInside(rootDir, entryPath)) return null

  const instructions = (await readOptionalText(entryPath))?.trim()
  const description = normalizeString(rawManifest.description)
  if (!instructions || !description) return null

  return {
    name,
    displayName: normalizeString(rawManifest.displayName) || normalizeString(rawManifest.title),
    description,
    license: normalizeString(rawManifest.license),
    compatibility: normalizeString(rawManifest.compatibility),
    metadata: rawManifest.metadata && typeof rawManifest.metadata === 'object' ? rawManifest.metadata : {},
    allowedTools: normalizeString(rawManifest.allowedTools) || normalizeString(rawManifest['allowed-tools']),
    version: normalizeString(rawManifest.version),
    tags: normalizeStringArray(rawManifest.tags),
    triggers: normalizeStringArray(rawManifest.triggers),
    entry,
    source,
    rootDir,
    location: entryPath,
    instructions,
  }
}

async function loadSkillDirectory(rootDir, source) {
  const skillText = await readOptionalText(path.join(rootDir, defaultEntry))
  if (skillText) {
    const standardSkill = skillFromStandardMarkdown(rootDir, source, skillText)
    if (standardSkill) return standardSkill
  }

  return loadLegacySkillDirectory(rootDir, source)
}

function projectClientSkillsDir(workspaceRoot) {
  return workspaceRoot ? path.join(path.resolve(workspaceRoot), '.quickforge', 'skills') : ''
}

function projectSharedSkillsDir(workspaceRoot) {
  return workspaceRoot ? path.join(path.resolve(workspaceRoot), '.agents', 'skills') : ''
}

function projectClaudeSkillsDir(workspaceRoot) {
  return workspaceRoot ? path.join(path.resolve(workspaceRoot), '.claude', 'skills') : ''
}

function projectOpencodeSkillsDir(workspaceRoot) {
  return workspaceRoot ? path.join(path.resolve(workspaceRoot), '.opencode', 'skills') : ''
}

async function loadSkillsFromSources(sources) {
  const skillsByName = new Map()

  for (const source of sources) {
    for (const skillDir of await listSkillDirectories(source.dir)) {
      try {
        const skill = await loadSkillDirectory(skillDir, source.name)
        if (!skill) continue
        if (skillsByName.has(skill.name)) skillsByName.delete(skill.name)
        skillsByName.set(skill.name, skill)
      } catch (error) {
        logger.warn(`Failed to load skill from ${skillDir}:`, error.message || error)
      }
    }
  }

  return [...skillsByName.values()].sort((a, b) => {
    const left = (a.displayName || a.name).toLowerCase()
    const right = (b.displayName || b.name).toLowerCase()
    return left.localeCompare(right)
  })
}

async function loadSkillsFromExplicitSources(sources) {
  const skillsByName = new Map()

  for (const source of sources) {
    const candidateDirs = [source.dir, ...(await listSkillDirectories(source.dir))]
    for (const skillDir of candidateDirs) {
      try {
        const skill = await loadSkillDirectory(skillDir, source.name)
        if (!skill) continue
        if (skillsByName.has(skill.name)) skillsByName.delete(skill.name)
        skillsByName.set(skill.name, skill)
      } catch (error) {
        logger.warn(`Failed to load skill from ${skillDir}:`, error.message || error)
      }
    }
  }

  return [...skillsByName.values()].sort((a, b) => {
    const left = (a.displayName || a.name).toLowerCase()
    const right = (b.displayName || b.name).toLowerCase()
    return left.localeCompare(right)
  })
}

function searchDirsForList(value) {
  return value.length === 1 ? value[0] : value.slice()
}

export function summarizeSkills(skills) {
  return skills.map(({ instructions: _instructions, rootDir: _rootDir, location: _location, ...summary }) => summary)
}

// 白名单过滤只该挡住客户端塞进来的野名字。已经启用、此刻却解析不出来的名字必须留住：
// loader 遇到「SKILL.md 写到一半、文件被占用、插件临时停用」会把这个技能当成不存在，
// 若此时仍然整表覆盖保存，用户保存任意一次勾选就会把它永久关掉，故障恢复也回不来。
// 保留项等技能重新加载出来后自然回到勾选列表，用户那时再取消即可，不需要额外清理。
function filterKnownNames(skillNames, skills, retainedNames) {
  const known = new Set(skills.map((skill) => skill.name))
  const kept = normalizeSkillNames(skillNames).filter((name) => known.has(name))

  for (const name of normalizeSkillNames(retainedNames)) {
    if (known.has(name) || kept.includes(name)) continue
    kept.push(name)
  }

  return kept
}

// 强制启用的 skill 始终在场：名单里没有它也要并进来。用户级目录里的同名 skill
// 仍按既有覆盖规则生效（loadGlobalSkills 已排好优先级），这里只负责「它一定被选中」。
// `all` 必须是同一轮 loadGlobalSkills() 的结果——两次扫描之间用户可能正好改了文件。
function appendRequiredSkillObjects(selected, all) {
  const present = new Set(selected.map((skill) => skill.name))
  const missing = requiredGlobalSkillNames.filter((name) => !present.has(name))
  if (missing.length === 0) return selected
  const byName = new Map(all.map((skill) => [skill.name, skill]))
  return [...selected, ...missing.map((name) => byName.get(name)).filter(Boolean)]
}

function selectSkills(skillNames, skills) {
  const selected = normalizeSkillNames(skillNames)
  if (selected.length === 0) return []

  const byName = new Map(skills.map((skill) => [skill.name, skill]))
  return selected.map((name) => byName.get(name)).filter(Boolean)
}

export function mergeSkills(...skillLists) {
  const skillsByName = new Map()
  for (const skillList of skillLists) {
    for (const skill of Array.isArray(skillList) ? skillList : []) {
      if (!skill?.name) continue
      if (skillsByName.has(skill.name)) skillsByName.delete(skill.name)
      skillsByName.set(skill.name, skill)
    }
  }
  return [...skillsByName.values()]
}

export const skillSearchPaths = {
  global: searchDirsForList([bundledSkillsDir, claudeUserSkillsDir, opencodeUserSkillsDir, sharedUserSkillsDir, userSkillsDir]),
  project: ['<project>/.claude/skills', '<project>/.opencode/skills', '<project>/.agents/skills', '<project>/.quickforge/skills'],
}

export function projectSkillSearchPaths(workspaceRoot) {
  if (!workspaceRoot) return skillSearchPaths.project.slice()
  return searchDirsForList([
    projectClaudeSkillsDir(workspaceRoot),
    projectOpencodeSkillsDir(workspaceRoot),
    projectSharedSkillsDir(workspaceRoot),
    projectClientSkillsDir(workspaceRoot),
    '<enabled-plugin>/skills',
  ])
}

async function loadPluginSkills(workspaceRoot) {
  if (!workspaceRoot) return []
  const sources = await getEnabledPluginSkillSources({ workspaceRoot })
  return loadSkillsFromExplicitSources(sources.map((source) => ({ dir: source.dir, name: source.source })))
}

export async function loadGlobalSkills() {
  return loadSkillsFromSources([
    { dir: bundledSkillsDir, name: 'builtin' },
    { dir: claudeUserSkillsDir, name: 'user-claude' },
    { dir: opencodeUserSkillsDir, name: 'user-opencode' },
    { dir: sharedUserSkillsDir, name: 'user-shared' },
    { dir: userSkillsDir, name: 'user' },
  ])
}

export async function ensureDefaultGlobalSkills() {
  if (existsSync(defaultSkillsMarkerFile)) return false

  // 存量安装（v1 marker 还在）说明默认 skill 已经初始化过一次：只补本版本新增的
  // 那一个，不重放整份名单，否则用户手动取消过的旧默认会被重新打开。
  const alreadyInitialized = existsSync(legacyDefaultSkillsMarkerFile)
  const pendingNames = alreadyInitialized ? defaultSkillsIntroducedInV2 : defaultGlobalSkillNames

  const known = new Set((await loadGlobalSkills()).map((skill) => skill.name))
  const defaults = pendingNames.filter((name) => known.has(name))
  if (defaults.length === 0) return false

  await atomicProjectConfigUpdate((config) => {
    config.globalSkills = normalizeSkillNames([
      ...(Array.isArray(config.globalSkills) ? config.globalSkills : []),
      ...defaults,
    ])
    return config
  })
  await fs.mkdir(configDir, { recursive: true })
  await fs.writeFile(defaultSkillsMarkerFile, `${new Date().toISOString()}\n`, { flag: 'wx' }).catch((error) => {
    if (error?.code !== 'EEXIST') throw error
  })
  return true
}

// 名字层面的两个出口，给路由层用：列表隐藏谁、保存时必须留下谁。
// 都只动名字，不碰加载——路由拿到的是摘要列表和字符串名单。
export function withoutRequiredSkills(skills) {
  const required = new Set(requiredGlobalSkillNames)
  return (Array.isArray(skills) ? skills : []).filter((skill) => !required.has(normalizeSkillName(skill?.name)))
}

export function withRequiredSkills(selectedNames) {
  const names = normalizeSkillNames(selectedNames)
  const present = new Set(names)
  return normalizeSkillNames([...names, ...requiredGlobalSkillNames.filter((name) => !present.has(name))])
}

export async function loadProjectSkills(workspaceRoot) {
  const pluginSkills = await loadPluginSkills(workspaceRoot)
  const projectSkills = await loadSkillsFromSources([
    { dir: projectClaudeSkillsDir(workspaceRoot), name: 'project-claude' },
    { dir: projectOpencodeSkillsDir(workspaceRoot), name: 'project-opencode' },
    { dir: projectSharedSkillsDir(workspaceRoot), name: 'project-shared' },
    { dir: projectClientSkillsDir(workspaceRoot), name: 'project' },
  ])
  return mergeSkills(projectSkills, pluginSkills).sort((a, b) => {
    const left = (a.displayName || a.name).toLowerCase()
    const right = (b.displayName || b.name).toLowerCase()
    return left.localeCompare(right)
  })
}

export async function listGlobalSkillSummaries() {
  return summarizeSkills(await loadGlobalSkills())
}

export async function listProjectSkillSummaries(workspaceRoot) {
  return summarizeSkills(await loadProjectSkills(workspaceRoot))
}

export async function findGlobalSkill(name) {
  const skillName = normalizeSkillName(name)
  const skills = await loadGlobalSkills()
  return skills.find((skill) => skill.name === skillName) || null
}

export async function findProjectSkill(name, workspaceRoot) {
  const skillName = normalizeSkillName(name)
  const skills = await loadProjectSkills(workspaceRoot)
  return skills.find((skill) => skill.name === skillName) || null
}

export async function filterKnownGlobalSkillNames(skillNames, retainedNames) {
  return filterKnownNames(skillNames, await loadGlobalSkills(), retainedNames)
}

export async function filterKnownProjectSkillNames(skillNames, workspaceRoot, retainedNames) {
  return filterKnownNames(skillNames, await loadProjectSkills(workspaceRoot), retainedNames)
}

// 强制启用的 skill 在这里并入：无论调用方传的名单里有没有它，结果里都有。
export async function loadSelectedGlobalSkills(skillNames) {
  const skills = await loadGlobalSkills()
  return appendRequiredSkillObjects(selectSkills(skillNames, skills), skills)
}

export async function loadSelectedProjectSkills(skillNames, workspaceRoot) {
  const skills = await loadProjectSkills(workspaceRoot)
  const pluginSkills = skills.filter((skill) => String(skill.source || '').startsWith('plugin:'))
  return mergeSkills(pluginSkills, selectSkills(skillNames, skills))
}

async function walkResourceFiles(rootDir, currentDir, files, maxFiles) {
  if (files.length >= maxFiles) return
  let entries
  try {
    entries = await fs.readdir(currentDir, { withFileTypes: true })
  } catch {
    return
  }

  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    if (files.length >= maxFiles) return
    const fullPath = path.join(currentDir, entry.name)
    if (entry.isDirectory()) {
      await walkResourceFiles(rootDir, fullPath, files, maxFiles)
    } else if (entry.isFile()) {
      files.push(path.relative(rootDir, fullPath).replace(/\\/g, '/'))
    }
  }
}

export async function listSkillResourceFiles(skill, maxFiles = maxResourceFiles) {
  const rootDir = skill?.rootDir
  if (!rootDir) return []

  const files = []
  for (const dirName of resourceDirs) {
    await walkResourceFiles(rootDir, path.join(rootDir, dirName), files, maxFiles)
    if (files.length >= maxFiles) break
  }
  return files
}

function escapeAttribute(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

export async function formatSkillActivation(skill) {
  const resources = await listSkillResourceFiles(skill)
  const resourceBlock = resources.length
    ? `\n\n<skill_resources>\n${resources.map((file) => `  <file>${file}</file>`).join('\n')}\n</skill_resources>`
    : ''

  return `<skill_content name="${escapeAttribute(skill.name)}">\n${skill.instructions}\n\nSkill directory: ${skill.rootDir}\nRelative paths in this skill are relative to the skill directory. Use read_skill_resource with the skill name and a relative path when you need a bundled reference, script, or asset.${resourceBlock}\n</skill_content>`
}

export async function readSkillResource(skill, resourcePath, options = {}) {
  const rootDir = skill?.rootDir
  const input = normalizeString(resourcePath)
  if (!rootDir || !input) {
    const error = new Error('skill name and resource path are required')
    error.statusCode = 400
    throw error
  }
  if (path.isAbsolute(input)) {
    const error = new Error('resource path must be relative to the skill directory')
    error.statusCode = 400
    throw error
  }

  const file = path.resolve(rootDir, input)
  if (!isPathInside(rootDir, file)) {
    const error = new Error(`resource path is outside the skill directory: ${input}`)
    error.statusCode = 403
    throw error
  }

  const stat = await fs.stat(file).catch(() => null)
  if (!stat || !stat.isFile()) {
    const error = new Error(`skill resource not found: ${input}`)
    error.statusCode = 404
    throw error
  }
  if (stat.size > 1024 * 1024) {
    const error = new Error(`skill resource is too large to read as text: ${input}`)
    error.statusCode = 413
    throw error
  }

  const text = await fs.readFile(file, 'utf8')
  const lines = text.split(/\r?\n/)
  // Paging params go through the same clampNumber as read_file / grep_files: a
  // model occasionally writes "abc" or 2.7, and `Math.max(1, NaN)` is still NaN —
  // which degraded slice() to "cut from the start" while prefixing every returned
  // line with "NaN: ", and a non-numeric limit made the whole page empty.
  // `|| undefined` keeps the legacy "empty string / 0 / null means not provided"
  // behavior (defaults: offset 1, limit 200; limit capped at 2000).
  const offset = clampNumber(options.offset || undefined, 1, 1, Number.MAX_SAFE_INTEGER)
  const limit = clampNumber(options.limit || undefined, 200, 1, 2000)
  const selected = lines.slice(offset - 1, offset - 1 + limit)
  const content = selected.map((line, index) => `${offset + index}: ${line}`).join('\n')
  const suffix = offset - 1 + limit < lines.length ? `\n\n[showing ${selected.length} of ${lines.length} lines]` : ''

  return {
    content: `${content}${suffix}`,
    details: {
      skill: skill.name,
      path: path.relative(rootDir, file).replace(/\\/g, '/'),
      totalLines: lines.length,
      offset,
      limit,
    },
  }
}
