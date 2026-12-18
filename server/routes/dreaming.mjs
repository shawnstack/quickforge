import { decodeSegment, readJsonBody, sendJson } from '../utils/response.mjs'
import { createDreamingRepository } from '../sqlite/dreaming-repository.mjs'
import { normalizeDreamingSettings, readDreamingSettings, saveDreamingSettings } from '../dreaming/settings.mjs'
import { isDreamingRunning, modelLabelOf, nextScheduledRunAt, resolveDreamingModel, runDreaming } from '../dreaming/runner.mjs'
import { restoreMemorySnapshot } from '../dreaming/snapshot.mjs'
import { listModelCatalog, modelReferenceFromSnapshot, resolveModelBinding } from '../model-catalog.mjs'
import { readGlobalMemory } from '../global-memory.mjs'
import {
  listArchivedExperiences,
  openExperience,
  openExperiencesFolder,
  queryExperiences,
  readExperienceIndex,
  resolveExperienceUsageRepository,
} from '../experiences.mjs'
import { parseLocalDateTimeMs } from '../note-store.mjs'
import { logger } from '../utils/logger.mjs'

const MAX_DREAMING_REQUEST_BYTES = 32 * 1024

const RESTORE_FAILED_PRESERVED = '恢复失败：记忆目录恢复未完成；快照仍然完整，可以直接重试使 notes 和 experiences 一致。'
const RESTORE_FAILED_UNCERTAIN = '恢复失败：记忆目录可能处于部分恢复状态，请先对照这一轮的快照确认内容，再决定是否重试。'

function requestError(message, statusCode = 400) {
  const error = new Error(message)
  error.statusCode = statusCode
  return error
}

function assertLocalExternalAction(context) {
  if (!context || context.isLocalRequest === true) return
  throw requestError('Opening applications is only allowed from this computer', 403)
}

/**
 * Turn a rollback failure into the answer the user sees.
 *
 * 4xx keep their own message and code: "the snapshot is gone" is a fact the user can
 * act on, not a server fault. Everything else is a 500 whose text says what happened
 * to the files — and carries no path and no stack, because the reason from `fs` does.
 */
function restoreFailure(error) {
  const status = error?.statusCode
  if (typeof status === 'number' && status >= 400 && status < 500) return error
  logger.warn('Dreaming restore failed:', error?.cause instanceof Error ? error.cause.message : error?.message || error)
  const preserved = error?.targetPreserved === true
  const wrapped = requestError(preserved ? RESTORE_FAILED_PRESERVED : RESTORE_FAILED_UNCERTAIN, 500)
  wrapped.errorCode = 'dreaming_restore_failed'
  wrapped.cause = error
  return wrapped
}

function pagination(url) {
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1)
  const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize')) || 20))
  return { page, pageSize, offset: (page - 1) * pageSize }
}

async function overview(repository, options = {}) {
  const settings = await readDreamingSettings()
  const resolved = await resolveDreamingModel(settings)
  const models = await listModelCatalog().catch(() => [])
  const index = await readExperienceIndex(options).catch(() => ({ markdown: '', entries: [] }))
  const experiences = Array.isArray(index.entries) ? index.entries : []
  return {
    settings,
    model: {
      effective: modelLabelOf(resolved.model),
      source: resolved.source,
      available: models.map((model) => ({
        id: model.id,
        provider: model.provider,
        name: model.name || model.id,
        ref: modelReferenceFromSnapshot(model),
      })),
    },
    running: isDreamingRunning(),
    nextRunAt: settings.nextRunAt,
    lastRun: repository.latestRun(),
    counts: {
      experiences: experiences.length,
      candidateSkills: experiences.filter((entry) => entry.candidateSkill).length,
      runs: repository.countRuns(),
    },
    experienceIndex: index.markdown,
    manual: (await readGlobalMemory()).markdown,
  }
}

