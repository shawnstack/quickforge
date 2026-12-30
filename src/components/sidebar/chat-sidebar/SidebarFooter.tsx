import { AlertCircle, ArrowUp, ArrowUpCircle, Check, CheckCircle2, Loader2, Server, Settings } from 'lucide-react'
import { PluginSlot } from '@/components/plugins/PluginSlot'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import type { UpdateActionState } from '@/stores/update-check-store'
import {
  iconSlotClass,
  inactiveRowClass,
  sidebarFooterRowClass,
  sidebarHoverBgClass,
  sidebarSessionTitleClass,
} from './sidebar-classes'

type SidebarUpdatePillProps = {
  sidebarOpen: boolean
  updateAvailable?: boolean
  updateChecking?: boolean
  latestVersion?: string
  currentVersion?: string
  updateAction?: UpdateActionState
  onConfirmUpdate?: () => void
  onOpenUpdate?: () => void
}

const pillBaseClass =
  'quickforge-sidebar-update-pill relative inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 pl-2 text-xs font-medium transition-[background-color,border-color,color,transform] duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out)'

/** 设置行右侧轻胶囊：零垂直占位，收起态自动退化为图标按钮；忽略/详情/重试收拢至确认弹窗。 */
function SidebarUpdatePill({
  sidebarOpen,
  updateAvailable,
  updateChecking,
  latestVersion,
  currentVersion,
  updateAction,
  onConfirmUpdate,
  onOpenUpdate,
}: SidebarUpdatePillProps) {
  const phase = updateAction?.phase ?? 'idle'
  if (phase === 'idle' && (!updateAvailable || !latestVersion)) return null

  const failed = phase === 'error'
  const completed = phase === 'completed'
  const busy = phase === 'updating' || phase === 'restarting' || (phase === 'idle' && updateChecking)
  const collapsedRowClass = cn(sidebarFooterRowClass(false), 'min-h-9 w-full shrink-0 rounded-lg')

  if (busy || completed) {
    const tooltip = completed
      ? updateAction?.message || t('updateRestarted')
      : phase === 'restarting'
        ? `${t('updateRestartingShort')} · ${t('updateAutoReloadHint')}`
        : phase === 'updating'
          ? `${t('updatingQuickForge')} · ${t('updateAutoReloadHint')}`
          : t('checkingUpdate')

    if (!sidebarOpen) {
      return (
        <div
          className={cn(collapsedRowClass, completed ? 'text-[var(--success)]' : 'text-muted-foreground')}
          role="status"
          aria-label={tooltip}
          title={tooltip}
        >
          <span className={iconSlotClass}>
            {completed ? (
              <CheckCircle2 aria-hidden="true" className="size-4" />
            ) : (
              <Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
            )}
          </span>
        </div>
      )
    }

    const shortLabel = completed
      ? t('updateCompletedPill')
      : phase === 'restarting'
        ? t('updateRestartingPill')
        : phase === 'updating'
          ? t('updatingPill')
          : t('checkingUpdatePill')

    return (
      <div
        className={cn(
          pillBaseClass,
          completed
            ? 'border-[color-mix(in_oklab,var(--success)_24%,transparent)] bg-[color-mix(in_oklab,var(--success)_10%,transparent)] text-[var(--success)] dark:border-[color-mix(in_oklab,var(--success)_28%,transparent)] dark:bg-[color-mix(in_oklab,var(--success)_14%,transparent)]'
            : 'border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-[color-mix(in_oklab,var(--foreground)_5%,transparent)] text-muted-foreground',
        )}
        role="status"
        aria-label={tooltip}
        title={tooltip}
      >
        {completed ? (
          <Check aria-hidden="true" className="size-3.5 shrink-0" />
        ) : (
          <Loader2 aria-hidden="true" className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
        )}
        <span className={cn('truncate', !completed && 'quickforge-text-shimmer')}>{shortLabel}</span>
      </div>
    )
  }

  const version = latestVersion || ''
  const errorDetail = failed ? updateAction?.error || t('updateFailed') : ''
  const tooltip = failed
    ? `${t('updateFailedShort')} · ${errorDetail}`
    : currentVersion
      ? t('newVersionTooltipWithCurrent', { current: currentVersion, version })
      : t('newVersionClickToUpdate', { version })
  const triggerUpdate = onConfirmUpdate ?? onOpenUpdate

  if (!sidebarOpen) {
    const CollapsedIcon = failed ? AlertCircle : ArrowUpCircle
    return (
      <>
        <button
          type="button"
          className={cn(
            collapsedRowClass,
            sidebarHoverBgClass,
            'active:scale-[0.97]',
            failed ? 'text-destructive' : 'text-[var(--info)]',
          )}
          onClick={triggerUpdate}
          aria-label={tooltip}
          title={tooltip}
        >
          <span className={iconSlotClass}>
            <CollapsedIcon aria-hidden="true" className="size-4" />
          </span>
          <span
            aria-hidden="true"
            className={cn(
              'absolute right-1.5 top-1.5 size-1.5 rounded-full ring-2 ring-[var(--quickforge-sidebar-bg)]',
              failed ? 'bg-destructive' : 'bg-[var(--info)]',
            )}
          />
        </button>
        {failed ? <span className="sr-only" role="alert">{errorDetail}</span> : null}
      </>
    )
  }

  return (
    <>
      <button
        type="button"
        className={cn(
          pillBaseClass,
          'max-w-[7.5rem] active:scale-[0.97]',
          failed
            ? 'border-[color-mix(in_oklab,var(--destructive)_25%,transparent)] bg-[color-mix(in_oklab,var(--destructive)_10%,transparent)] text-destructive hover:bg-[color-mix(in_oklab,var(--destructive)_16%,transparent)] dark:border-[color-mix(in_oklab,var(--destructive)_30%,transparent)] dark:bg-[color-mix(in_oklab,var(--destructive)_15%,transparent)] dark:hover:bg-[color-mix(in_oklab,var(--destructive)_23%,transparent)]'
            : 'border-[color-mix(in_oklab,var(--info)_22%,transparent)] bg-[color-mix(in_oklab,var(--info)_9%,transparent)] text-[var(--info)] hover:bg-[color-mix(in_oklab,var(--info)_15%,transparent)] dark:border-[color-mix(in_oklab,var(--info)_28%,transparent)] dark:bg-[color-mix(in_oklab,var(--info)_14%,transparent)] dark:hover:bg-[color-mix(in_oklab,var(--info)_22%,transparent)]',
        )}
        onClick={triggerUpdate}
        aria-label={tooltip}
        title={tooltip}
      >
        {failed ? (
          <AlertCircle aria-hidden="true" className="size-3.5 shrink-0" />
        ) : (
          <ArrowUp aria-hidden="true" className="size-3.5 shrink-0" />
        )}
        <span className="truncate">{failed ? t('updateFailedShort') : version}</span>
      </button>
      {failed ? <span className="sr-only" role="alert">{errorDetail}</span> : null}
    </>
  )
}

