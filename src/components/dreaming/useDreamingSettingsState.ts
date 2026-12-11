import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '@/lib/i18n'
import {
  fetchDreamingExperiences,
  fetchDreamingOverview,
  fetchDreamingRuns,
  openDreamingExperience,
  openDreamingExperiencesFolder,
  saveDreamingSettings,
  triggerDreamingRun,
  type DreamingExperience,
  type DreamingOverview,
  type DreamingRun,
  type DreamingSettings,
} from './dreaming-data'
import {
  buildDreamingLanguageOptions,
  buildDreamingModelOptions,
  DREAMING_PAGE_SIZE,
  type DreamingTabView,
} from './dreaming-helpers'

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/** Manage state, data loading, pagination, and actions for DreamingSettingsTab. */
export function useDreamingSettingsState() {
  const [overview, setOverview] = useState<DreamingOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [view, setView] = useState<DreamingTabView>('experiences')

  const [runs, setRuns] = useState<DreamingRun[]>([])
  const [runPage, setRunPage] = useState(1)
  const [runTotal, setRunTotal] = useState(0)
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)

  const [experiences, setExperiences] = useState<DreamingExperience[]>([])
  const [experienceTotal, setExperienceTotal] = useState(0)
  const [experienceQuery, setExperienceQuery] = useState('')
  const [experiencePage, setExperiencePage] = useState(1)
  const [indexOpen, setIndexOpen] = useState(false)
  const [openingExperience, setOpeningExperience] = useState('')
  const [openingFolder, setOpeningFolder] = useState(false)
  const [experienceError, setExperienceError] = useState('')

  const runRequestIdRef = useRef(0)
  const experienceRequestIdRef = useRef(0)
  const experienceAbortRef = useRef<AbortController | null>(null)

  const settings = overview?.settings
  const busy = saving || running

  const loadOverview = useCallback(async () => {
    const next = await fetchDreamingOverview()
    setOverview(next)
    setRunning(next.running)
    return next
  }, [])

  const loadRuns = useCallback(async (page: number) => {
    const requestId = ++runRequestIdRef.current
    const payload = await fetchDreamingRuns(page, DREAMING_PAGE_SIZE)
    if (requestId !== runRequestIdRef.current) return
    setRuns(payload.runs)
    setRunTotal(payload.total)
    setRunPage(payload.page)
  }, [])

  const loadExperiences = useCallback(async (page: number, query: string) => {
    const requestId = ++experienceRequestIdRef.current
    experienceAbortRef.current?.abort()
    const controller = new AbortController()
    experienceAbortRef.current = controller
    try {
      const payload = await fetchDreamingExperiences(page, DREAMING_PAGE_SIZE, query, controller.signal)
      if (requestId !== experienceRequestIdRef.current) return
      setExperiences(payload.experiences)
      setExperienceTotal(typeof payload.total === 'number' ? payload.total : payload.experiences.length)
      setExperiencePage(typeof payload.page === 'number' ? payload.page : page)
      setExperienceError('')
    } catch (err) {
      if (isAbortError(err) || requestId !== experienceRequestIdRef.current) return
      setExperienceError(err instanceof Error ? err.message : t('requestFailed'))
    } finally {
      if (experienceAbortRef.current === controller) {
        experienceAbortRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    void (async () => {
      try {
        await Promise.all([loadOverview(), loadRuns(1), loadExperiences(1, '')])
      } catch (err) {
        setError(err instanceof Error ? err.message : t('requestFailed'))
      } finally {
        setLoading(false)
      }
    })()
    return () => {
      runRequestIdRef.current += 1
      experienceRequestIdRef.current += 1
      experienceAbortRef.current?.abort()
      experienceAbortRef.current = null
    }
  }, [loadExperiences, loadOverview, loadRuns])

  const updateSettings = async (patch: Partial<DreamingSettings>) => {
    setSaving(true)
    setMessage('')
    setError('')
    try {
      await saveDreamingSettings(patch)
      await loadOverview()
      setMessage(t('dreamingSaved'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    } finally {
      setSaving(false)
    }
  }

  const runNow = async () => {
    setRunning(true)
    setMessage('')
    setError('')
    try {
      const result = await triggerDreamingRun()
      setMessage(result.skipped ? t('dreamingRunSkipped') : t('dreamingRunQueued'))
      await loadOverview()
      await Promise.all([loadRuns(1), loadExperiences(1, experienceQuery)])
      if (!result.skipped) setView('runs')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    } finally {
      setRunning(false)
    }
  }

  const changeExperiencePage = useCallback((page: number) => {
    const nextPage = Math.max(1, page)
    setExperiencePage(nextPage)
    void loadExperiences(nextPage, experienceQuery)
  }, [experienceQuery, loadExperiences])

  const changeExperienceQuery = useCallback((nextQuery: string) => {
    setExperienceQuery(nextQuery)
    setExperiencePage(1)
    void loadExperiences(1, nextQuery)
  }, [loadExperiences])

  const revealExperience = async (name: string) => {
    setOpeningExperience(name)
    setExperienceError('')
    try {
      await openDreamingExperience(name)
    } catch (err) {
      setExperienceError(err instanceof Error ? err.message : t('requestFailed'))
    } finally {
      setOpeningExperience('')
    }
  }

  const revealExperiencesFolder = async () => {
    setOpeningFolder(true)
    setExperienceError('')
    try {
      await openDreamingExperiencesFolder()
    } catch (err) {
      setExperienceError(err instanceof Error ? err.message : t('requestFailed'))
    } finally {
      setOpeningFolder(false)
    }
  }

  const totalExperiencePages = Math.max(1, Math.ceil(experienceTotal / DREAMING_PAGE_SIZE))
  const experiencePageSafe = Math.min(experiencePage, totalExperiencePages)

  const modelOptions = useMemo(() => buildDreamingModelOptions(overview), [overview])
  const languageOptions = useMemo(() => buildDreamingLanguageOptions(), [])
  const totalRunPages = Math.max(1, Math.ceil(runTotal / DREAMING_PAGE_SIZE))

  return {
    overview,
    settings,
    loading,
    saving,
    running,
    busy,
    message,
    error,
    view,
    setView,
    runs,
    runPage,
    totalRunPages,
    selectedRunId,
    setSelectedRunId,
    experienceQuery,
    changeExperienceQuery,
    changeExperiencePage,
    indexOpen,
    setIndexOpen,
    openingExperience,
    openingFolder,
    experienceError,
    experienceTotal,
    pagedExperiences: experiences,
    experiencePageSafe,
    totalExperiencePages,
    modelOptions,
    languageOptions,
    loadRuns,
    updateSettings,
    runNow,
    revealExperience,
    revealExperiencesFolder,
  }
}
