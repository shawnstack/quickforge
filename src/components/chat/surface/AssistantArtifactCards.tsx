import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import type { AiTurnArtifact } from '@/lib/tool-artifacts'
import { t } from '@/lib/i18n'
import fileManagerIconUrl from '@/assets/icons/file-manager.svg'
import vscodeIconUrl from '@/assets/icons/vscode.svg'
import ideaIconUrl from '@/assets/icons/idea.svg'
import { fileIconUrl } from '../../workspace/file-icon-assets'
import { isExternalOnlyPresentationPath } from '../../workspace/artifact-preview-utils'
import { canOpenPresentationLocally } from '../../workspace/workspace-presentation'
import type { WorkspaceExternalOpenTarget } from '../../workspace/workspace-api'
import { positionFixedDropdown } from '../panel-decoration/floating-position'
import { registerActiveOpenMenu } from '../panel-decoration/assistant-artifact-open-menu'
import {
  ARTIFACT_KIND_LABELS,
  artifactCategoryLabel,
  artifactFileDirectory,
  artifactFileName,
  artifactPathKey,
  readArtifactCardExpanded,
  writeArtifactCardExpanded,
  type TurnArtifactCardPlan,
} from './artifact-turn-model'
import type { MessageActionsConfig } from './message-actions-context'

function DiffBar({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="quickforge-assistant-artifact-card-diffbar" aria-hidden="true">
      {added > 0 ? (
        <i className="quickforge-assistant-artifact-card-diffbar-add" style={{ flex: `${added} 0 0px` }} />
      ) : null}
      {removed > 0 ? (
        <i className="quickforge-assistant-artifact-card-diffbar-del" style={{ flex: `${removed} 0 0px` }} />
      ) : null}
    </span>
  )
}

/** 「打开」主入口文案：仅支持外部打开的演示文稿按环境分为下载 / 打开演示，其余为预览。 */
function artifactOpenPrimaryTitle(artifact: AiTurnArtifact, onOpenFilePreview?: (relativePath: string) => void): string {
  const path = artifact.path ?? ''
  const presentation = isExternalOnlyPresentationPath(path)
  const download = presentation && !canOpenPresentationLocally()
  if (presentation) return t(download ? 'download' : 'presentationOpen')
  return onOpenFilePreview && path ? t('assistantArtifactPreview') : t('assistantArtifactOpen')
}

function ArtifactOpenMenuItems({ artifact, onOpenFilePreview, onRevealFile, primaryTitle, canPreview, onSelect }: {
  artifact: AiTurnArtifact
  onOpenFilePreview?: (relativePath: string) => void
  onRevealFile?: (relativePath: string, target?: WorkspaceExternalOpenTarget) => void
  primaryTitle: string
  canPreview: boolean
  onSelect: () => void
}) {
  const path = artifact.path ?? ''
  return (
    <>
      {canPreview ? (
        <button
          type="button"
          className="quickforge-assistant-open-menu-item"
          role="menuitem"
          onClick={(event) => {
            event.stopPropagation()
            onSelect()
            onOpenFilePreview?.(path)
          }}
        >
          <svg className="quickforge-assistant-open-menu-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          <span>{primaryTitle}</span>
        </button>
      ) : null}
      {onRevealFile ? (
        <>
          <button
            type="button"
            className="quickforge-assistant-open-menu-item"
            role="menuitem"
            onClick={(event) => {
              event.stopPropagation()
              onSelect()
              onRevealFile(path, 'explorer')
            }}
          >
            <img className="quickforge-assistant-open-menu-icon" src={fileManagerIconUrl} alt="" draggable={false} aria-hidden="true" />
            <span>{t('assistantArtifactReveal')}</span>
          </button>
          <button
            type="button"
            className="quickforge-assistant-open-menu-item"
            role="menuitem"
            onClick={(event) => {
              event.stopPropagation()
              onSelect()
              onRevealFile(path, 'vscode')
            }}
          >
            <img className="quickforge-assistant-open-menu-icon" src={vscodeIconUrl} alt="" draggable={false} aria-hidden="true" />
            <span>{t('openInVSCode')}</span>
          </button>
          <button
            type="button"
            className="quickforge-assistant-open-menu-item"
            role="menuitem"
            onClick={(event) => {
              event.stopPropagation()
              onSelect()
              onRevealFile(path, 'idea')
            }}
          >
            <img className="quickforge-assistant-open-menu-icon" src={ideaIconUrl} alt="" draggable={false} aria-hidden="true" />
            <span>{t('openInIDEA')}</span>
          </button>
        </>
      ) : null}
    </>
  )
}