/** 侧栏底部：远程服务器入口、插件插槽、设置与右侧更新轻胶囊。 */
export function SidebarFooter({
  sidebarOpen,
  currentServerUrl,
  currentServerAlias,
  onOpenServer,
  onOpenSettings,
  ...updateProps
}: SidebarUpdatePillProps & {
  currentServerUrl?: string
  currentServerAlias?: string
  onOpenServer?: () => void
  onOpenSettings: () => void
}) {
  const footerRowClass = sidebarFooterRowClass(sidebarOpen)

  return (
    <div className="mt-auto shrink-0 border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-3 py-3">
      {currentServerUrl && onOpenServer ? (
        <button
          type="button"
          className={cn(footerRowClass, 'min-h-9 w-full shrink-0 rounded-lg', inactiveRowClass)}
          onClick={onOpenServer}
          aria-label={currentServerAlias ? `${currentServerAlias}（${currentServerUrl}）` : currentServerUrl}
          title={currentServerUrl}
        >
          <span className={iconSlotClass}>
            <Server className="size-4" />
          </span>
          {sidebarOpen ? (
            currentServerAlias ? (
              <span className={cn(sidebarSessionTitleClass, 'min-w-0 flex-1')}>{currentServerAlias}</span>
            ) : (
              <span className={cn(sidebarSessionTitleClass, 'min-w-0 flex-1')}>{currentServerUrl}</span>
            )
          ) : null}
        </button>
      ) : null}
      <PluginSlot
        slot="sidebar.footer"
        className={cn('mb-2 w-full', sidebarOpen ? 'justify-start' : 'justify-center')}
      />
      <div className={cn('flex w-full items-center gap-1', !sidebarOpen && 'flex-col-reverse')}>
        <button
          type="button"
          className={cn(
            footerRowClass,
            sidebarOpen ? 'min-h-9 min-w-0 flex-1 rounded-lg' : 'min-h-9 w-full shrink-0 rounded-lg',
            inactiveRowClass,
          )}
          onClick={onOpenSettings}
          aria-label={t('settings')}
          title={t('settings')}
        >
          <span className={iconSlotClass}>
            <Settings className="size-4" />
          </span>
          {sidebarOpen ? <span className={sidebarSessionTitleClass}>{t('settings')}</span> : null}
        </button>
        <SidebarUpdatePill sidebarOpen={sidebarOpen} {...updateProps} />
      </div>
    </div>
  )
}
