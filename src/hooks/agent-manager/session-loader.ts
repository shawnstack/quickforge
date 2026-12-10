import type { MutableRefObject } from 'react'
import type { ThinkingLevel } from '@earendil-works/pi-agent-core'
import type { Api, Model } from '@earendil-works/pi-ai'
import { logger } from '@/lib/logger'
import { ServerAgent } from '@/lib/server-agent'
import {
  loadActiveThinkingLevel,
  normalizeModelForProvider,
  resolveConfiguredModel,
  resolveNewSessionModel,
  resolveNewSessionThinkingLevel,
} from '@/lib/pi-chat'
import type { ChatScope, ProjectInfo } from '@/lib/types'
import { showAlert } from '@/components/ui/confirm-dialog'
import { t } from '@/lib/i18n'
import type { PiStorageInstance } from './types'

type RestoredSessionSnapshot = Awaited<ReturnType<typeof ServerAgent.restore>>['snapshot']

/** Syncs the browser URL session query parameter without triggering navigation. */
export function syncSessionUrl(sessionId?: string): void {
  const url = new URL(window.location.href)
  if (sessionId) url.searchParams.set('session', sessionId)
  else url.searchParams.delete('session')
  window.history.replaceState({}, '', url)
}

/** Resolves the effective model and thinking level for a newly created or deferred session. */
export async function resolveSessionModelAndThinking(params: {
  storage: PiStorageInstance | null
  requestedModel?: Model<Api>
  requestedThinkingLevel?: ThinkingLevel
  fallbackModel: Model<Api>
  preservesBoundModel: boolean
}): Promise<{ model: Model<Api>; thinkingLevel: ThinkingLevel }> {
  const { storage, requestedModel, requestedThinkingLevel, fallbackModel, preservesBoundModel } = params
  const requestedOrDefaultModel = requestedModel ?? fallbackModel
  const model = preservesBoundModel
    ? storage
      ? await resolveConfiguredModel(storage, requestedOrDefaultModel)
      : normalizeModelForProvider(requestedOrDefaultModel)
    : await resolveNewSessionModel(storage, requestedOrDefaultModel)
  const savedThinkingLevel = storage ? await loadActiveThinkingLevel(storage) : null
  const thinkingLevel = requestedThinkingLevel
    ?? resolveNewSessionThinkingLevel(model, savedThinkingLevel)
  return { model, thinkingLevel }
}

/** Loads a session via the lightweight view endpoint and falls back to full restore on failure. */
export async function loadOrRestoreServerAgent(
  sessionId: string,
  signal: AbortSignal,
  isLatestRequest: () => boolean,
): Promise<{ agent: ServerAgent; snapshot: RestoredSessionSnapshot; loadedViaView: boolean } | null> {
  let restoredAgent: ServerAgent
  let snapshot: RestoredSessionSnapshot
  let loadedViaView = false

  try {
    const loaded = await ServerAgent.loadView(sessionId, { signal })
    restoredAgent = loaded.agent
    snapshot = loaded.snapshot
    loadedViaView = true
  } catch (error) {
    if (signal.aborted || !isLatestRequest()) return null
    logger.debug('Session view unavailable, falling back to restore:', error)
    try {
      const restored = await ServerAgent.restore(sessionId, { signal })
      restoredAgent = restored.agent
      snapshot = restored.snapshot
    } catch (restoreError) {
      if (signal.aborted || !isLatestRequest()) return null
      logger.error('Failed to restore session:', restoreError)
      return null
    }
  }

  if (!isLatestRequest()) {
    restoredAgent.dispose()
    return null
  }

  return { agent: restoredAgent, snapshot, loadedViaView }
}

/** Ensures the active project matches a restored project-scoped session, disposing on failure or staleness. */
export async function resolveRestoredSessionProject(params: {
  scope: ChatScope
  scopedProjectId?: string
  restoredAgent: ServerAgent
  activeProjectRef: MutableRefObject<ProjectInfo | undefined>
  switchActiveProject: (projectId: string) => Promise<ProjectInfo>
  isLatestRequest: () => boolean
}): Promise<{ ok: true; project: ProjectInfo | undefined } | { ok: false }> {
  const { scope, scopedProjectId, restoredAgent, activeProjectRef, switchActiveProject, isLatestRequest } = params
  let project: ProjectInfo | undefined

  if (scope === 'project' && scopedProjectId) {
    if (activeProjectRef.current?.id !== scopedProjectId) {
      try {
        project = await switchActiveProject(scopedProjectId)
      } catch (error) {
        restoredAgent.dispose()
        logger.error('Failed to switch project for session:', error)
        if (isLatestRequest()) void showAlert(t('projectSwitchFailed'))
        return { ok: false }
      }
    } else {
      project = activeProjectRef.current
    }
  }

  if (!isLatestRequest()) {
    restoredAgent.dispose()
    return { ok: false }
  }

  return { ok: true, project }
}
