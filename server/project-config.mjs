import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import { ensureProjectCache, readProjectConfigData, atomicProjectConfigUpdate, dataDir, readStore, atomicUpdate } from './storage.mjs'
import { setWorkspaceRoot, assertDirectory } from './utils/workspace.mjs'
import { loadSelectedGlobalSkills, loadSelectedProjectSkills, mergeSkills } from './skills.mjs'
import { isGlobalMemoryEnabled, readGlobalMemoryPrompt } from './global-memory.mjs'
import { readWorkingMemoryPrompt } from './working-memory.mjs'
import { readExperiencesPrompt } from './experiences.mjs'

let defaultWorkspaceRoot = ''

export function setDefaultWorkspaceRoot(root) {
  defaultWorkspaceRoot = path.resolve(root)
}

export function getDefaultWorkspaceRoot() {
  return defaultWorkspaceRoot
}

// Synthetic workspace context for global conversations (no projectId).
// Gives global chats the same file-tool capabilities as project chats, rooted
// at the default workspace directory (~/.quickforge/workspace by default). The
// synthetic `project` object (id 'default') lets workspace/git/terminal REST
// endpoints and subagents keep working without a real registered project.
export function defaultGlobalWorkspaceContext() {
  return {
    project: {
      id: 'default',
      name: 'workspace',
      path: defaultWorkspaceRoot,
      lastOpenedAt: '',
      sortOrder: 0,
      skills: [],
      commandDir: '',
    },
    workspaceRoot: defaultWorkspaceRoot,
  }
}

function projectNameFromPath(dir) {
  return path.basename(dir) || dir
}

// Compare two project paths for equality in a cross-platform way.
// On Windows (and other case-insensitive filesystems) drive-letter casing and
// path separators can differ while pointing at the same directory. Normalize
// both sides to a resolved lowercase form so the same directory always matches
// an existing project instead of being re-registered with a new id.
export function sameProjectPath(a, b) {
  if (!a || !b) return false
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
}

function defaultProjectConfig() {
  return {
    activeProjectId: null,
    globalSkills: [],
    projects: [],
  }
}

function normalizeProjectConfig(config) {
  if (!config || typeof config !== 'object') return defaultProjectConfig()
  return {
    activeProjectId: typeof config.activeProjectId === 'string' ? config.activeProjectId : null,
    globalSkills: Array.isArray(config.globalSkills) ? config.globalSkills : [],
    projects: Array.isArray(config.projects) ? config.projects : [],
  }
}

export async function readProjectConfig() {
  return normalizeProjectConfig(await readProjectConfigData())
}

const TERMINAL_SHELL_PROFILE_CANDIDATES = [
  { id: 'cmd', name: 'Command Prompt', command: 'cmd.exe', platforms: ['win32'] },
  { id: 'powershell', name: 'Windows PowerShell', command: 'powershell.exe', platforms: ['win32'] },
  { id: 'pwsh', name: 'PowerShell 7+', command: 'pwsh.exe', platforms: ['win32', 'darwin', 'linux', 'freebsd', 'openbsd'] },
  { id: 'zsh', name: 'Zsh', command: '/bin/zsh', platforms: ['darwin'] },
  { id: 'bash', name: 'Bash', command: '/bin/bash', platforms: ['darwin', 'linux', 'freebsd', 'openbsd'] },
  { id: 'fish', name: 'Fish', command: 'fish', platforms: ['darwin', 'linux', 'freebsd', 'openbsd'] },
  { id: 'sh', name: 'Sh', command: '/bin/sh', platforms: ['darwin', 'linux', 'freebsd', 'openbsd'] },
]

const BUILTIN_TERMINAL_SHELL_PROFILES = terminalShellProfileCandidatesForPlatform()

function isWindows() {
  return process.platform === 'win32'
}

function commandExists(command) {
  if (!command) return true
  if (command.includes('/') || command.includes('\\')) return existsSync(command)
  const probe = isWindows() ? 'where' : 'command'
  const args = isWindows() ? [command] : ['-v', command]
  const result = spawnSync(probe, args, { shell: !isWindows(), stdio: 'ignore', windowsHide: true })
  return result.status === 0
}

