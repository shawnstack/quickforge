import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, GitBranch } from 'lucide-react'
import { GitBranchMenu } from '@/components/git/GitBranchMenu'
import type { GitStatusResponse, GitWorktreeInfo } from '@/components/workspace/workspace-types'
import { t } from '@/lib/i18n'

export type NewChatBranchMenuOptions = {
  projectId: string
  worktreePath?: string
  dirtyCount?: number
  onCheckout: (branch: string) => Promise<void>
  onCreated?: (status: GitStatusResponse) => void
  onOpenGraph?: () => void
  onOpenChanges?: () => void
  onCreateWorktree?: () => void
  onStartWorktreeSession?: (worktree: GitWorktreeInfo) => void
  onOpenWorktreeSession?: (sessionId: string) => void
  onMergeWorktree?: (worktree: GitWorktreeInfo) => void
  onWorktreeChanged?: () => void
}

type NewChatProjectBranchControlProps = {
  branch?: string
  branchMenu?: NewChatBranchMenuOptions
  open: boolean
  onToggle: () => void
  onClose: () => void
}

/** 渲染空态项目行中的当前 Git 分支入口及其悬浮分支切换菜单。 */
export function NewChatProjectBranchControl({
  branch,
  branchMenu,
  open,
  onToggle,
  onClose,
}: NewChatProjectBranchControlProps) {
  const branchTriggerRef = useRef<HTMLButtonElement | null>(null)
  const [branchMenuStyle, setBranchMenuStyle] = useState<CSSProperties>()
  const branchMenuVisible = open && Boolean(branch) && Boolean(branchMenu)

  const updateBranchMenuPosition = useCallback(() => {
    const trigger = branchTriggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const width = Math.min(340, window.innerWidth - 24)
    const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12)
    const spaceBelow = window.innerHeight - rect.bottom - 18
    const spaceAbove = rect.top - 18
    if (spaceBelow >= 220 || spaceBelow >= spaceAbove) {
      setBranchMenuStyle({
        position: 'fixed',
        left,
        top: Math.max(12, rect.bottom + 8),
        bottom: 'auto',
        width,
        maxHeight: Math.max(200, Math.floor(spaceBelow)),
        overflowY: 'auto',
        transformOrigin: 'top left',
      })
      return
    }
    setBranchMenuStyle({
      position: 'fixed',
      left,
      top: 'auto',
      bottom: Math.max(12, window.innerHeight - rect.top + 8),
      width,
      maxHeight: Math.max(200, Math.floor(spaceAbove)),
      overflowY: 'auto',
      transformOrigin: 'bottom left',
    })
  }, [])

  useEffect(() => {
    if (!open) return undefined
    updateBranchMenuPosition()
    const handleUpdate = () => updateBranchMenuPosition()
    window.addEventListener('resize', handleUpdate)
    window.addEventListener('scroll', handleUpdate, true)
    return () => {
      window.removeEventListener('resize', handleUpdate)
      window.removeEventListener('scroll', handleUpdate, true)
    }
  }, [open, updateBranchMenuPosition])

  useEffect(() => {
    if (!open) return undefined

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (branchTriggerRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('.quickforge-empty-project-branch-menu')) return
      onClose()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }

    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [onClose, open])

  if (!branch) return null

  return (
    <>
      {branchMenu ? (
        <button
          ref={branchTriggerRef}
          type="button"
          className="quickforge-empty-project-branch"
          title={t('gitBranchLabel', { branch })}
          aria-label={t('gitBranchLabel', { branch })}
          aria-haspopup="menu"
          aria-expanded={branchMenuVisible}
          onClick={onToggle}
        >
          <GitBranch className="size-3.5" aria-hidden="true" />
          <span className="truncate">{branch}</span>
          <ChevronDown className="size-3 quickforge-empty-project-branch-chevron" aria-hidden="true" />
        </button>
      ) : (
        <span
          className="quickforge-empty-project-branch"
          title={t('gitBranchLabel', { branch })}
          aria-label={t('gitBranchLabel', { branch })}
        >
          <GitBranch className="size-3.5" aria-hidden="true" />
          <span className="truncate">{branch}</span>
        </span>
      )}
      {typeof document !== 'undefined' && branchMenuVisible && branchMenuStyle && branchMenu ? createPortal(
        <GitBranchMenu
          projectId={branchMenu.projectId}
          worktreePath={branchMenu.worktreePath}
          currentBranch={branch}
          dirtyCount={branchMenu.dirtyCount}
          className="quickforge-empty-project-branch-menu z-[1000]"
          style={branchMenuStyle}
          onCheckout={async (nextBranch) => {
            await branchMenu.onCheckout(nextBranch)
            onClose()
          }}
          onCreated={(status) => {
            onClose()
            branchMenu.onCreated?.(status)
          }}
          onOpenGraph={branchMenu.onOpenGraph ? () => {
            onClose()
            branchMenu.onOpenGraph?.()
          } : undefined}
          onOpenChanges={branchMenu.onOpenChanges ? () => {
            onClose()
            branchMenu.onOpenChanges?.()
          } : undefined}
          onCreateWorktree={branchMenu.onCreateWorktree ? () => {
            onClose()
            branchMenu.onCreateWorktree?.()
          } : undefined}
          onStartWorktreeSession={branchMenu.onStartWorktreeSession ? (wt) => {
            onClose()
            branchMenu.onStartWorktreeSession?.(wt)
          } : undefined}
          onOpenWorktreeSession={branchMenu.onOpenWorktreeSession ? (id) => {
            onClose()
            branchMenu.onOpenWorktreeSession?.(id)
          } : undefined}
          onMergeWorktree={branchMenu.onMergeWorktree ? (wt) => {
            onClose()
            branchMenu.onMergeWorktree?.(wt)
          } : undefined}
          onWorktreeChanged={branchMenu.onWorktreeChanged}
        />,
        document.body,
      ) : null}
    </>
  )
}