type ArtifactOpenMenuControlProps = {
  artifact: AiTurnArtifact
  compact: boolean
  onOpenFilePreview?: (relativePath: string) => void
  onRevealFile?: (relativePath: string, target?: WorkspaceExternalOpenTarget) => void
}

/**
 * 产物卡菜单的打开态行为：fixed 定位到触发器、注册全局互斥、外点 / Escape /
 * 滚动 / 缩放即关闭，并在关闭或卸载时逐项移除监听。行内「打开 ▾」与窄屏
 * 「⋯」两个菜单共用，避免两处各写一份、改一处漏一处。
 */
function useArtifactOpenMenuBehavior(
  menuOpen: boolean,
  closeMenu: () => void,
  wrapperRef: { current: HTMLSpanElement | null },
  triggerRef: { current: HTMLButtonElement | null },
  menuRef: { current: HTMLDivElement | null },
) {
  useLayoutEffect(() => {
    if (!menuOpen || !triggerRef.current || !menuRef.current) return
    positionFixedDropdown(triggerRef.current, menuRef.current)
  }, [menuOpen, menuRef, triggerRef])

  useEffect(() => {
    if (!menuOpen) return undefined
    const unregisterActive = registerActiveOpenMenu(closeMenu)
    const handleOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (!target || wrapperRef.current?.contains(target)) return
      closeMenu()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      closeMenu()
    }
    const handleScrollOrResize = () => closeMenu()
    document.addEventListener('pointerdown', handleOutsidePointerDown, true)
    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('scroll', handleScrollOrResize, true)
    window.addEventListener('resize', handleScrollOrResize)
    return () => {
      unregisterActive()
      document.removeEventListener('pointerdown', handleOutsidePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('scroll', handleScrollOrResize, true)
      window.removeEventListener('resize', handleScrollOrResize)
    }
  }, [closeMenu, menuOpen, wrapperRef])
}