function terminalShellProfileCandidatesForPlatform(platform = os.platform()) {
  const profiles = TERMINAL_SHELL_PROFILE_CANDIDATES
    .filter((profile) => profile.platforms.includes(platform))
    .filter((profile) => commandExists(profile.command))
    .map(({ platforms: _platforms, ...profile }) => ({ ...profile, builtin: true, detected: true }))

  return profiles
}

function nameFromTerminalShellCommand(command) {
  const normalized = String(command || '').trim().replace(/^"|"$/g, '')
  const executable = normalized.split(/[\\/]/).pop()?.replace(/^"|"$/g, '') || normalized
  if (/^bash(\.exe)?$/i.test(executable)) return 'Bash'
  if (/^zsh$/i.test(executable)) return 'Zsh'
  if (/^fish$/i.test(executable)) return 'Fish'
  if (/^cmd(\.exe)?$/i.test(executable)) return 'Command Prompt'
  if (/^powershell(\.exe)?$/i.test(executable)) return 'Windows PowerShell'
  if (/^pwsh(\.exe)?$/i.test(executable)) return 'PowerShell 7+'
  if (/^sh$/i.test(executable)) return 'Sh'
  return executable || 'Custom Shell'
}

function normalizeTerminalShell(value) {
  const shell = String(value || '').trim()
  if (!shell || shell === 'auto') return 'auto'
  if (shell.length > 500 || /[\r\n\0]/.test(shell)) return 'auto'
  return shell
}

function normalizeTerminalShellName(value) {
  const name = String(value || '').trim()
  if (!name || name.length > 80 || /[\r\n\0]/.test(name)) return ''
  return name
}

function normalizeTerminalShellProfileId(value) {
  const id = String(value || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)
  if (!id || BUILTIN_TERMINAL_SHELL_PROFILES.some((profile) => profile.id === id)) {
    return `custom_${randomUUID().slice(0, 8)}`
  }
  return id
}

function normalizeCustomTerminalShellProfiles(value) {
  if (!Array.isArray(value)) return []
  const profiles = []
  const usedIds = new Set(BUILTIN_TERMINAL_SHELL_PROFILES.map((profile) => profile.id))

  for (const item of value.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue
    const command = normalizeTerminalShell(item.command)
    if (command === 'auto') continue
    const name = normalizeTerminalShellName(item.name) || nameFromTerminalShellCommand(command)
    let id = normalizeTerminalShellProfileId(item.id)
    while (usedIds.has(id)) id = `custom_${randomUUID().slice(0, 8)}`
    usedIds.add(id)
    profiles.push({ id, name, command, builtin: false, detected: false })
  }

  return profiles
}

function terminalShellConfigFromSettings(settings = {}) {
  const customProfiles = normalizeCustomTerminalShellProfiles(settings.terminalShellProfiles)
  const profiles = [...BUILTIN_TERMINAL_SHELL_PROFILES, ...customProfiles]
  const legacyShell = normalizeTerminalShell(settings.terminalShell)
  let defaultProfileId = typeof settings.defaultTerminalShellProfileId === 'string'
    ? settings.defaultTerminalShellProfileId
    : 'auto'

  if ((!defaultProfileId || defaultProfileId === 'auto') && legacyShell !== 'auto') {
    const legacyBuiltin = BUILTIN_TERMINAL_SHELL_PROFILES.find((profile) => profile.command === legacyShell)
    if (legacyBuiltin) {
      defaultProfileId = legacyBuiltin.id
    } else if (!customProfiles.some((profile) => profile.command === legacyShell)) {
      profiles.push({ id: 'custom_legacy', name: nameFromTerminalShellCommand(legacyShell), command: legacyShell, builtin: false, detected: false })
      defaultProfileId = 'custom_legacy'
    }
  }

  if (!profiles.some((profile) => profile.id === defaultProfileId)) defaultProfileId = 'auto'
  const selectedProfile = profiles.find((profile) => profile.id === defaultProfileId) || profiles[0]

  return {
    terminalShell: selectedProfile.command,
    defaultProfileId,
    profiles,
  }
}

