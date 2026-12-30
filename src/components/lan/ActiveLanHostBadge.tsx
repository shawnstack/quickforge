import { t } from '@/lib/i18n'
import { switchActiveLanHost, useActiveLanHost } from '@/lib/lan-host-context'
import { useUIStore } from '@/stores/ui-store'

/** 对话顶栏远程电脑一体化状态胶囊：左侧点开网络设置，右侧一键返回本机。 */
export function ActiveLanHostBadge() {
  const activeLanHost = useActiveLanHost()
  if (!activeLanHost) return null
  const addr = activeLanHost.baseUrl.replace(/^https?:\/\//, '')

  return (
    <div
      className="hidden h-7 shrink-0 items-center overflow-hidden rounded-full border border-[color-mix(in_oklab,var(--info)_24%,transparent)] bg-[color-mix(in_oklab,var(--info)_8%,transparent)] md:inline-flex"
      title={addr}
    >
      <button
        type="button"
        onClick={() => useUIStore.getState().requestSettingsTab('network')}
        className="inline-flex h-full items-center gap-1.5 pr-2 pl-2.5 text-xs font-medium text-[var(--info)] transition-colors duration-(--quickforge-dur-fast) hover:bg-[color-mix(in_oklab,var(--info)_10%,transparent)]"
      >
        <span className="size-1.5 shrink-0 rounded-full bg-[var(--info)]" aria-hidden="true" />
        <span className="max-w-[140px] truncate">{activeLanHost.name}</span>
      </button>
      <span className="h-3 w-px shrink-0 bg-[color-mix(in_oklab,var(--info)_22%,transparent)]" aria-hidden="true" />
      <button
        type="button"
        onClick={() => switchActiveLanHost(null)}
        className="inline-flex h-full items-center pr-2.5 pl-2 text-[11.5px] text-[color-mix(in_oklab,var(--info)_82%,var(--foreground))] transition-colors duration-(--quickforge-dur-fast) hover:bg-[color-mix(in_oklab,var(--info)_14%,transparent)] hover:text-foreground"
      >
        {t('lanPairingBackToLocal')}
      </button>
    </div>
  )
}
