import { readScheduledTasksForBackup, restoreScheduledTasks } from '../../scheduled-runs-backup.mjs'
import { restoreBotsFromBackup } from '../../bots-backup.mjs'
import { restoreShareStateSnapshot } from '../../share-backup.mjs'
import { restoreLanAccessStateSnapshot } from '../../lan-access-backup.mjs'
import { refreshAllSessionModels } from '../../agent-manager.mjs'
import { logger } from '../../utils/logger.mjs'
import { readStore, writeStore } from '../../storage.mjs'
import { countKeys, localProjectIds, pauseScheduledTasksWithMissingProjects } from './constants.mjs'

// Merge two plain-object stores: backup entries override local on key collision,
// local-only keys are preserved.
export function mergeRecordStore(localValue, backupValue) {
  return { ...(localValue && typeof localValue === 'object' ? localValue : {}), ...backupValue }
}

export async function restoreSettingsSections(sections, mode = 'replace') {
  const merge = mode === 'merge'
  const summary = {}

  if (sections.settings !== undefined) {
    const value = merge ? mergeRecordStore(await readStore('settings'), sections.settings) : sections.settings
    await writeStore('settings', value)
    summary.settings = countKeys(value)
  }

  if (sections.mcp !== undefined) {
    const value = merge ? mergeRecordStore(await readStore('mcp'), sections.mcp) : sections.mcp
    await writeStore('mcp', value)
    summary.mcp = Array.isArray(value?.mcpServers) ? value.mcpServers.length : countKeys(value)
  }

  if (sections.providerKeys !== undefined) {
    const value = merge ? mergeRecordStore(await readStore('provider-keys'), sections.providerKeys) : sections.providerKeys
    await writeStore('provider-keys', value)
    summary.providerKeys = countKeys(value)
  }

  if (sections.customProviders !== undefined) {
    const value = merge ? mergeRecordStore(await readStore('custom-providers'), sections.customProviders) : sections.customProviders
    await writeStore('custom-providers', value)
    try {
      await refreshAllSessionModels()
    } catch (error) {
      logger.error('Failed to refresh session models after restoring custom providers:', error)
    }
    summary.customProviders = countKeys(value)
  }

  if (sections.scheduledTasks !== undefined) {
    const projectIds = await localProjectIds()
    const safeTasks = pauseScheduledTasksWithMissingProjects(sections.scheduledTasks, projectIds)
    const value = merge ? mergeRecordStore(await readScheduledTasksForBackup(), safeTasks) : safeTasks
    await restoreScheduledTasks(value, { mode: 'replace' })
    summary.scheduledTasks = countKeys(value)
  }

  if (sections.bots !== undefined) {
    const value = await restoreBotsFromBackup(sections.bots, { mode })
    summary.bots = countKeys(value)
  }

  return summary
}

export async function restoreShareAndLanSections(sections, mode = 'replace') {
  const summary = {}

  if (sections.shares !== undefined) {
    try {
      const restored = await restoreShareStateSnapshot({ shares: sections.shares }, { mode })
      summary.shares = restored.shares
    } catch (error) {
      if (error instanceof TypeError) error.statusCode = 400
      throw error
    }
  }

  if (sections.lanAccess !== undefined) {
    try {
      const restored = await restoreLanAccessStateSnapshot({ lanAccess: sections.lanAccess }, { mode })
      summary.lanAccess = restored.lanAccess
    } catch (error) {
      if (error instanceof TypeError) error.statusCode = 400
      throw error
    }
  }

  return summary
}