function ArtifactOpenMenuControl({
  artifact,
  compact,
  onOpenFilePreview,
  onRevealFile,
}: ArtifactOpenMenuControlProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const wrapperRef = useRef<HTMLSpanElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  const path = artifact.path ?? ''
  const canPreview = Boolean(onOpenFilePreview && path)
  const presentation = isExternalOnlyPresentationPath(path)
  const download = presentation && !canOpenPresentationLocally()
  const primaryTitle = artifactOpenPrimaryTitle(artifact, onOpenFilePreview)

  const closeMenu = useCallback(() => setMenuOpen(false), [])

  useArtifactOpenMenuBehavior(menuOpen, closeMenu, wrapperRef, triggerRef, menuRef)

  if (!path || (!onOpenFilePreview && !onRevealFile)) return null
  if (download && !canPreview) return null

  const compactClass = compact ? ' quickforge-assistant-open-compact' : ''

  if (canPreview && download) {
    return (
      <span className="quickforge-assistant-open-action" ref={wrapperRef}>
        <button
          type="button"
          className={`quickforge-assistant-artifact-card-open${compactClass}`}
          title={primaryTitle}
          onClick={(event) => {
            event.stopPropagation()
            onOpenFilePreview?.(path)
          }}
        >
          <span>{t('download')}</span>
        </button>
      </span>
    )
  }

  return (
    <span
      className={`quickforge-assistant-open-action${canPreview ? '' : ' quickforge-assistant-open-single'}`}
      ref={wrapperRef}
    >
      {canPreview ? (
        <button
          type="button"
          className={`quickforge-assistant-artifact-card-open quickforge-assistant-open-main${compactClass}`}
          title={primaryTitle}
          onClick={(event) => {
            event.stopPropagation()
            onOpenFilePreview?.(path)
          }}
        >
          <span>{t('assistantArtifactOpen')}</span>
        </button>
      ) : null}
      <button
        ref={triggerRef}
        type="button"
        className={`quickforge-assistant-artifact-card-open quickforge-assistant-open-menu-zone${compactClass}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label={t('assistantArtifactOpenMenu')}
        onClick={(event) => {
          event.stopPropagation()
          setMenuOpen((open) => !open)
        }}
      >
        {!canPreview ? <span>{t('assistantArtifactOpen')}</span> : null}
        <svg className="quickforge-assistant-open-caret" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {menuOpen ? (
        <div ref={menuRef} className="quickforge-assistant-open-menu" role="menu">
          <ArtifactOpenMenuItems
            artifact={artifact}
            onOpenFilePreview={onOpenFilePreview}
            onRevealFile={onRevealFile}
            primaryTitle={primaryTitle}
            canPreview={canPreview}
            onSelect={closeMenu}
          />
        </div>
      ) : null}
    </span>
  )
}

type ArtifactFileMoreMenuProps = {
  label: string
  children: (close: () => void) => ReactNode
}

/** 窄屏文件行的「⋯」更多菜单：图标按钮（设计规范允许「更多」icon-only），菜单 fixed 定位逃逸卡片裁剪。 */
function ArtifactFileMoreMenu({ children, label }: ArtifactFileMoreMenuProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const wrapperRef = useRef<HTMLSpanElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const menuId = useId()

  const closeMenu = useCallback(() => setMenuOpen(false), [])

  useArtifactOpenMenuBehavior(menuOpen, closeMenu, wrapperRef, triggerRef, menuRef)

  return (
    <span className="quickforge-assistant-artifact-card-file-more" ref={wrapperRef}>
      <button
        ref={triggerRef}
        type="button"
        className="quickforge-assistant-artifact-card-file-more-trigger"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? menuId : undefined}
        aria-label={label}
        title={label}
        onClick={(event) => {
          event.stopPropagation()
          setMenuOpen((open) => !open)
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="5" cy="12" r="1.4" fill="currentColor" />
          <circle cx="12" cy="12" r="1.4" fill="currentColor" />
          <circle cx="19" cy="12" r="1.4" fill="currentColor" />
        </svg>
      </button>
      {menuOpen ? (
        <div ref={menuRef} id={menuId} className="quickforge-assistant-open-menu" role="menu" aria-label={label}>
          {children(closeMenu)}
        </div>
      ) : null}
    </span>
  )
}

type AssistantArtifactCardsProps = {
  scopeKey: string
  plan: TurnArtifactCardPlan
  rolledBack: boolean
  config: MessageActionsConfig
}

/**
 * React 原生回合产物卡组：承接 `present_files` 单文件卡与 `write_file`/`edit_file`
 * 折叠聚合更改卡，取代 `syncAssistantArtifactCard` 的命令式 DOM 插入与整卡重建。
 */
export const AssistantArtifactCards = memo(function AssistantArtifactCards({
  scopeKey,
  plan,
  rolledBack,
  config,
}: AssistantArtifactCardsProps) {
  const [expanded, setExpanded] = useState(() => readArtifactCardExpanded(scopeKey, plan.turnKey))

  const toggleExpanded = useCallback(() => {
    setExpanded((previous) => {
      const next = !previous
      writeArtifactCardExpanded(scopeKey, plan.turnKey, next)
      return next
    })
  }, [plan.turnKey, scopeKey])

  const handleHeaderKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    toggleExpanded()
  }, [toggleExpanded])

  const handleRollbackClick = useCallback((event: ReactMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    config.onRollbackTurn?.(plan.turnIds)
  }, [config, plan.turnIds])

  const showRollback = plan.turnIds.length > 0 && Boolean(config.onRollbackTurn)
  const rollbackLabel = rolledBack ? t('assistantArtifactRollbackDone') : t('assistantArtifactRollbackTurn')
  const showFileChanges = config.fileChanges !== false

  return (
    <>
      {plan.presented.map((artifact) => {
        const path = artifact.path ?? ''
        return (
          <section
            key={`file:${artifactPathKey(path)}`}
            className="quickforge-assistant-file-card"
            data-quickforge-artifact-card="file"
            data-qf-react-artifact-card="true"
            aria-label={path}
          >
            <img
              className="quickforge-assistant-file-card-icon"
              src={fileIconUrl(path)}
              alt=""
              draggable={false}
              aria-hidden="true"
              title={artifact.kind ?? 'unknown'}
            />
            <div className="quickforge-assistant-file-card-heading">
              <div className="quickforge-assistant-file-card-name" title={path}>
                {artifactFileName(path)}
              </div>
              <div className="quickforge-assistant-file-card-sub">
                {`${artifactCategoryLabel(artifact.kind)} · ${ARTIFACT_KIND_LABELS[artifact.kind ?? 'unknown']}`}
              </div>
            </div>
            <div className="quickforge-assistant-file-card-actions">
              <ArtifactOpenMenuControl
                artifact={artifact}
                compact={false}
                onOpenFilePreview={config.onOpenFilePreview}
                onRevealFile={config.onRevealFile}
              />
            </div>
          </section>
        )
      })}
      {showFileChanges && plan.changed.length > 0 ? (
        <section
          className="quickforge-assistant-artifact-card"
          data-quickforge-artifact-card="changed"
          data-qf-react-artifact-card="true"
          data-quickforge-artifact-expanded={String(expanded)}
          aria-label={t('assistantArtifactsChangedTitle', { count: plan.changed.length })}
        >
          <div
            className="quickforge-assistant-artifact-card-header"
            role="button"
            tabIndex={0}
            aria-expanded={expanded}
            onClick={toggleExpanded}
            onKeyDown={handleHeaderKeyDown}
          >
            <span className="quickforge-assistant-artifact-card-chevron" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="m9 6 6 6-6 6" />
              </svg>
            </span>
            <div className="quickforge-assistant-artifact-card-heading">
              <h3 className="quickforge-assistant-artifact-card-title">
                {t('assistantArtifactsChangedTitle', { count: plan.changed.length })}
              </h3>
            </div>
            <div className="quickforge-assistant-artifact-card-header-stats">
              {plan.hasDiff && (plan.total.added > 0 || plan.total.removed > 0) ? (
                <>
                  <DiffBar added={plan.total.added} removed={plan.total.removed} />
                  <span className="quickforge-assistant-artifact-card-added">{`+${plan.total.added}`}</span>
                  <span className="quickforge-assistant-artifact-card-removed">{`-${plan.total.removed}`}</span>
                </>
              ) : null}
            </div>
            {showRollback ? (
              <span className="quickforge-rollback-action">
                <button
                  type="button"
                  className="quickforge-assistant-artifact-card-rollback"
                  data-quickforge-action="rollback"
                  title={rollbackLabel}
                  aria-label={rollbackLabel}
                  aria-haspopup="dialog"
                  disabled={rolledBack}
                  onKeyDown={(event) => event.stopPropagation()}
                  onClick={handleRollbackClick}
                >
                  {rollbackLabel}
                </button>
              </span>
            ) : null}
          </div>
          <div className="quickforge-assistant-artifact-card-details">
            <div className="quickforge-assistant-artifact-card-details-body">
              <div className="quickforge-assistant-artifact-card-details-list">
                {plan.changed.map((artifact) => {
                  const path = artifact.path ?? ''
                  const added = typeof artifact.addedLines === 'number' ? artifact.addedLines : 0
                  const removed = typeof artifact.removedLines === 'number' ? artifact.removedLines : 0
                  return (
                    <div key={`changed:${artifactPathKey(path)}`} className="quickforge-assistant-artifact-card-file">
                      <img
                        className="quickforge-assistant-artifact-card-type"
                        src={fileIconUrl(path)}
                        alt=""
                        draggable={false}
                        aria-hidden="true"
                        title={artifact.kind ?? 'unknown'}
                      />
                      <div className="quickforge-assistant-artifact-card-file-info" title={path}>
                        <div className="quickforge-assistant-artifact-card-file-name">{artifactFileName(path)}</div>
                        <div className="quickforge-assistant-artifact-card-file-path">{artifactFileDirectory(path)}</div>
                      </div>
                      <div className="quickforge-assistant-artifact-card-file-stats">
                        {added > 0 || removed > 0 ? <DiffBar added={added} removed={removed} /> : null}
                        {added > 0 ? <span className="quickforge-assistant-artifact-card-added">{`+${added}`}</span> : null}
                        {removed > 0 ? <span className="quickforge-assistant-artifact-card-removed">{`-${removed}`}</span> : null}
                        {config.onReviewFileChanges && path ? (
                          <button
                            type="button"
                            className="quickforge-assistant-artifact-card-review"
                            title={t('assistantArtifactReview')}
                            aria-label={t('assistantArtifactReview')}
                            onClick={(event) => {
                              event.stopPropagation()
                              config.onReviewFileChanges?.(path)
                            }}
                          >
                            {t('assistantArtifactReview')}
                          </button>
                        ) : null}
                        <ArtifactOpenMenuControl
                          artifact={artifact}
                          compact
                          onOpenFilePreview={config.onOpenFilePreview}
                          onRevealFile={config.onRevealFile}
                        />
                        <ArtifactFileMoreMenu label={t('assistantArtifactMoreActions')}>
                          {(closeMenu) => (
                            <>
                              {config.onReviewFileChanges && path ? (
                                <button
                                  type="button"
                                  className="quickforge-assistant-open-menu-item"
                                  role="menuitem"
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    closeMenu()
                                    config.onReviewFileChanges?.(path)
                                  }}
                                >
                                  <span>{t('assistantArtifactReview')}</span>
                                </button>
                              ) : null}
                              <ArtifactOpenMenuItems
                                artifact={artifact}
                                onOpenFilePreview={config.onOpenFilePreview}
                                onRevealFile={config.onRevealFile}
                                primaryTitle={artifactOpenPrimaryTitle(artifact, config.onOpenFilePreview)}
                                canPreview={Boolean(config.onOpenFilePreview && path)}
                                onSelect={closeMenu}
                              />
                            </>
                          )}
                        </ArtifactFileMoreMenu>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </section>
      ) : null}
    </>
  )
})