export async function readTerminalShellConfig() {
  return terminalShellConfigFromSettings(await readStore('settings'))
}

export async function updateTerminalShellConfig(input = {}) {
  let result
  await atomicUpdate('settings', (settings) => {
    const current = terminalShellConfigFromSettings(settings)
    const customProfiles = normalizeCustomTerminalShellProfiles(
      Array.isArray(input.profiles) ? input.profiles : current.profiles.filter((profile) => !profile.builtin),
    )
    const profiles = [...BUILTIN_TERMINAL_SHELL_PROFILES, ...customProfiles]
    let defaultProfileId = typeof input.defaultProfileId === 'string' ? input.defaultProfileId : current.defaultProfileId
    if (!profiles.some((profile) => profile.id === defaultProfileId)) defaultProfileId = 'auto'
    const selectedProfile = profiles.find((profile) => profile.id === defaultProfileId) || profiles[0]

    if (customProfiles.length > 0) settings.terminalShellProfiles = customProfiles
    else delete settings.terminalShellProfiles
    if (defaultProfileId === 'auto') delete settings.defaultTerminalShellProfileId
    else settings.defaultTerminalShellProfileId = defaultProfileId
    if (selectedProfile.command === 'auto') delete settings.terminalShell
    else settings.terminalShell = selectedProfile.command

    result = { terminalShell: selectedProfile.command, defaultProfileId, profiles }
    return settings
  })
  return result
}

export async function readTerminalShellSetting() {
  const config = await readTerminalShellConfig()
  return normalizeTerminalShell(config.terminalShell)
}

export async function updateTerminalShellSetting(value) {
  const terminalShell = normalizeTerminalShell(value)
  const builtin = BUILTIN_TERMINAL_SHELL_PROFILES.find((profile) => profile.command === terminalShell)
  const customProfiles = terminalShell === 'auto' || builtin
    ? []
    : [{ id: `custom_${randomUUID().slice(0, 8)}`, name: nameFromTerminalShellCommand(terminalShell), command: terminalShell, builtin: false, detected: false }]
  const config = await updateTerminalShellConfig({
    defaultProfileId: builtin?.id || customProfiles[0]?.id || 'auto',
    profiles: customProfiles,
  })
  return config.terminalShell
}

export async function resolveTerminalShellProfile(profileId) {
  const config = await readTerminalShellConfig()
  const selectedId = typeof profileId === 'string' && profileId ? profileId : config.defaultProfileId
  const profile = config.profiles.find((item) => item.id === selectedId)
    || config.profiles.find((item) => item.command === selectedId)
    || config.profiles.find((item) => item.id === config.defaultProfileId)
    || config.profiles[0]
  return profile
}

export function getActiveProject(config) {
  // bot 目录也是注册项目（文件工具要它的 path 当 workspaceRoot），但它不是
  // 「用户的当前项目」：activeProjectId 或 projects[0] 的兜底一旦落到 bot 上，
  // 终端默认目录、全局技能解析、无 projectId 的会话都会跑进 bot 目录里。
  // 优先返回真正的项目；实在没有（只有 bot）才退回第一个，保持原兜底语义。
  return config.projects.find((project) => project.id === config.activeProjectId && project.kind !== 'bot')
    || config.projects.find((project) => project.kind !== 'bot')
    || config.projects[0]
}

