import { AlertCircle, CheckCircle2, DownloadCloud, Loader2, Server, Settings, X } from 'lucide-react'
import { PluginSlot } from '@/components/plugins/PluginSlot'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import type { UpdateActionState } from '@/stores/update-check-store'
import {
  iconSlotClass,
  inactiveRowClass,
  sidebarFooterRowClass,
  sidebarSessionTitleClass,
} from './sidebar-classes'

type SidebarUpdateCardProps = {
  sidebarOpen: boolean
  updateAvailable?: boolean
  updateChecking?: boolean
  latestVersion?: string
  currentVersion?: string
  updateAction?: UpdateActionState
  onConfirmUpdate?: () => void
  onClearUpdateError?: () => void
  onOpenUpdate?: () => void
  onDismissUpdate?: () => void
}

/** 状态与操作分开：查看详情不触发安装，重试与首次更新共用确认入口。 */
function SidebarUpdateCard({
  sidebarOpen,
  updateAvailable,
  updateChecking,
  latestVersion,
  currentVersion,
  updateAction,
  onConfirmUpdate,
  onClearUpdateError,
  onOpenUpdate,
  onDismissUpdate,
}: SidebarUpdateCardProps) {
  const phase = updateAction?.phase ?? 'idle'
  if (phase === 'idle' && (!updateAvailable || !latestVersion)) return null

  const failed = phase === 'error'
  const completed = phase === 'completed'
  const busy = phase === 'updating' || phase === 'restarting' || (phase === 'idle' && updateChecking)
  const Icon = failed ? AlertCircle : completed ? CheckCircle2 : busy ? Loader2 : DownloadCloud
  const icon = (
    <span className={cn(iconSlotClass, failed ? 'text-destructive' : 'text-primary')}>
      <Icon aria-hidden="true" className={cn('size-4', busy && 'animate-spin motion-reduce:animate-none')} />
    </span>
  )
  const cardClass = 'mb-2 w-full rounded-lg border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-[color-mix(in_oklab,var(--background)_50%,transparent)]'
  const collapsedClass = cn(sidebarFooterRowClass(false), 'mb-1 min-h-9 w-full rounded-lg')

  if (busy || completed) {
    const title = completed ? updateAction?.message || t('updateRestarted')
      : phase === 'restarting' ? t('updateRestartingShort')
        : phase === 'updating' ? t('updatingQuickForge') : t('checkingUpdate')
    return (
      <div
        className={sidebarOpen ? cn(cardClass, 'flex items-center gap-2 p-2') : collapsedClass}
        role="status"
        aria-label={sidebarOpen ? undefined : title}
        title={title}
      >
        {icon}
        {sidebarOpen ? (
          <div className="min-w-0 text-sm leading-5">
            <div className="font-medium">{title}</div>
            {phase === 'updating' || phase === 'restarting' ? (
              <div className="text-xs text-muted-foreground">{t('updateAutoReloadHint')}</div>
            ) : null}
          </div>
        ) : null}
      </div>
    )
  }

  const version = latestVersion || ''
  const heading = failed ? t('updateFailedShort') : t('newVersionAvailable', { version })
  const description = failed ? updateAction?.error || t('updateFailed')
    : currentVersion ? t('newVersionCurrent', { current: currentVersion }) : ''
  const triggerUpdate = onConfirmUpdate ?? onOpenUpdate
  if (!sidebarOpen) {
    const label = failed ? [heading, description].join(': ') : t('newVersionClickToUpdate', { version })
    return (
      <button
        type="button"
        className={cn(collapsedClass, inactiveRowClass)}
        onClick={failed ? onOpenUpdate ?? triggerUpdate : triggerUpdate}
        aria-label={label}
        title={label}
      >
        {icon}
        <span className={cn('absolute right-1 top-1 size-1.5 rounded-full', failed ? 'bg-destructive' : 'bg-primary')} />
      </button>
    )
  }

  const dismiss = failed ? onClearUpdateError : onDismissUpdate
  const dismissLabel = failed ? t('close') : t('updateLater')
  return (
    <div className={cn(cardClass, 'p-2')}>
      <div className="flex items-start gap-2">
        {icon}
        <div className="min-w-0 flex-1" role={failed ? 'alert' : 'status'}>
          <div className="truncate text-sm font-medium leading-6" title={heading}>{heading}</div>
          {description ? (
            <div className="line-clamp-2 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]" title={description}>
              {description}
            </div>
          ) : null}
        </div>
        {dismiss ? (
          <button
            type="button"
            className={cn(iconSlotClass, inactiveRowClass)}
            onClick={dismiss}
            aria-label={dismissLabel}
            title={dismissLabel}
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">
        {onOpenUpdate ? (
          <button
            type="button"
            className={cn('min-h-7 rounded-md px-2 text-xs transition-colors', inactiveRowClass)}
            onClick={onOpenUpdate}
          >
            {t('viewDetails')}
          </button>
        ) : null}
        {onConfirmUpdate ? (
          <button
            type="button"
            className="min-h-7 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
            onClick={onConfirmUpdate}
          >
            {failed ? t('retry') : t('updateRuntimeNow')}
          </button>
        ) : null}
      </div>
    </div>
  )
}

/** 侧栏底部：更新提示、远程服务器入口、设置。 */
export function SidebarFooter({
  sidebarOpen,
  currentServerUrl,
  currentServerAlias,
  onOpenServer,
  onOpenSettings,
  ...updateProps
}: SidebarUpdateCardProps & {
  currentServerUrl?: string
  currentServerAlias?: string
  onOpenServer?: () => void
  onOpenSettings: () => void
}) {
  const footerRowClass = sidebarFooterRowClass(sidebarOpen)

  return (
    <div className="mt-auto shrink-0 border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-3 py-3">
      <SidebarUpdateCard sidebarOpen={sidebarOpen} {...updateProps} />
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
      <button
        type="button"
        className={cn(footerRowClass, 'min-h-9 w-full shrink-0 rounded-lg', inactiveRowClass)}
        onClick={onOpenSettings}
        aria-label={t('settings')}
        title={t('settings')}
      >
        <span className={iconSlotClass}>
          <Settings className="size-4" />
        </span>
        {sidebarOpen ? <span className={sidebarSessionTitleClass}>{t('settings')}</span> : null}
      </button>
    </div>
  )
}
