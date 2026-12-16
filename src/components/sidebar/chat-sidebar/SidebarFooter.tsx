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
  footerRowClass: string
  updateAvailable?: boolean
  latestVersion?: string
  currentVersion?: string
  updateAction?: UpdateActionState
  onConfirmUpdate?: () => void
  onRetryUpdate?: () => void
  onClearUpdateError?: () => void
  onOpenUpdate?: () => void
  onDismissUpdate?: () => void
}

/** 侧栏底部的版本更新外层卡片，覆盖发现新版本、更新中/重启中与失败重试状态。 */
function SidebarUpdateCard({
  sidebarOpen,
  footerRowClass,
  updateAvailable,
  latestVersion,
  currentVersion,
  updateAction,
  onConfirmUpdate,
  onRetryUpdate,
  onClearUpdateError,
  onOpenUpdate,
  onDismissUpdate,
}: SidebarUpdateCardProps) {
  const phase = updateAction?.phase ?? 'idle'
  const triggerUpdate = onConfirmUpdate ?? onOpenUpdate

  if (phase === 'updating' || phase === 'restarting' || phase === 'completed') {
    const isCompleted = phase === 'completed'
    const title = isCompleted
      ? (updateAction?.message || t('updateRestarted'))
      : phase === 'restarting'
        ? t('updateRestartingShort')
        : t('updatingQuickForge')

    if (!sidebarOpen) {
      return (
        <div
          className={cn(
            footerRowClass,
            'relative mb-2 w-full rounded-lg border border-[color-mix(in_oklab,var(--border)_75%,transparent)] bg-primary/5 text-primary',
          )}
          role="status"
          aria-live="polite"
          aria-label={title}
          title={title}
        >
          <span className={iconSlotClass}>
            {isCompleted ? (
              <CheckCircle2 className="size-4" />
            ) : (
              <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
            )}
          </span>
        </div>
      )
    }

    return (
      <div
        className="mb-2 flex w-full items-center gap-2 rounded-lg border border-[color-mix(in_oklab,var(--border)_75%,transparent)] bg-primary/5 px-2.5 py-2 text-primary"
        role="status"
        aria-live="polite"
      >
        <span className={iconSlotClass}>
          {isCompleted ? (
            <CheckCircle2 className="size-4" />
          ) : (
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-medium leading-tight">{title}</span>
          {!isCompleted ? (
            <span className="mt-0.5 block truncate text-[11px] leading-tight opacity-75">
              {t('updateAutoReloadHint')}
            </span>
          ) : null}
        </span>
      </div>
    )
  }

  if (phase === 'error') {
    const errorMessage = updateAction?.error || t('updateFailed')
    const errorLabel = `${t('updateFailedShort')}: ${errorMessage}`

    if (!sidebarOpen) {
      return (
        <button
          type="button"
          className={cn(
            footerRowClass,
            'relative mb-2 w-full rounded-lg border border-[color-mix(in_oklab,var(--destructive)_30%,transparent)] bg-[color-mix(in_oklab,var(--destructive)_6%,transparent)] text-destructive hover:bg-destructive/10',
          )}
          onClick={onOpenUpdate ?? onRetryUpdate ?? triggerUpdate}
          aria-label={errorLabel}
          title={errorLabel}
        >
          <span className={iconSlotClass}>
            <AlertCircle className="size-4" />
          </span>
          <span className="absolute right-1 top-1 size-2 rounded-full bg-destructive" />
        </button>
      )
    }

    return (
      <div
        className="mb-2 w-full rounded-lg border border-[color-mix(in_oklab,var(--destructive)_30%,transparent)] bg-[color-mix(in_oklab,var(--destructive)_6%,transparent)] px-2.5 py-2 text-destructive"
        role="alert"
      >
        <div className="flex items-start gap-2">
          <span className={cn(iconSlotClass, 'mt-0.5')}>
            <AlertCircle className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-xs font-medium leading-tight">
                {t('updateFailedShort')}
              </span>
              {onClearUpdateError ? (
                <button
                  type="button"
                  className="inline-flex size-5 shrink-0 items-center justify-center rounded-md text-[color-mix(in_oklab,var(--destructive)_70%,transparent)] transition-colors hover:bg-destructive/10 hover:text-destructive"
                  onClick={onClearUpdateError}
                  aria-label={t('close')}
                  title={t('close')}
                >
                  <X className="size-3.5" />
                </button>
              ) : null}
            </div>
            <p
              className="mt-0.5 truncate text-[11px] leading-tight text-[color-mix(in_oklab,var(--destructive)_80%,transparent)]"
              title={errorMessage}
            >
              {errorMessage}
            </p>
            <div className="mt-2 flex items-center gap-1.5">
              {onRetryUpdate ? (
                <button
                  type="button"
                  className="rounded-md bg-[color-mix(in_oklab,var(--destructive)_12%,transparent)] px-2 py-1 text-[11px] font-medium leading-none text-destructive transition-colors hover:bg-[color-mix(in_oklab,var(--destructive)_20%,transparent)]"
                  onClick={onRetryUpdate}
                >
                  {t('retry')}
                </button>
              ) : null}
              {onOpenUpdate ? (
                <button
                  type="button"
                  className="rounded-md px-1.5 py-1 text-[11px] leading-none text-[color-mix(in_oklab,var(--destructive)_80%,transparent)] transition-colors hover:bg-destructive/10 hover:text-destructive"
                  onClick={onOpenUpdate}
                >
                  {t('details')}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (!updateAvailable || !latestVersion) return null

  if (!sidebarOpen) {
    const collapsedLabel = t('newVersionClickToUpdate', { version: latestVersion })
    return (
      <button
        type="button"
        className={cn(
          footerRowClass,
          'relative mb-2 w-full rounded-lg border border-[color-mix(in_oklab,var(--border)_75%,transparent)] bg-primary/5 text-primary hover:bg-[color-mix(in_oklab,var(--primary)_10%,transparent)]',
        )}
        onClick={triggerUpdate}
        aria-label={collapsedLabel}
        title={collapsedLabel}
      >
        <span className={iconSlotClass}>
          <DownloadCloud className="size-4" />
        </span>
        <span className="absolute right-1 top-1 size-2 rounded-full bg-primary" />
      </button>
    )
  }

  return (
    <div className="mb-2 flex w-full items-center gap-1.5 rounded-lg border border-[color-mix(in_oklab,var(--border)_75%,transparent)] bg-primary/5 p-1.5 text-primary transition-colors">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-0.5 text-left transition-colors hover:bg-[color-mix(in_oklab,var(--primary)_8%,transparent)]"
        onClick={triggerUpdate}
        aria-label={t('newVersionClickToUpdate', { version: latestVersion })}
        title={t('newVersionClickToUpdate', { version: latestVersion })}
      >
        <span className={iconSlotClass}>
          <DownloadCloud className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-medium leading-tight">
            {t('newVersionAvailable', { version: latestVersion })}
          </span>
          {currentVersion ? (
            <span className="mt-0.5 block truncate text-[11px] leading-tight opacity-75">
              {t('newVersionCurrent', { current: currentVersion })}
            </span>
          ) : null}
        </span>
      </button>
      <button
        type="button"
        className="shrink-0 rounded-md bg-primary px-2 py-1 text-[11px] font-medium leading-none text-primary-foreground transition-opacity hover:opacity-90"
        onClick={triggerUpdate}
      >
        {t('updateNowShort')}
      </button>
      {onDismissUpdate ? (
        <button
          type="button"
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-[color-mix(in_oklab,var(--primary)_70%,transparent)] transition-colors hover:bg-[color-mix(in_oklab,var(--primary)_10%,transparent)] hover:text-primary"
          onClick={onDismissUpdate}
          aria-label={t('updateLater')}
          title={t('updateLater')}
        >
          <X className="size-3.5" />
        </button>
      ) : null}
    </div>
  )
}

/** 侧栏底部：版本更新外层确认卡片、远程服务器入口、设置。 */
export function SidebarFooter({
  sidebarOpen,
  updateAvailable,
  latestVersion,
  currentVersion,
  updateAction,
  onConfirmUpdate,
  onRetryUpdate,
  onClearUpdateError,
  onOpenUpdate,
  onDismissUpdate,
  currentServerUrl,
  currentServerAlias,
  onOpenServer,
  onOpenSettings,
}: {
  sidebarOpen: boolean
  updateAvailable?: boolean
  latestVersion?: string
  currentVersion?: string
  updateAction?: UpdateActionState
  onConfirmUpdate?: () => void
  onRetryUpdate?: () => void
  onClearUpdateError?: () => void
  onOpenUpdate?: () => void
  onDismissUpdate?: () => void
  currentServerUrl?: string
  currentServerAlias?: string
  onOpenServer?: () => void
  onOpenSettings: () => void
}) {
  const footerRowClass = sidebarFooterRowClass(sidebarOpen)

  return (
    <div className="mt-auto shrink-0 border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-3 py-3">
      <SidebarUpdateCard
        sidebarOpen={sidebarOpen}
        footerRowClass={footerRowClass}
        updateAvailable={updateAvailable}
        latestVersion={latestVersion}
        currentVersion={currentVersion}
        updateAction={updateAction}
        onConfirmUpdate={onConfirmUpdate}
        onRetryUpdate={onRetryUpdate}
        onClearUpdateError={onClearUpdateError}
        onOpenUpdate={onOpenUpdate}
        onDismissUpdate={onDismissUpdate}
      />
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