export async function setActiveProjectPath(inputPath) {
  const resolved = path.resolve(String(inputPath || ''))
  await assertDirectory(resolved)

  const now = new Date().toISOString()
  let project

  const updated = await atomicProjectConfigUpdate((config) => {
    project = config.projects.find((item) => sameProjectPath(item.path, resolved))
    // bot 目录不是用户的项目：不活化、也不改名（名字属于那个 bot）。
    // 仍然把项目原样返回，调用方（bot 会话）需要它的 path 当工具工作空间。
    if (project?.kind === 'bot') return config
    if (!project) {
      project = {
        id: randomUUID(),
        name: projectNameFromPath(resolved),
        path: resolved,
        lastOpenedAt: now,
        sortOrder: config.projects.length,
        skills: [],
        commandDir: '',
      }
      config.projects.push(project)
    } else {
      project.name = projectNameFromPath(resolved)
      project.path = resolved
      project.lastOpenedAt = now
    }

    config.activeProjectId = project.id
    // 这里曾经有一句 `if (config.projects.length > 20) config.projects = config.projects.slice(-20)`：
    // 打开第 21 个目录就会按数组下标静默删掉最前面那条项目配置，连 skills / commandDir 一起没，
    // 而 bot 目录同样登记在 projects 里（文件工具拿它当 workspaceRoot），切到的 bot 会跟着失根。
    // 项目一律保留；要「最近打开」就在展示层按 lastOpenedAt 排，别拿配置当滑动窗口。
    return config
  })

  if (project?.kind !== 'bot') {
    await ensureProjectCache(project.id)
    setWorkspaceRoot(resolved)
  }
  return { project, projects: updated.projects }
}

// Name validation shared by "create project in workspace" and any future entry.
// Rejects path separators / Windows-reserved characters / traversal names so the
// created directory always stays a direct child of the default workspace root.
const INVALID_PROJECT_NAME_CHARS = /[\\/:*?"<>|]/

function hasControlCharacter(value) {
  for (const char of value) {
    if (char.charCodeAt(0) < 32) return true
  }
  return false
}

export function validateProjectFolderName(input) {
  const name = String(input ?? '').trim()
  if (!name) {
    const error = new Error('Project name is required')
    error.statusCode = 400
    error.errorCode = 'INVALID_PROJECT_NAME'
    throw error
  }
  if (name === '.' || name === '..' || INVALID_PROJECT_NAME_CHARS.test(name) || hasControlCharacter(name)) {
    const error = new Error('Project name contains invalid characters')
    error.statusCode = 400
    error.errorCode = 'INVALID_PROJECT_NAME'
    throw error
  }
  if (name.length > 64) {
    const error = new Error('Project name is too long')
    error.statusCode = 400
    error.errorCode = 'INVALID_PROJECT_NAME'
    throw error
  }
  return name
}

// Create a directory under the default workspace root and register it as the
// active project. Keeps the "choose an existing folder" flow untouched: this is
// the only path that owns directory creation.
export async function createProjectInDefaultWorkspace(inputName) {
  const name = validateProjectFolderName(inputName)
  if (!defaultWorkspaceRoot) {
    const error = new Error('Default workspace root is not configured')
    error.statusCode = 500
    throw error
  }

  const parent = path.resolve(defaultWorkspaceRoot)
  const target = path.join(parent, name)
  // Defensive: validateProjectFolderName already rejects separators, keep the
  // containment check so a future caller cannot escape the workspace root.
  const relative = path.relative(parent, target)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    const error = new Error('Project name is required')
    error.statusCode = 400
    error.errorCode = 'INVALID_PROJECT_NAME'
    throw error
  }

  await fs.mkdir(parent, { recursive: true })
  try {
    await fs.mkdir(target, { recursive: false })
  } catch (mkdirError) {
    if (mkdirError?.code === 'EEXIST') {
      const error = new Error('Project folder already exists')
      error.statusCode = 409
      error.errorCode = 'PROJECT_FOLDER_EXISTS'
      error.projectPath = target
      throw error
    }
    if (mkdirError?.code === 'EACCES' || mkdirError?.code === 'EPERM') {
      const error = new Error('Access denied: cannot create project folder')
      error.statusCode = 403
      error.errorCode = 'PROJECT_CREATE_DENIED'
      throw error
    }
    throw mkdirError
  }

  try {
    const result = await setActiveProjectPath(target)
    return { ...result, createdPath: target }
  } catch (error) {
    // Directory was created but registration failed — surface the path so the
    // caller can offer "use existing folder" instead of leaving an orphan.
    if (error && typeof error === 'object') {
      error.createdPath = target
      error.errorCode = error.errorCode || 'PROJECT_REGISTER_FAILED'
    }
    throw error
  }
}

