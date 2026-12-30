import { useEffect, useRef, useState } from 'react'
import { getAppStorage } from '@/storage'
import {
  getGitWorktreeRootInfo,
  getGitWorktrees,
  openGitWorktreeRootFolder,
  pruneGitWorktreesApi,
} from '@/components/workspace/workspace-api'
import { t } from '@/lib/i18n'
import type { ProjectInfo, WorktreeNewSessionMode } from '@/lib/types'
import {
  DEFAULT_PROJECT_WORKTREE_CONFIG,
  DEFAULT_WORKTREE_SETTINGS,
  getCachedWorktreeSettings,
  loadWorktreeSettings,
  normalizeWorktreeSettings,
  saveWorktreeSettings,
  type NormalizedProjectWorktreeConfig,
  type WorktreeMergeStrategy,
  type WorktreeSettings,
  type WorktreeSubagentCleanup,
} from '@/lib/worktree-settings'
import { useProjectStore } from '@/stores/project-store'
import { WorktreeGlobalSections } from './worktree/WorktreeGlobalSections'
import { WorktreeProjectSection, type ProjectWorktreeStats } from './worktree/WorktreeProjectSection'
import { WorktreeTabHeader, type WorktreeSubTab } from './worktree/WorktreeTabHeader'
import {
  globalSettingsEqual,
  projectConfigFromDraft,
  projectConfigsEqual,
  projectDraftFromProject,
  requestWorktreeJson,
  visibleNonBotProjects,
  type GlobalWorktreeTextDraft,
  type ProjectWorktreeDraft,
} from './worktree/helpers'

const DEBOUNCE_SAVE_MS = 600

