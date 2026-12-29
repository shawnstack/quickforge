import { Monitor } from 'lucide-react'
import { t } from '@/lib/i18n'
import { switchActiveLanHost, useActiveLanHost } from '@/lib/lan-host-context'

/** 对话顶栏远程电脑来源标识：仅在当前标签页切换到已配对局域网电脑时展示，支持一键切回本机。 */
export function ActiveLanHostBadge() {
  const activeLanHost = useActiveLanHost()
  if (!activeLanHost) return null
  return (
    <div className="hidden shrink-0 items-center gap-1.5 md:inline-flex">
      <span
        className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2 text-xs font-medium text-sky-700 dark:text-sky-300"
        title={activeLanHost.baseUrl}
      >
        <Monitor className="size-3.5 shrink-0" />
        <span className="max-w-[140px] truncate">{t('lanPairingViewingRemoteBanner', { name: activeLanHost.name })}</span>
      </span>
      <button
        type="button"
        onClick={() => switchActiveLanHost(null)}
        className="inline-flex h-7 items-center rounded-lg border border-border/80 bg-background px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        {t('lanPairingBackToLocal')}
      </button>
    </div>
  )
}