export async function initializeActiveProject() {
  const config = await readProjectConfig()
  const activeProject = getActiveProject(config)
  if (activeProject?.path) {
    try {
      await assertDirectory(activeProject.path)
      await ensureProjectCache(activeProject.id)
      setWorkspaceRoot(path.resolve(activeProject.path))
      return
    } catch {
      // Fall back to the app project if the stored project was removed.
    }
  }

  // No project configured — fall back to the default workspace root so global
  // conversations still have a working directory and the filesystem browser works.
  setWorkspaceRoot(defaultWorkspaceRoot)
}

export async function registeredProjectContextFromId(projectId) {
  const config = await readProjectConfig()
  const project = config.projects.find((item) => item.id === projectId)
  if (!project) {
    const error = new Error('Unknown project')
    error.statusCode = 404
    error.errorCode = 'PROJECT_NOT_FOUND'
    throw error
  }

  await assertDirectory(project.path)
  await ensureProjectCache(project.id)
  return { project, workspaceRoot: path.resolve(project.path) }
}

export async function projectContextFromId(projectId) {
  try {
    return await registeredProjectContextFromId(projectId)
  } catch (error) {
    if (error?.errorCode !== 'PROJECT_NOT_FOUND') throw error
    // Unknown or removed project (e.g. a global conversation's synthetic id) —
    // fall back to the default workspace so workspace/git REST endpoints keep
    // working for global conversations.
    return defaultGlobalWorkspaceContext()
  }
}

const WORKSPACE_MEMORY_SOURCE = 'bot workspace MEMORY.md'

/**
 * 读某个工作空间自带的 MEMORY.md。bot 的记忆就落在这儿：
 * 一个 bot 一间自己的房，记忆跟着房走，不跟全局那份混。
 */
async function readWorkspaceMemoryPrompt(workspaceRoot) {
  if (!workspaceRoot) return null
  // 与全局那份同一个开关：写侧（writeWorkspaceMemory）走 assertMemoryEnabled，
  // 读侧不跟就会变成「设置里关了记忆，bot 的提示词里还有一整段」的半开组合。
  if (!(await isGlobalMemoryEnabled())) return null

  let content = null
  try {
    content = (await fs.readFile(path.join(workspaceRoot, 'MEMORY.md'), 'utf8')).trim() || null
  } catch {
    // 还没有自己的记忆：给一份空文档。**绝不退回用户的全局记忆**——bot 在提示词里
    // 看到别人的记忆，就是这个 bug 的读侧（2026-11-16 实测：新建 bot 的
    // <global_user_memory> 里装的正是用户的偏好）。
  }
  // 形状必须和 readGlobalMemoryPrompt() 完全一致：`composeSystemPrompt()` 判的是
  // `globalMemory.enabled`，返回值是裸字符串时整段 <memory_policy> 与
  // <global_user_memory> 会被跳过——bot 写进自己的记忆，下一次醒来一个字也看不到。
  return { source: WORKSPACE_MEMORY_SOURCE, content, enabled: true }
}

async function readInstructionSources(candidates) {
  const sources = []
  const seen = new Set()

  for (const candidate of candidates) {
    const file = path.resolve(candidate.file)
    if (seen.has(file)) continue
    seen.add(file)

    try {
      const content = await fs.readFile(file, 'utf8')
      const trimmed = content.trim()
      if (trimmed) sources.push({ source: candidate.source, content: trimmed })
    } catch {
      // optional compatibility source
    }
  }

  return sources
}

function combineInstructionSources(sources) {
  return sources.map((source) => source.content).join('\n\n') || null
}

