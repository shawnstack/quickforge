import { useCallback, useEffect, useMemo, useState } from 'react'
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
  filterDreamingExperiences,
  type DreamingTabView,
} from './dreaming-helpers'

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
  const [experienceQuery, setExperienceQuery] = useState('')
  const [experiencePage, setExperiencePage] = useState(1)
  const [indexOpen, setIndexOpen] = useState(false)
  const [openingExperience, setOpeningExperience] = useState('')
  const [openingFolder, setOpeningFolder] = useState(false)
  const [experienceError, setExperienceError] = useState('')

  const settings = overview?.settings
  const busy = saving || running

  const loadOverview = useCallback(async () => {
    const next = await fetchDreamingOverview()
    setOverview(next)
    setRunning(next.running)
    return next
  }, [])

  const loadRuns = useCallback(async (page: number) => {
    const payload = await fetchDreamingRuns(page, DREAMING_PAGE_SIZE)
    setRuns(payload.runs)
    setRunTotal(payload.total)
    setRunPage(payload.page)
  }, [])

  const loadExperiences = useCallback(async () => {
    const payload = await fetchDreamingExperiences()
    setExperiences(payload.experiences)
  }, [])

  useEffect(() => {
    void (async () => {
      try {
        await Promise.all([loadOverview(), loadRuns(1), loadExperiences()])
      } catch (err) {
        setError(err instanceof Error ? err.message : t('requestFailed'))
      } finally {
        setLoading(false)
      }
    })()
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
      await Promise.all([loadRuns(1), loadExperiences()])
      setExperiencePage(1)
      if (!result.skipped) setView('runs')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    } finally {
      setRunning(false)
    }
  }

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

  const filteredExperiences = useMemo(
    () => filterDreamingExperiences(experiences, experienceQuery),
    [experienceQuery, experiences],
  )

  const totalExperiencePages = Math.max(1, Math.ceil(filteredExperiences.length / DREAMING_PAGE_SIZE))
  const experiencePageSafe = Math.min(experiencePage, totalExperiencePages)
  const pagedExperiences = filteredExperiences.slice(
    (experiencePageSafe - 1) * DREAMING_PAGE_SIZE,
    experiencePageSafe * DREAMING_PAGE_SIZE,
  )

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
    setExperienceQuery,
    setExperiencePage,
    indexOpen,
    setIndexOpen,
    openingExperience,
    openingFolder,
    experienceError,
    filteredExperiences,
    pagedExperiences,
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