export async function handleDreamingApi(req, res, url, options = {}) {
  const repository = createDreamingRepository()
  const parts = url.pathname.split('/').filter(Boolean)
  const rest = parts.slice(2)

  if (rest.length === 0) {
    if (req.method === 'GET') {
      sendJson(res, 200, await overview(repository, options))
      return
    }
    throw requestError('Method not allowed', 405)
  }

  if (rest[0] === 'settings') {
    if (req.method === 'GET') {
      sendJson(res, 200, await readDreamingSettings())
      return
    }
    if (req.method === 'PUT') {
      const body = await readJsonBody(req, MAX_DREAMING_REQUEST_BYTES)
      if (!body || typeof body !== 'object') throw requestError('Dreaming settings payload is required.')
      if (body.modelRef) {
        await resolveModelBinding({ modelRef: body.modelRef }, { context: { source: 'dreaming' }, forExecution: true })
      }
      const current = await readDreamingSettings()
      const next = normalizeDreamingSettings({ ...current, ...body })
      if (next.enabled) {
        const needsSchedule = !current.enabled
          || current.executeTime !== next.executeTime
          || !next.nextRunAt
        if (needsSchedule) next.nextRunAt = nextScheduledRunAt(next.executeTime, new Date())
      } else {
        next.nextRunAt = null
      }
      sendJson(res, 200, await saveDreamingSettings(next))
      return
    }
    throw requestError('Method not allowed', 405)
  }

  if (rest[0] === 'run') {
    if (req.method !== 'POST') throw requestError('Method not allowed', 405)
    if (isDreamingRunning()) throw requestError('Dreaming is already running.', 409)
    const settings = await readDreamingSettings()
    if (!settings.enabled) throw requestError('Dreaming is disabled in Settings.', 403)
    const result = await runDreaming({ trigger: 'manual' })
    if (result.skipped) {
      sendJson(res, 200, { skipped: true, reason: result.reason, run: result.run ?? null })
      return
    }
    sendJson(res, 200, { skipped: false, run: result.run ?? null, error: result.error ?? null })
    return
  }

  if (rest[0] === 'experiences') {
    if (rest.length === 2 && rest[1] === 'open') {
      if (req.method !== 'POST') throw requestError('Method not allowed', 405)
      assertLocalExternalAction(options.requestContext)
      const body = await readJsonBody(req, MAX_DREAMING_REQUEST_BYTES)
      const name = typeof body?.name === 'string' ? body.name.trim() : ''
      if (!name) throw requestError('Experience name is required.')
      sendJson(res, 200, await openExperience(options, name))
      return
    }
    if (rest.length === 2 && rest[1] === 'open-folder') {
      if (req.method !== 'POST') throw requestError('Method not allowed', 405)
      assertLocalExternalAction(options.requestContext)
      sendJson(res, 200, await openExperiencesFolder(options))
      return
    }
    if (req.method !== 'GET') throw requestError('Method not allowed', 405)
    if (rest.length === 1) {
      const { page: requestedPage, pageSize, offset } = pagination(url)
      const query = String(url.searchParams.get('query') ?? '').trim()
      let page = requestedPage
      let paged = await queryExperiences(options, {
        query,
        sort: 'activity',
        offset,
        limit: pageSize,
      })
      if (paged.total > 0 && offset >= paged.total) {
        page = Math.max(1, Math.ceil(paged.total / pageSize))
        paged = await queryExperiences(options, {
          query,
          sort: 'activity',
          offset: (page - 1) * pageSize,
          limit: pageSize,
        })
      }
      const [index, archivedEntries, usageRepo] = await Promise.all([
        readExperienceIndex(options).catch(() => ({ markdown: '' })),
        listArchivedExperiences(options).catch(() => []),
        resolveExperienceUsageRepository(options),
      ])
      let usage = new Map()
      try {
        usage = usageRepo?.listUsage?.() || new Map()
      } catch {
        usage = new Map()
      }
      sendJson(res, 200, {
        experiences: paged.notes.map((entry) => {
          const seen = usage.get(entry.name)
          const footerCalls = entry.recall?.calls ?? 0
          const footerReadAt = parseLocalDateTimeMs(entry.recall?.lastRecalled)
          const readCount = Math.max(seen?.readCount ?? 0, footerCalls)
          const lastReadAt = Math.max(seen?.lastReadAt ?? 0, footerReadAt) || null
          return {
            ...entry,
            readCount,
            lastReadAt,
          }
        }),
        page,
        pageSize,
        total: paged.total,
        query,
        index: index.markdown,
        archived: archivedEntries.length,
      })
      return
    }
    throw requestError('Not found', 404)
  }

  if (rest[0] === 'runs') {
    if (req.method !== 'GET' && rest.length < 2) throw requestError('Method not allowed', 405)
    if (rest.length === 1) {
      const { page, pageSize, offset } = pagination(url)
      const runs = repository.listRuns({ limit: pageSize, offset })
      sendJson(res, 200, { runs, page, pageSize, total: repository.countRuns() })
      return
    }
    if (rest[2] === 'restore') {
      if (req.method !== 'POST') throw requestError('Method not allowed', 405)
      const run = repository.findRun(decodeSegment(rest[1]))
      if (!run) throw requestError('Dreaming run not found.', 404)
      let restored
      try {
        restored = await restoreMemorySnapshot(run.id)
      } catch (error) {
        throw restoreFailure(error)
      }
      sendJson(res, 200, { restored, run })
      return
    }
    if (req.method !== 'GET') throw requestError('Method not allowed', 405)
    const run = repository.findRun(decodeSegment(rest[1]))
    if (!run) throw requestError('Dreaming run not found.', 404)
    sendJson(res, 200, { run })
    return
  }

  throw requestError('Not found', 404)
}
