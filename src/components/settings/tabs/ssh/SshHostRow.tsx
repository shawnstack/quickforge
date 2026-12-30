import {
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Loader2,
  MoreHorizontal,
  Pencil,
  PlugZap,
  Server,
  Terminal,
  Trash2,
  Unplug,
} from 'lucide-react'
import type { RefObject } from 'react'
import { t } from '@/lib/i18n'
import type { SshHostProfile, SshHostStatus } from '@/lib/ssh-types'
import { cn } from '@/lib/utils'

function statusTone(status?: string): string {
  if (status === 'ready') return 'bg-[var(--success)]'
  if (status === 'connecting' || status === 'bootstrapping' || status === 'reconnecting' || status === 'verifying_host_key') {
    return 'bg-[var(--warning)] animate-pulse motion-reduce:animate-none'
  }
  if (status === 'error') return 'bg-destructive'
  return 'bg-muted-foreground/35'
}

const subtleDangerIconBtnClass =
  'inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-destructive/10 hover:text-destructive disabled:opacity-45'

const subtleIconBtnClass =
  'inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-muted hover:text-foreground disabled:opacity-45'

export type SshHostRowProps = {
  host: SshHostProfile
  status?: SshHostStatus
  busy: boolean
  menuOpen: boolean
  logsOpen: boolean
  menuContainerRef?: RefObject<HTMLDivElement | null>
  onAddRemoteProject: () => void
  onToggleMenu: () => void
  onConnect: () => void
  onDisconnect: () => void
  onEdit: () => void
  onToggleLogs: () => void
  onDelete: () => void
}

/** 单条 SSH 远程主机行：统一图标槽、状态点、安全标记、主操作按钮、溢出菜单与可折叠引导日志。 */
export function SshHostRow({
  host,
  status,
  busy,
  menuOpen,
  logsOpen,
  menuContainerRef,
  onAddRemoteProject,
  onToggleMenu,
  onConnect,
  onDisconnect,
  onEdit,
  onToggleLogs,
  onDelete,
}: SshHostRowProps) {
  const isReady = status?.status === 'ready'
  const statusDetail = status?.systemInfo
    ? [
        `${status.systemInfo.platform}/${status.systemInfo.arch}`,
        `Node ${status.systemInfo.nodeVersion}`,
        status.daemon ? `qf-remote #${status.daemon.hash.slice(0, 8)} (${status.daemon.transport})` : '',
      ].filter(Boolean).join(' · ')
    : status?.status || 'disconnected'

  return (
    <div className="border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] last:border-b-0">
      <div className="flex items-center justify-between gap-3 px-5 py-3 transition-colors duration-(--quickforge-dur-fast) hover:bg-muted/25">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/75 text-foreground/75">
            <Server className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-[13px] font-medium text-foreground">{host.name}</span>
              <span
                className={cn('size-1.5 shrink-0 rounded-full', statusTone(status?.status))}
                title={statusDetail}
                aria-label={statusDetail}
              />
              {host.readOnly && (
                <span className="rounded-full bg-[color-mix(in_oklab,var(--warning)_14%,transparent)] px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-[color-mix(in_oklab,var(--warning)_84%,var(--foreground))]">
                  {t('sshReadOnlyBadge')}
                </span>
              )}
              {host.disallowYolo && (
                <span className="rounded-full bg-[color-mix(in_oklab,var(--warning)_14%,transparent)] px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-[color-mix(in_oklab,var(--warning)_84%,var(--foreground))]">
                  {t('sshNoYoloBadge')}
                </span>
              )}
            </div>
            <div className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
              {host.username}@{host.host}:{host.port}
              {host.defaultRemotePath ? ` · ${host.defaultRemotePath}` : ''}
            </div>
            {status?.error && (
              <div role="alert" className="mt-1 truncate text-xs text-destructive">
                {status.error}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={busy}
            onClick={onAddRemoteProject}
            title={t('sshAddRemoteProject')}
            className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact inline-flex items-center gap-1.5"
          >
            <FolderPlus className="size-3.5 shrink-0" />
            <span>{t('sshAddRemoteProject')}</span>
          </button>

          <div ref={menuOpen ? menuContainerRef : undefined} className="relative">
            <button
              type="button"
              disabled={busy}
              aria-label={t('sshMoreActions')}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title={t('sshMoreActions')}
              onClick={onToggleMenu}
              className={cn(subtleIconBtnClass, menuOpen && 'bg-muted text-foreground')}
            >
              {busy
                ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
                : <MoreHorizontal className="size-4" />}
            </button>

            {menuOpen && (
              <div
                role="menu"
                aria-label={t('sshMoreActions')}
                className="quickforge-menu-in absolute right-0 top-[calc(100%+4px)] z-30 min-w-36 origin-top-right rounded-xl border border-border bg-popover p-1 text-xs text-popover-foreground shadow-quickforge"
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled={busy}
                  aria-label={isReady ? t('sshReconnect') : t('sshConnect')}
                  onClick={onConnect}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-muted"
                >
                  <PlugZap className="size-3.5 shrink-0 text-muted-foreground" />
                  <span>{isReady ? t('sshReconnect') : t('sshConnect')}</span>
                </button>
                {isReady && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={busy}
                    aria-label={t('sshDisconnect')}
                    onClick={onDisconnect}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-muted"
                  >
                    <Unplug className="size-3.5 shrink-0 text-muted-foreground" />
                    <span>{t('sshDisconnect')}</span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  disabled={busy}
                  onClick={onEdit}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-muted"
                >
                  <Pencil className="size-3.5 shrink-0 text-muted-foreground" />
                  <span>{t('sshEditHost')}</span>
                </button>
                {status?.logs && status.logs.length > 0 && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={onToggleLogs}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-muted"
                  >
                    <Terminal className="size-3.5 shrink-0 text-muted-foreground" />
                    <span>{t('sshBootstrapLogs')} ({status.logs.length})</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={busy}
            title={t('delete')}
            aria-label={`${t('delete')} ${host.name}`}
            onClick={onDelete}
            className={subtleDangerIconBtnClass}
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </div>

      {logsOpen && status?.logs && status.logs.length > 0 && (
        <div className="border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-muted/20 px-5 py-2.5">
          <button
            type="button"
            className="flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
            onClick={onToggleLogs}
          >
            <ChevronDown className="size-3" />
            <span>{t('sshBootstrapLogs')} ({status.logs.length})</span>
          </button>
          <pre className="mt-1.5 max-h-36 overflow-auto rounded-lg bg-muted/50 p-2 font-mono text-[10.5px] leading-relaxed text-muted-foreground">
            {status.logs.map((entry) => `${new Date(entry.ts).toLocaleTimeString()}  ${entry.message}`).join('\n')}
          </pre>
        </div>
      )}
      {!logsOpen && status?.logs && status.logs.length > 0 && status.status === 'error' && (
        <div className="px-5 pb-2.5">
          <button
            type="button"
            className="flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
            onClick={onToggleLogs}
          >
            <ChevronRight className="size-3" />
            <span>{t('sshBootstrapLogs')} ({status.logs.length})</span>
          </button>
        </div>
      )}
    </div>
  )
}