function globalInstructionCandidates() {
  const home = os.homedir()
  return [
    { file: path.join(home, '.claude', 'CLAUDE.md'), source: '~/.claude/CLAUDE.md' },
    { file: path.join(home, '.opencode', 'AGENTS.md'), source: '~/.opencode/AGENTS.md' },
    { file: path.join(dataDir, 'AGENTS.md'), source: '~/.quickforge/AGENTS.md' },
    { file: path.join(dataDir, 'agents.md'), source: '~/.quickforge/agents.md' },
  ]
}

function projectInstructionCandidates(workspaceRoot) {
  return [
    { file: path.join(workspaceRoot, 'CLAUDE.md'), source: 'CLAUDE.md' },
    { file: path.join(workspaceRoot, 'AGENTS.md'), source: 'AGENTS.md' },
    { file: path.join(workspaceRoot, 'agents.md'), source: 'agents.md' },
    { file: path.join(workspaceRoot, '.opencode', 'AGENTS.md'), source: '.opencode/AGENTS.md' },
    { file: path.join(workspaceRoot, '.quickforge', 'AGENTS.md'), source: '.quickforge/AGENTS.md' },
  ]
}

export async function buildInstructionsPayload(projectId) {
  const config = await readProjectConfig()
  let projectInstructionSources = []
  let project = projectId ? config.projects.find((item) => item.id === projectId) ?? null : null
  let projectWorkspaceRoot = null

  if (projectId) {
    try {
      const context = await projectContextFromId(projectId)
      project = context.project
      projectWorkspaceRoot = context.workspaceRoot
      projectInstructionSources = await readInstructionSources(projectInstructionCandidates(context.workspaceRoot))
    } catch {
      // project not found or inaccessible — leave projectInstructions null
    }
  }

  const globalInstructionSources = await readInstructionSources(globalInstructionCandidates())
  const globalInstructions = combineInstructionSources(globalInstructionSources)
  const projectInstructions = combineInstructionSources(projectInstructionSources)
  const globalSkills = await loadSelectedGlobalSkills(config.globalSkills)
  const projectSkills = project?.path
    ? await loadSelectedProjectSkills(project.skills, project.path)
    : []
  const activeSkills = mergeSkills(globalSkills, projectSkills)
  // Bot 有自己的 MEMORY.md，就放在它工作空间的根上。有就用它顶掉全局记忆块：
  // 一个 bot 的记忆只属于它，不该和别的 bot（或全局那份）混在一起。
  // 两条分支各自返回 { source, content, enabled }，**没有 `?? 全局` 这一层**：那层会让
  // 「还没写记忆的 bot」在提示词里看到用户的记忆，也会让「已有记忆的 bot」因为之前
  // 返回值是裸字符串而被渲染层整段跳过（2026-11-16 实测）。
  const globalMemory = project?.kind === 'bot'
    ? await readWorkspaceMemoryPrompt(projectWorkspaceRoot)
    : await readGlobalMemoryPrompt()
  const experiences = await readExperiencesPrompt().catch(() => null)
  const workingMemory = await readWorkingMemoryPrompt()
  const stripRuntimeFields = ({ rootDir: _rootDir, instructions: _instructions, location: _location, ...skill }) => skill

  return {
    workspace: project
      ? {
          id: project.id,
          name: project.name,
          root: project.path,
        }
      : (defaultWorkspaceRoot ? { name: 'workspace', root: defaultWorkspaceRoot } : null),
    global: globalInstructions,
    project: projectInstructions,
    globalSources: globalInstructionSources,
    projectSources: projectInstructionSources,
    globalMemory,
    // bot 项目的会话（kind === 'bot'）才带身份块；普通项目与全局会话不带。
    botIdentity: project?.kind === 'bot',
    experiences,
    workingMemory,
    globalSkills: globalSkills.map(stripRuntimeFields),
    projectSkills: projectSkills.map(stripRuntimeFields),
    skills: activeSkills.map(stripRuntimeFields),
  }
}

