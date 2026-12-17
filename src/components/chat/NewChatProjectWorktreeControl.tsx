import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Folder, GitFork, Loader2 } from 'lucide-react'
import { getGitWorktrees } from '@/components/workspace/workspace-api'
import type { GitWorktreeInfo } from '@/components/workspace/workspace-types'
import type { SessionWorktreeRequest } from '@/lib/types'
import { useWorktreeSettings } from '@/lib/worktree-settings'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'

type NewChatProjectWorktreeControlProps = {
  projectId: string
  branch: string
  worktreeRequest: SessionWorktreeRequest | null
  onChangeWorktreeRequest: (next: SessionWorktreeRequest | null) => void
  open: boolean
  onToggle: () => void
  onClose: () => void
}

/** 渲染空态项目行中的 Git Worktree 模式选择器（主工作区 / 新建 Worktree / 附着已有）。 */
export function NewChatProjectWorktreeControl({
  projectId,
  branch,
  worktreeRequest,
  onChangeWorktreeRequest,
  open,
  onToggle,
  onClose,
}: NewChatProjectWorktreeControlProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const worktreeSettings = useWorktreeSettings()
  const [menuStyle, setMenuStyle] = useState<CSSProperties>()
  const [existingWorktrees, setExistingWorktrees] = useState<GitWorktreeInfo[]>([])
  const [loadingWorktrees, setLoadingWorktrees] = useState(false)
  const [newWorktreeBranch, setNewWorktreeBranch] = useState('')

  const updateMenuPosition = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const width = Math.min(320, window.innerWidth - 24)
    const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12)
    setMenuStyle({
      position: 'fixed',
      left,
      bottom: Math.max(12, window.innerHeight - rect.top + 8),
      width,
    })
  }, [])

  useEffect(() => {
    if (!open || !projectId) return undefined
    updateMenuPosition()
    let cancelled = false
    const timer = window.setTimeout(() => {
      setLoadingWorktrees(true)
      void getGitWorktrees(projectId)
        .then((res) => {
          if (!cancelled) setExistingWorktrees(res.worktrees.filter((wt) => !wt.isMain && wt.exists))
        })
        .catch(() => {
          if (!cancelled) setExistingWorktrees([])
        })
        .finally(() => {
          if (!cancelled) setLoadingWorktrees(false)
        })
    }, 0)
    const handleUpdate = () => updateMenuPosition()
    window.addEventListener('resize', handleUpdate)
    window.addEventListener('scroll', handleUpdate, true)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      window.removeEventListener('resize', handleUpdate)
      window.removeEventListener('scroll', handleUpdate, true)
    }
  }, [open, projectId, updateMenuPosition])

  useEffect(() => {
    if (!open) return undefined
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (triggerRef.current?.contains(target)) return
      if (popoverRef.current?.contains(target)) return
      onClose()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [onClose, open])

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={cn(
          'quickforge-empty-project-branch',
          worktreeRequest ? 'text-foreground' : 'opacity-75 hover:opacity-100',
        )}
        title={worktreeRequest
          ? (worktreeRequest.mode === 'new'
              ? t('gitWorktreePickerNew')
              : t('gitWorktreeBadgeTitle', { path: worktreeRequest.path }))
          : t('gitWorktree')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setNewWorktreeBranch(worktreeRequest?.mode === 'new' ? (worktreeRequest.branch || '') : '')
          onToggle()
        }}
      >
        <GitFork className="size-3.5" aria-hidden="true" />
        <span className="truncate">
          {worktreeRequest?.mode === 'new'
            ? (worktreeRequest.branch || t('gitWorktreePickerNew'))
            : worktreeRequest?.mode === 'attach'
              ? (worktreeRequest.branch || t('gitWorktree'))
              : t('gitWorktree')}
        </span>
        <ChevronDown className="size-3 quickforge-empty-project-branch-chevron" aria-hidden="true" />
      </button>
      {typeof document !== 'undefined' && open && menuStyle ? createPortal(
        <div
          ref={popoverRef}
          className="quickforge-menu-in z-50 overflow-hidden rounded-2xl border border-border bg-popover p-2 shadow-quickforge"
          style={menuStyle}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className={cn(
              'flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors hover:bg-muted',
              !worktreeRequest && 'bg-muted text-foreground',
            )}
            onClick={() => {
              onChangeWorktreeRequest(null)
              onClose()
            }}
          >
            <Folder className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{t('gitWorktreePickerMain')}</span>
            {!worktreeRequest ? <Check className="size-3.5 shrink-0 text-foreground" /> : null}
          </button>

          <div
            className={cn(
              'mt-1 rounded-xl p-2 transition-colors',
              worktreeRequest?.mode === 'new' ? 'bg-muted' : 'hover:bg-muted',
            )}
          >
            <button
              type="button"
              className="flex w-full items-start gap-2.5 px-1 py-0.5 text-left"
              onClick={() => {
                onChangeWorktreeRequest({
                  mode: 'new',
                  branch: newWorktreeBranch.trim() || undefined,
                  baseBranch: branch,
                })
              }}
            >
              <GitFork className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-foreground">{t('gitWorktreePickerNew')}</div>
                <div className="text-[11px] text-muted-foreground">{t('gitWorktreePickerNewSub')}</div>
              </div>
              {worktreeRequest?.mode === 'new' ? <Check className="mt-0.5 size-3.5 shrink-0 text-foreground" /> : null}
            </button>
            <div className="mt-2 pl-6 pr-1">
              <input
                type="text"
                value={newWorktreeBranch}
                onChange={(event) => {
                  const val = event.target.value
                  setNewWorktreeBranch(val)
                  onChangeWorktreeRequest({
                    mode: 'new',
                    branch: val.trim() || undefined,
                    baseBranch: branch,
                  })
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    onClose()
                  }
                }}
                placeholder={worktreeSettings.branchPrefix === 'qf'
                  ? t('gitWorktreeBranchPlaceholder')
                  : `${worktreeSettings.branchPrefix}/wt-...`}
                className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-ring"
              />
            </div>
          </div>

          {loadingWorktrees ? (
            <div className="flex items-center justify-center gap-1.5 py-3 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              <span>{t('loading')}</span>
            </div>
          ) : existingWorktrees.length > 0 ? (
            <div className="mt-2 border-t border-[color-mix(in_oklab,var(--border)_45%,transparent)] pt-2">
              <div className="px-3 pb-1 text-[11px] text-muted-foreground">{t('gitWorktreePickerAttachHeader')}</div>
              <div className="max-h-[160px] overflow-y-auto space-y-0.5">
                {existingWorktrees.map((wt) => {
                  const selected = worktreeRequest?.mode === 'attach' && worktreeRequest.path === wt.path
                  return (
                    <button
                      key={wt.path}
                      type="button"
                      className={cn(
                        'flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-left text-xs transition-colors hover:bg-muted',
                        selected && 'bg-muted text-foreground',
                      )}
                      onClick={() => {
                        onChangeWorktreeRequest({
                          mode: 'attach',
                          path: wt.path,
                          branch: wt.branch,
                          baseBranch: branch,
                        })
                        onClose()
                      }}
                      title={wt.path}
                    >
                      <GitFork className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{wt.branch || wt.path}</span>
                      {wt.dirtyCount > 0 ? (
                        <span className="shrink-0 text-[10px] text-muted-foreground">{wt.dirtyCount}</span>
                      ) : null}
                      {selected ? <Check className="size-3.5 shrink-0 text-foreground" /> : null}
                    </button>
                  )
                })}
              </div>
            </div>
          ) : null}
        </div>,
        document.body,
      ) : null}
    </>
  )
}