/** Git Worktree 统一设置页：管理全局默认规则与单项目覆盖及维护操作。 */
export function WorktreeSettingsTab() {
  const initialGlobal = getCachedWorktreeSettings()
  const [settings, setSettings] = useState<WorktreeSettings>(initialGlobal)
  const [globalDraft, setGlobalDraft] = useState<GlobalWorktreeTextDraft>({
    rootDir: initialGlobal.rootDir,
    branchPrefix: initialGlobal.branchPrefix,
    subagentBranchPrefix: initialGlobal.subagentBranchPrefix,
  })
  const [defaultRoot, setDefaultRoot] = useState('')
  const [effectiveRoot, setEffectiveRoot] = useState('')
  const [isLocalRequest, setIsLocalRequest] = useState(true)
  const [openingRoot, setOpeningRoot] = useState(false)

  const [projects, setProjects] = useState<ProjectInfo[]>([])
  const [selectedProject, setSelectedProject] = useState<ProjectInfo | undefined>(undefined)
  const [projectDraft, setProjectDraft] = useState<ProjectWorktreeDraft>(() => projectDraftFromProject(undefined))
  const [stats, setStats] = useState<ProjectWorktreeStats>({
    loading: false,
    isGitRepository: false,
    extraCount: 0,
    prunableCount: 0,
  })
  const [pruning, setPruning] = useState(false)

  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState<WorktreeSubTab>('global')
  const [statusMessage, setStatusMessage] = useState('')
  const [error, setError] = useState('')

  const settingsRef = useRef(settings)
  const globalDraftRef = useRef(globalDraft)
  const globalDraftDirtyRef = useRef(false)
  const globalTimerRef = useRef<number | null>(null)
  const globalSavingRef = useRef(false)
  const pendingGlobalSaveRef = useRef<WorktreeSettings | null>(null)
  const globalEditedBeforeLoadRef = useRef(false)
  const loadSeqRef = useRef(0)
  const rootInfoSeqRef = useRef(0)

  const projectRef = useRef<ProjectInfo | undefined>(selectedProject)
  const projectDraftRef = useRef<ProjectWorktreeDraft>(projectDraft)
  const lastSavedProjectConfigRef = useRef<NormalizedProjectWorktreeConfig>({
    ...DEFAULT_PROJECT_WORKTREE_CONFIG,
    copyIgnoredFiles: [],
  })
  const projectDraftDirtyRef = useRef(false)
  const projectTimerRef = useRef<number | null>(null)
  const projectSavingRef = useRef(false)
  const pendingProjectSaveRef = useRef<{ project: ProjectInfo; config: NormalizedProjectWorktreeConfig } | null>(null)
  const worktreeStatsSeqRef = useRef(0)

  const refreshRootInfo = async () => {
    const seq = ++rootInfoSeqRef.current
    try {
      const info = await getGitWorktreeRootInfo()
      if (rootInfoSeqRef.current !== seq) return
      setDefaultRoot(info.defaultRoot)
      setEffectiveRoot(info.effectiveRoot)
      setIsLocalRequest(info.isLocalRequest)
    } catch {
      void 0
    }
  }

  const loadProjectStats = async (target: ProjectInfo | undefined) => {
    const seq = ++worktreeStatsSeqRef.current
    if (!target?.id) {
      setStats({ loading: false, isGitRepository: false, extraCount: 0, prunableCount: 0 })
      return
    }
    setStats((prev) => ({ ...prev, loading: true }))
    try {
      const response = await getGitWorktrees(target.id)
      if (worktreeStatsSeqRef.current !== seq || projectRef.current?.id !== target.id) return
      const extra = response.worktrees.filter((wt) => !wt.isMain)
      const prunableCount = extra.filter((wt) => wt.prunable || !wt.exists).length
      setStats({
        loading: false,
        isGitRepository: response.isGitRepository,
        extraCount: extra.length,
        prunableCount,
      })
    } catch {
      if (worktreeStatsSeqRef.current !== seq || projectRef.current?.id !== target.id) return
      setStats({ loading: false, isGitRepository: false, extraCount: 0, prunableCount: 0 })
    }
  }

  const persistGlobalSettings = async (next: WorktreeSettings) => {
    const normalized = normalizeWorktreeSettings(next)
    if (globalSavingRef.current) {
      pendingGlobalSaveRef.current = normalized
      return
    }
    globalSavingRef.current = true
    setError('')
    try {
      const saved = await saveWorktreeSettings(getAppStorage(), normalized)
      settingsRef.current = saved
      setSettings(saved)
      setStatusMessage(t('worktreeSettingsSaved'))
      void refreshRootInfo()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    } finally {
      globalSavingRef.current = false
      const queued = pendingGlobalSaveRef.current
      if (queued) {
        pendingGlobalSaveRef.current = null
        void persistGlobalSettings(queued)
      }
    }
  }

  const clearGlobalTimer = () => {
    if (globalTimerRef.current !== null) {
      window.clearTimeout(globalTimerRef.current)
      globalTimerRef.current = null
    }
  }

  const flushGlobalDraft = () => {
    const hadPending = globalTimerRef.current !== null || globalDraftDirtyRef.current
    clearGlobalTimer()
    if (!hadPending) return
    globalDraftDirtyRef.current = false
    const draft = globalDraftRef.current
    const candidate = normalizeWorktreeSettings({
      ...settingsRef.current,
      rootDir: draft.rootDir,
      branchPrefix: draft.branchPrefix,
      subagentBranchPrefix: draft.subagentBranchPrefix,
    })
    settingsRef.current = candidate
    setSettings(candidate)
    void persistGlobalSettings(candidate)
  }

  const scheduleGlobalDraftSave = () => {
    clearGlobalTimer()
    globalTimerRef.current = window.setTimeout(() => {
      globalTimerRef.current = null
      flushGlobalDraft()
    }, DEBOUNCE_SAVE_MS)
  }

  const updateGlobalImmediate = (patch: Partial<WorktreeSettings>) => {
    globalEditedBeforeLoadRef.current = true
    const draft = globalDraftRef.current
    clearGlobalTimer()
    globalDraftDirtyRef.current = false
    const next = normalizeWorktreeSettings({
      ...settingsRef.current,
      rootDir: draft.rootDir,
      branchPrefix: draft.branchPrefix,
      subagentBranchPrefix: draft.subagentBranchPrefix,
      ...patch,
    })
    if (globalSettingsEqual(next, settingsRef.current) && patch.rootDir === undefined) {
      setSettings(next)
      return
    }
    settingsRef.current = next
    setSettings(next)
    void persistGlobalSettings(next)
  }

  const updateGlobalDraftField = <K extends keyof GlobalWorktreeTextDraft>(field: K, value: string) => {
    globalEditedBeforeLoadRef.current = true
    const nextDraft = { ...globalDraftRef.current, [field]: value }
    globalDraftRef.current = nextDraft
    globalDraftDirtyRef.current = true
    setGlobalDraft(nextDraft)
    scheduleGlobalDraftSave()
  }

  const persistProjectConfig = async (target: ProjectInfo, config: NormalizedProjectWorktreeConfig) => {
    if (projectSavingRef.current) {
      pendingProjectSaveRef.current = { project: target, config }
      return
    }
    projectSavingRef.current = true
    setError('')
    try {
      const payload = await requestWorktreeJson<{ project?: ProjectInfo; projects?: ProjectInfo[] }>(
        `/api/project/${encodeURIComponent(target.id)}/worktree-config`,
        { method: 'PUT', body: JSON.stringify({ worktree: config }) },
      )
      const nextProject = payload?.project ?? { ...target, worktree: config }
      const nextProjects = payload?.projects ? visibleNonBotProjects(payload.projects) : undefined
      setProjects((current) => {
        if (nextProjects) return nextProjects
        return current.map((item) => (item.id === nextProject.id ? nextProject : item))
      })
      const projectStore = useProjectStore.getState()
      if (nextProjects) {
        projectStore.setProjects(nextProjects)
      } else {
        projectStore.setProjects((current) => current.map((item) => (item.id === nextProject.id ? nextProject : item)))
      }
      if (projectStore.activeProject?.id === nextProject.id) {
        projectStore.setActiveProject(nextProject)
      }
      if (projectRef.current?.id === target.id) {
        projectRef.current = nextProject
        setSelectedProject(nextProject)
        lastSavedProjectConfigRef.current = config
        const currentConfig = projectConfigFromDraft(projectDraftRef.current)
        if (projectConfigsEqual(currentConfig, config)) {
          setStatusMessage(t('worktreeProjectSettingsSaved'))
        } else {
          pendingProjectSaveRef.current = { project: nextProject, config: currentConfig }
        }
      }
    } catch (err) {
      if (projectRef.current?.id === target.id) {
        setError(err instanceof Error ? err.message : t('requestFailed'))
      }
    } finally {
      projectSavingRef.current = false
      const queued = pendingProjectSaveRef.current
      if (queued) {
        pendingProjectSaveRef.current = null
        void persistProjectConfig(queued.project, queued.config)
      }
    }
  }

  const clearProjectTimer = () => {
    if (projectTimerRef.current !== null) {
      window.clearTimeout(projectTimerRef.current)
      projectTimerRef.current = null
    }
  }

  const flushProjectDraft = () => {
    const hadPending = projectTimerRef.current !== null || projectDraftDirtyRef.current
    clearProjectTimer()
    if (!hadPending) return
    projectDraftDirtyRef.current = false
    const currentProject = projectRef.current
    if (!currentProject) return
    const nextConfig = projectConfigFromDraft(projectDraftRef.current)
    if (projectConfigsEqual(nextConfig, lastSavedProjectConfigRef.current)) return
    lastSavedProjectConfigRef.current = nextConfig
    void persistProjectConfig(currentProject, nextConfig)
  }

  const scheduleProjectDraftSave = () => {
    clearProjectTimer()
    projectTimerRef.current = window.setTimeout(() => {
      projectTimerRef.current = null
      flushProjectDraft()
    }, DEBOUNCE_SAVE_MS)
  }

  const updateProjectDraftField = <K extends keyof ProjectWorktreeDraft>(field: K, value: ProjectWorktreeDraft[K], immediate = false) => {
    const nextDraft = { ...projectDraftRef.current, [field]: value }
    projectDraftRef.current = nextDraft
    projectDraftDirtyRef.current = true
    setProjectDraft(nextDraft)
    if (immediate) {
      flushProjectDraft()
    } else {
      scheduleProjectDraftSave()
    }
  }

  const handleSelectProject = (projectId: string) => {
    flushProjectDraft()
    const nextProject = projects.find((item) => item.id === projectId)
    if (!nextProject) return
    const nextDraft = projectDraftFromProject(nextProject)
    projectRef.current = nextProject
    projectDraftRef.current = nextDraft
    lastSavedProjectConfigRef.current = projectConfigFromDraft(nextDraft)
    projectDraftDirtyRef.current = false
    setSelectedProject(nextProject)
    setProjectDraft(nextDraft)
    setStatusMessage('')
    setError('')
    void loadProjectStats(nextProject)
  }

  const handleResetRootDir = () => {
    const nextDraft = { ...globalDraftRef.current, rootDir: '' }
    globalDraftRef.current = nextDraft
    setGlobalDraft(nextDraft)
    updateGlobalImmediate({ rootDir: '' })
  }

  const handleOpenRootFolder = async () => {
    if (openingRoot || !isLocalRequest) return
    flushGlobalDraft()
    setOpeningRoot(true)
    setError('')
    try {
      await openGitWorktreeRootFolder()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    } finally {
      setOpeningRoot(false)
    }
  }

  const handlePruneWorktrees = async () => {
    const current = projectRef.current
    if (!current?.id || pruning) return
    setPruning(true)
    setError('')
    try {
      const response = await pruneGitWorktreesApi(current.id)
      if (projectRef.current?.id === current.id) {
        const extra = response.worktrees.filter((wt) => !wt.isMain)
        const prunableCount = extra.filter((wt) => wt.prunable || !wt.exists).length
        setStats({
          loading: false,
          isGitRepository: response.isGitRepository,
          extraCount: extra.length,
          prunableCount,
        })
        setStatusMessage(t('worktreeSettingsPruneDone'))
      }
    } catch (err) {
      if (projectRef.current?.id === current.id) {
        setError(err instanceof Error ? err.message : t('requestFailed'))
      }
    } finally {
      setPruning(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    const seq = ++loadSeqRef.current
    globalEditedBeforeLoadRef.current = false
    void (async () => {
      try {
        const [loadedGlobal, projectPayload, rootInfo] = await Promise.all([
          loadWorktreeSettings(getAppStorage()).catch(() => ({ ...DEFAULT_WORKTREE_SETTINGS })),
          requestWorktreeJson<{ project?: ProjectInfo; projects?: ProjectInfo[] }>('/api/project')
            .catch((): { project?: ProjectInfo; projects?: ProjectInfo[] } => ({ projects: [] })),
          getGitWorktreeRootInfo().catch(() => null),
        ])
        if (cancelled || loadSeqRef.current !== seq) return
        if (!globalEditedBeforeLoadRef.current) {
          settingsRef.current = loadedGlobal
          setSettings(loadedGlobal)
          const loadedDraft = {
            rootDir: loadedGlobal.rootDir,
            branchPrefix: loadedGlobal.branchPrefix,
            subagentBranchPrefix: loadedGlobal.subagentBranchPrefix,
          }
          globalDraftRef.current = loadedDraft
          setGlobalDraft(loadedDraft)
        }
        if (rootInfo) {
          setDefaultRoot(rootInfo.defaultRoot)
          setEffectiveRoot(rootInfo.effectiveRoot)
          setIsLocalRequest(rootInfo.isLocalRequest)
        }
        const rawProjects = projectPayload?.projects ?? (projectPayload?.project ? [projectPayload.project] : [])
        const nextProjects = visibleNonBotProjects(rawProjects)
        const activeCandidate = projectPayload?.project && projectPayload.project.kind !== 'bot'
          ? projectPayload.project
          : undefined
        const nextProject = activeCandidate ?? nextProjects[0]
        const nextDraft = projectDraftFromProject(nextProject)
        setProjects(nextProjects)
        setSelectedProject(nextProject)
        projectRef.current = nextProject
        projectDraftRef.current = nextDraft
        lastSavedProjectConfigRef.current = projectConfigFromDraft(nextDraft)
        setProjectDraft(nextDraft)
        if (nextProject) {
          void loadProjectStats(nextProject)
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : t('requestFailed'))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
      flushGlobalDraft()
      flushProjectDraft()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (loading) {
    return (
      <div className="quickforge-settings-stack">
        <div className="quickforge-settings-note">{t('loading')}</div>
      </div>
    )
  }

  const handleSwitchSubTab = (next: WorktreeSubTab) => {
    if (next === activeTab) return
    flushGlobalDraft()
    flushProjectDraft()
    setActiveTab(next)
  }

  return (
    <div className="quickforge-settings-stack">
      <WorktreeTabHeader
        enabled={settings.enabled}
        activeTab={activeTab}
        onToggleEnabled={(next) => {
          if (!next) {
            flushGlobalDraft()
            flushProjectDraft()
          }
          updateGlobalImmediate({ enabled: next })
        }}
        onSelectTab={handleSwitchSubTab}
      />

      {settings.enabled ? (
        activeTab === 'global' ? (
          <WorktreeGlobalSections
            settings={settings}
            rootDirDraft={globalDraft.rootDir}
            branchPrefixDraft={globalDraft.branchPrefix}
            subagentBranchPrefixDraft={globalDraft.subagentBranchPrefix}
            defaultRoot={defaultRoot}
            effectiveRoot={effectiveRoot}
            isLocalRequest={isLocalRequest}
            openingRoot={openingRoot}
            onChangeDefaultMode={(next: WorktreeNewSessionMode) => updateGlobalImmediate({ defaultModeForNewSession: next })}
            onToggleSubagentIsolation={(next) => updateGlobalImmediate({ allowSubagentIsolation: next })}
            onChangeRootDirDraft={(next) => updateGlobalDraftField('rootDir', next)}
            onCommitGlobalDraft={flushGlobalDraft}
            onResetRootDir={handleResetRootDir}
            onOpenRootFolder={() => { void handleOpenRootFolder() }}
            onChangeBranchPrefixDraft={(next) => updateGlobalDraftField('branchPrefix', next)}
            onChangeSubagentBranchPrefixDraft={(next) => updateGlobalDraftField('subagentBranchPrefix', next)}
            onChangeDefaultMergeStrategy={(next: WorktreeMergeStrategy) => updateGlobalImmediate({ defaultMergeStrategy: next })}
            onToggleRemoveAfterMerge={(next) => updateGlobalImmediate({
              removeAfterMerge: next,
              deleteBranchAfterMerge: next ? settingsRef.current.deleteBranchAfterMerge : false,
            })}
            onToggleDeleteBranchAfterMerge={(next) => updateGlobalImmediate({ deleteBranchAfterMerge: next })}
            onChangeSubagentCleanup={(next: WorktreeSubagentCleanup) => updateGlobalImmediate({ subagentCleanup: next })}
          />
        ) : (
          <WorktreeProjectSection
            projects={projects}
            selectedProject={selectedProject}
            defaultMode={projectDraft.defaultMode}
            defaultBaseBranchDraft={projectDraft.defaultBaseBranch}
            copyIgnoredFilesDraft={projectDraft.copyIgnoredFilesText}
            setupCommandDraft={projectDraft.setupCommand}
            stats={stats}
            pruning={pruning}
            onSelectProject={handleSelectProject}
            onChangeDefaultMode={(next) => updateProjectDraftField('defaultMode', next, true)}
            onChangeBaseBranchDraft={(next) => updateProjectDraftField('defaultBaseBranch', next)}
            onChangeCopyIgnoredDraft={(next) => updateProjectDraftField('copyIgnoredFilesText', next)}
            onChangeSetupCommandDraft={(next) => updateProjectDraftField('setupCommand', next)}
            onCommitProjectDraft={flushProjectDraft}
            onPruneWorktrees={() => { void handlePruneWorktrees() }}
          />
        )
      ) : null}

      {error ? <div className="quickforge-settings-status-error">{error}</div> : null}
      {!error && statusMessage ? <div className="quickforge-settings-status-saved">{statusMessage}</div> : null}
    </div>
  )
}
