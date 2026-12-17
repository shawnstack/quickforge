import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Check, Folder, Loader2, Plus, Search, X } from 'lucide-react'
import { MobileBottomSheet } from '@/components/ui/mobile-bottom-sheet'
import { useMobileViewport } from '@/hooks/useMobileViewport'
import { NewChatProjectBranchControl, type NewChatBranchMenuOptions } from './NewChatProjectBranchControl'
import { NewChatProjectWorktreeControl } from './NewChatProjectWorktreeControl'
import type { ProjectInfo, SessionWorktreeRequest } from '@/lib/types'
import { useWorktreeSettings } from '@/lib/worktree-settings'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
type NewChatProjectPickerProps = {
  projects: ProjectInfo[]
  selectedProject?: ProjectInfo
  branch?: string
  branchMenu?: NewChatBranchMenuOptions
  worktreeRequest?: SessionWorktreeRequest | null
  onChangeWorktreeRequest?: (next: SessionWorktreeRequest | null) => void
  workspacePath?: string
  onSelectProject: (project: ProjectInfo) => void
  onClearProject: () => void
  onNewProject: () => void
  onCreateProject?: (name: string) => Promise<ProjectInfo | undefined>
  className?: string
}

const PROJECT_NAME_INVALID_CHARS = /[\\/:*?"<>|]/
const PROJECT_NAME_MAX_LENGTH = 64

function hasControlCharacter(value: string) {
  for (const char of value) {
    if (char.charCodeAt(0) < 32) return true
  }
  return false
}

export function NewChatProjectPicker({
  projects,
  selectedProject,
  branch,
  branchMenu,
  worktreeRequest = null,
  onChangeWorktreeRequest,
  workspacePath,
  onSelectProject,
  onClearProject,
  onNewProject,
  onCreateProject,
  className,
}: NewChatProjectPickerProps) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLSpanElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties>()
  const [branchMenuOpen, setBranchMenuOpen] = useState(false)
  const [worktreeMenuOpen, setWorktreeMenuOpen] = useState(false)
  const [view, setView] = useState<'list' | 'create'>('list')
  const [projectName, setProjectName] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string>('')
  const nameInputRef = useRef<HTMLInputElement | null>(null)
  const isMobileViewport = useMobileViewport()
  const worktreeSettings = useWorktreeSettings()
  const shownProject = selectedProject
  const selectedProjectId = shownProject?.id
  const shownBranch = selectedProjectId ? branch?.trim() || undefined : undefined

  const filteredProjects = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return projects
    return projects.filter((project) => {
      const name = project.name.toLowerCase()
      const path = project.path.toLowerCase()
      return name.includes(keyword) || path.includes(keyword)
    })
  }, [projects, query])

  const trimmedProjectName = projectName.trim()
  const nameValidation = useMemo(() => {
    if (!trimmedProjectName) return { ok: false, error: '' }
    if (
      trimmedProjectName === '.'
      || trimmedProjectName === '..'
      || PROJECT_NAME_INVALID_CHARS.test(trimmedProjectName)
      || hasControlCharacter(trimmedProjectName)
    ) {
      return { ok: false, error: t('projectNameInvalid') }
    }
    if (trimmedProjectName.length > PROJECT_NAME_MAX_LENGTH) {
      return { ok: false, error: t('projectNameTooLong') }
    }
    const duplicate = projects.find(
      (project) => project.name.toLowerCase() === trimmedProjectName.toLowerCase(),
    )
    if (duplicate) return { ok: false, error: t('projectFolderExists'), duplicate }
    return { ok: true, error: '' }
  }, [projects, trimmedProjectName])

  const workspacePreview = useMemo(() => {
    if (!workspacePath) return trimmedProjectName
    const normalized = workspacePath.replace(/[\\/]+$/, '')
    return `${normalized}/${trimmedProjectName || '…'}`
  }, [trimmedProjectName, workspacePath])

  const updatePopoverPosition = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const width = Math.min(350, window.innerWidth - 24)
    const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12)
    const spaceBelow = window.innerHeight - rect.bottom - 18
    const spaceAbove = rect.top - 18
    if (spaceBelow >= 240 || spaceBelow >= spaceAbove) {
      setPopoverStyle({
        position: 'fixed',
        left,
        top: Math.max(12, rect.bottom + 8),
        width,
        maxHeight: Math.max(180, Math.floor(spaceBelow)),
        transformOrigin: 'top left',
      })
      return
    }
    setPopoverStyle({
      position: 'fixed',
      left,
      bottom: Math.max(12, window.innerHeight - rect.top + 10),
      width,
      maxHeight: Math.max(180, Math.floor(spaceAbove)),
      transformOrigin: 'bottom left',
    })
  }, [])

  useEffect(() => {
    if (!open || isMobileViewport) return undefined
    updatePopoverPosition()
    const handleUpdate = () => updatePopoverPosition()
    window.addEventListener('resize', handleUpdate)
    window.addEventListener('scroll', handleUpdate, true)
    return () => {
      window.removeEventListener('resize', handleUpdate)
      window.removeEventListener('scroll', handleUpdate, true)
    }
  }, [open, isMobileViewport, updatePopoverPosition])

  useEffect(() => {
    if (!open || isMobileViewport) return undefined

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (!rootRef.current?.contains(target) && !popoverRef.current?.contains(target)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }

    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open, isMobileViewport])

  const handleSelectProject = (project: ProjectInfo) => {
    setOpen(false)
    setBranchMenuOpen(false)
    onSelectProject(project)
  }

  const handleSelectDirectory = () => {
    setOpen(false)
    setBranchMenuOpen(false)
    onNewProject()
  }

  const resetCreateForm = useCallback(() => {
    setProjectName('')
    setCreateError('')
    setCreating(false)
  }, [])

  const openCreateView = useCallback(() => {
    resetCreateForm()
    setView('create')
    window.setTimeout(() => nameInputRef.current?.focus(), 0)
  }, [resetCreateForm])

  const backToProjectList = useCallback(() => {
    resetCreateForm()
    setView('list')
  }, [resetCreateForm])

  const handleCreateProject = useCallback(async () => {
    if (!onCreateProject || creating || !nameValidation.ok) return
    const name = trimmedProjectName
    setCreating(true)
    setCreateError('')
    try {
      const project = await onCreateProject(name)
      if (project) {
        resetCreateForm()
        setView('list')
        setQuery('')
        setOpen(false)
        setBranchMenuOpen(false)
        onSelectProject(project)
      }
    } catch (error) {
      const code = (error as { code?: string })?.code
      const message =
        code === 'PROJECT_FOLDER_EXISTS'
          ? t('projectFolderExists')
          : code === 'INVALID_PROJECT_NAME'
            ? t('projectNameInvalid')
            : (error as Error)?.message || t('createProjectFailed')
      setCreateError(message)
    } finally {
      setCreating(false)
    }
  }, [creating, nameValidation.ok, onCreateProject, onSelectProject, resetCreateForm, trimmedProjectName])

  const handleNameKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') {
        event.preventDefault()
        void handleCreateProject()
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (projectName.trim()) {
          setProjectName('')
          setCreateError('')
        } else {
          backToProjectList()
        }
      }
    },
    [backToProjectList, handleCreateProject, projectName],
  )

  const toggleOpen = useCallback(() => {
    setBranchMenuOpen(false)
    setOpen((value) => {
      if (!value) {
        setView('list')
        setProjectName('')
        setCreateError('')
        setCreating(false)
      }
      return !value
    })
  }, [])

  const toggleBranchMenu = useCallback(() => {
    setOpen(false)
    setBranchMenuOpen((value) => !value)
  }, [])

  const closeBranchMenu = useCallback(() => {
    setBranchMenuOpen(false)
  }, [])

  const handleTriggerKeyDown = useCallback((event: ReactKeyboardEvent<HTMLSpanElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      setBranchMenuOpen(false)
      setOpen((value) => !value)
    }
  }, [])

  const triggerProps = {
    ref: triggerRef,
    role: 'button',
    tabIndex: 0,
    onClick: toggleOpen,
    onKeyDown: handleTriggerKeyDown,
    'aria-haspopup': 'menu',
    'aria-expanded': open,
  } as const

  const pickerContent = view === 'list' ? (
        <>
          <label className="quickforge-project-picker-search">
            <Search className="size-4" aria-hidden="true" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('searchProjects')}
              autoFocus={!isMobileViewport}
            />
          </label>

          <div className="quickforge-project-picker-list">
            {filteredProjects.length > 0 ? filteredProjects.map((project) => (
              <button
                key={project.id}
                type="button"
                className="quickforge-project-picker-item"
                onClick={() => handleSelectProject(project)}
                role="menuitem"
              >
                <Folder className="size-4 quickforge-project-picker-item-leading" aria-hidden="true" />
                <span className="truncate">{project.name}</span>
                {selectedProjectId === project.id ? <Check className="ml-auto size-4" aria-hidden="true" /> : null}
              </button>
            )) : (
              <div className="quickforge-project-picker-empty">{t('noMatchingProjects')}</div>
            )}
          </div>

          {!isMobileViewport ? <div className="quickforge-project-picker-separator" /> : null}

          {!isMobileViewport ? (
            <button
              type="button"
              className="quickforge-project-picker-item"
              onClick={handleSelectDirectory}
              role="menuitem"
            >
              <Folder className="size-4 quickforge-project-picker-item-leading" aria-hidden="true" />
              <span className="truncate">{t('selectProjectDirectory')}</span>
            </button>
          ) : null}

          {onCreateProject ? (
            <button
              type="button"
              className="quickforge-project-picker-item quickforge-project-picker-item-emphasis"
              onClick={openCreateView}
              role="menuitem"
            >
              <Plus className="size-4 quickforge-project-picker-item-leading" aria-hidden="true" />
              <span className="truncate">{t('newProjectInWorkspace')}</span>
              {workspacePath ? (
                <span className="quickforge-project-picker-item-hint">{t('newProjectInWorkspaceHint')}</span>
              ) : null}
            </button>
          ) : null}
        </>
      ) : (
        <div className="quickforge-project-create">
          <div className="quickforge-project-create-head">
            <button
              type="button"
              className="quickforge-project-create-back"
              onClick={backToProjectList}
              aria-label={t('back')}
              title={t('back')}
              disabled={creating}
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
            </button>
            <div className="quickforge-project-create-heading">
              <div className="quickforge-project-create-title">{t('newProjectInWorkspace')}</div>
              <div className="quickforge-project-create-subtitle">{t('newProjectInWorkspaceDescription')}</div>
            </div>
          </div>

          <div className="quickforge-project-create-field">
            <label htmlFor="quickforge-new-project-name">{t('projectNameLabel')}</label>
            <input
              id="quickforge-new-project-name"
              ref={nameInputRef}
              className="quickforge-project-create-input"
              value={projectName}
              onChange={(event) => {
                setProjectName(event.target.value)
                if (createError) setCreateError('')
              }}
              onKeyDown={handleNameKeyDown}
              placeholder={t('projectNamePlaceholder')}
              autoComplete="off"
              spellCheck={false}
              disabled={creating}
              aria-invalid={Boolean(nameValidation.error) || Boolean(createError)}
              aria-describedby="quickforge-new-project-message"
            />
          </div>

          <div className="quickforge-project-create-path" title={workspacePreview}>
            <Folder className="size-3" aria-hidden="true" />
            <span className="truncate">{workspacePreview}</span>
          </div>

          <div
            id="quickforge-new-project-message"
            className={cn(
              'quickforge-project-create-message',
              (nameValidation.error || createError) && 'quickforge-project-create-message-error',
            )}
            role="status"
          >
            {createError || nameValidation.error || (
              trimmedProjectName ? t('createProjectReady') : t('createProjectHint')
            )}
            {nameValidation.duplicate ? (
              <>
                {' '}
                <button
                  type="button"
                  className="quickforge-project-create-link"
                  onClick={() => handleSelectProject(nameValidation.duplicate as ProjectInfo)}
                >
                  {t('useExistingProject')}
                </button>
              </>
            ) : null}
          </div>

          <div className="quickforge-project-create-actions">
            <button
              type="button"
              className="quickforge-project-create-cancel"
              onClick={backToProjectList}
              disabled={creating}
            >
              {t('cancel')}
            </button>
            <button
              type="button"
              className="quickforge-project-create-submit"
              onClick={() => void handleCreateProject()}
              disabled={creating || !nameValidation.ok}
            >
              {creating ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  <span>{t('creatingProject')}</span>
                </>
              ) : (
                <span>{t('createProjectAction')}</span>
              )}
            </button>
          </div>
        </div>
      )

  const popover = open && !isMobileViewport && popoverStyle ? (
    <div ref={popoverRef} className="quickforge-project-picker-popover quickforge-menu-in" style={popoverStyle} role="menu">
      {pickerContent}
    </div>
  ) : null

  return (
    <div ref={rootRef} className={cn('quickforge-empty-project-picker', open ? 'quickforge-empty-project-picker-open' : undefined, className)}>
      <div className="quickforge-empty-project-trigger">
        {selectedProjectId ? (
          <span className="quickforge-empty-project-chip" {...triggerProps}>
            <span className="quickforge-empty-project-chip-action">
              <Folder className="size-3.5 quickforge-empty-project-chip-folder" aria-hidden="true" />
              <button
                type="button"
                className="quickforge-empty-project-chip-clear"
                onClick={(event) => {
                  event.stopPropagation()
                  setOpen(false)
                  setBranchMenuOpen(false)
                  onClearProject()
                }}
                aria-label={t('useNoProject')}
                title={t('useNoProject')}
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </span>
            <span className="truncate">{shownProject?.name}</span>
          </span>
        ) : (
          <span className="quickforge-empty-project-pill" {...triggerProps}>
            <Folder className="size-4" aria-hidden="true" />
            <span className="truncate">{t('chooseProject')}</span>
          </span>
        )}
        {!isMobileViewport ? (
          <NewChatProjectBranchControl
            branch={shownBranch}
            branchMenu={branchMenu}
            open={branchMenuOpen}
            onToggle={toggleBranchMenu}
            onClose={closeBranchMenu}
          />
        ) : null}
        {!isMobileViewport && worktreeSettings.enabled && selectedProjectId && shownBranch && onChangeWorktreeRequest ? (
          <NewChatProjectWorktreeControl
            projectId={selectedProjectId}
            branch={shownBranch}
            worktreeRequest={worktreeRequest}
            onChangeWorktreeRequest={onChangeWorktreeRequest}
            open={worktreeMenuOpen}
            onToggle={() => {
              setOpen(false)
              setBranchMenuOpen(false)
              setWorktreeMenuOpen((prev) => !prev)
            }}
            onClose={() => setWorktreeMenuOpen(false)}
          />
        ) : null}
      </div>
      {isMobileViewport ? (
        <MobileBottomSheet
          open={open}
          title={view === 'create' ? t('newProjectInWorkspace') : t('chooseProject')}
          ariaLabel={t('chooseProject')}
          contentRef={popoverRef}
          onClose={() => setOpen(false)}
        >
          <div className="quickforge-project-picker-popover quickforge-mobile-sheet-popover" role="menu">
            {pickerContent}
          </div>
        </MobileBottomSheet>
      ) : (
        typeof document !== 'undefined' ? createPortal(popover, document.body) : null
      )}
    </div>
  )
}
