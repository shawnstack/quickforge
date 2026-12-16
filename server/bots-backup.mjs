import fs from 'node:fs/promises'
import path from 'node:path'
import {
  BOT_HEARTBEAT_TEMPLATE_FILE,
  BOT_STORE,
  botWorkspacePath,
  botsRootDir,
  ensureBotProject,
  ensureBotWorkspace,
  normalizeBotRecord,
  readBotMemory,
  writeBotHeartbeatTemplate,
  writeBotMemory,
} from './bots.mjs'
import { readStore, writeStore } from './storage.mjs'
import { logger } from './utils/logger.mjs'

async function readOptionalFile(file) {
  try {
    return await fs.readFile(file, 'utf8')
  } catch {
    return null
  }
}

function isInsideRoot(targetPath, rootPath) {
  const resolvedTarget = path.resolve(targetPath)
  const resolvedRoot = path.resolve(rootPath)
  const rel = path.relative(resolvedRoot, resolvedTarget)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/** 导出全部 bot 记录，并附带各 bot 的 MEMORY.md 与 .bot/heartbeat.md 文本快照。 */
export async function exportBotsForBackup() {
  const store = await readStore(BOT_STORE)
  const exported = {}
  for (const [botId, record] of Object.entries(store || {})) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) continue
    const workspacePath = typeof record.workspacePath === 'string' && record.workspacePath
      ? record.workspacePath
      : botWorkspacePath(record.id || botId)
    const memory = await readBotMemory({ ...record, workspacePath }).catch(() => '')
    const heartbeatTemplate = await readOptionalFile(path.join(workspacePath, BOT_HEARTBEAT_TEMPLATE_FILE))
    exported[botId] = {
      ...record,
      backupFiles: {
        ...(memory ? { memory } : {}),
        ...(typeof heartbeatTemplate === 'string' && heartbeatTemplate.trim() ? { heartbeatTemplate } : {}),
      },
    }
  }
  return exported
}

/** 从备份恢复 bot 记录、本机目录文件与 kind='bot' 项目注册。 */
export async function restoreBotsFromBackup(incomingBots, options = {}) {
  const mode = options.mode === 'merge' ? 'merge' : 'replace'
  const currentStore = mode === 'merge' ? await readStore(BOT_STORE) : {}
  const nextStore = mode === 'merge' && currentStore && typeof currentStore === 'object'
    ? { ...currentStore }
    : {}
  const rootDir = botsRootDir()

  for (const [entryKey, rawRecord] of Object.entries(incomingBots || {})) {
    if (!rawRecord || typeof rawRecord !== 'object' || Array.isArray(rawRecord)) continue
    const { backupFiles, ...recordWithoutFiles } = rawRecord
    const botId = typeof recordWithoutFiles.id === 'string' && recordWithoutFiles.id
      ? recordWithoutFiles.id
      : entryKey
    const rawWorkspace = typeof recordWithoutFiles.workspacePath === 'string' ? recordWithoutFiles.workspacePath : ''
    const resolvedWorkspace = rawWorkspace && isInsideRoot(rawWorkspace, rootDir)
      ? rawWorkspace
      : botWorkspacePath(botId)

    let normalized
    try {
      normalized = normalizeBotRecord({
        ...recordWithoutFiles,
        id: botId,
        workspacePath: resolvedWorkspace,
      })
    } catch (error) {
      logger.warn(`Skipped invalid bot entry during backup restore (${botId}):`, error)
      continue
    }

    await ensureBotWorkspace(normalized)
    if (backupFiles && typeof backupFiles === 'object') {
      if (typeof backupFiles.memory === 'string') {
        await writeBotMemory(normalized, backupFiles.memory)
      }
      if (typeof backupFiles.heartbeatTemplate === 'string') {
        await writeBotHeartbeatTemplate(normalized, backupFiles.heartbeatTemplate)
      }
    }

    const { project } = await ensureBotProject({
      name: normalized.name,
      workspacePath: normalized.workspacePath,
    })
    nextStore[normalized.id] = {
      ...normalized,
      projectId: project.id,
    }
  }

  await writeStore(BOT_STORE, nextStore)
  return nextStore
}
