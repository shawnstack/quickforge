import { useRef } from 'react'
import { Search } from 'lucide-react'
import { t } from '@/lib/i18n'
import { sessionTitle } from '@/lib/types'
import type { QuickForgeSessionMetadata } from '@/lib/types'
import { searchDialogClass } from './sidebar-classes'
import { formatSessionTime } from './sidebar-utils'
import { useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
import { useModalIsolation } from '@/hooks/useModalIsolation'

export type SidebarSearchResult = {
  session: QuickForgeSessionMetadata
  projectName: string
}

/** 侧栏会话搜索对话框：输入即过滤（最多 8 条），点击结果加载会话，Escape/遮罩关闭。 */
export function SidebarSearchDialog({
  query,
  results,
  loadingSessionId,
  inputRef,
  onQueryChange,
  onClose,
  onSelectResult,
}: {
  query: string
  results: SidebarSearchResult[]
  loadingSessionId?: string
  inputRef: React.RefObject<HTMLInputElement | null>
  onQueryChange: (query: string) => void
  onClose: () => void
  onSelectResult: (sessionId: string) => void
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)

  useModalIsolation(overlayRef)
  useDialogFocusTrap(panelRef, { restoreFocus: true })

  return (
    <div ref={overlayRef} className={searchDialogClass} role="dialog" aria-modal="true" aria-label={t('searchDialog')} onMouseDown={() => onClose()}>
      <div ref={panelRef} className="quickforge-dialog-panel-in w-full max-w-xl rounded-2xl border border-border bg-popover p-3 shadow-quickforge" onMouseDown={(event) => event.stopPropagation()}>
        <div className="flex items-center gap-2 rounded-xl border border-input bg-background px-3 py-2 transition-colors focus-within:border-ring">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onClose()
            }}
            placeholder={t('searchDialog')}
            aria-label={t('searchDialog')}
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
          />
        </div>
        <div className="mt-2 max-h-[50vh] overflow-y-auto">
          {query.trim() ? (
            results.length > 0 ? (
              results.map(({ session, projectName }) => (
                <button
                  key={session.id}
                  type="button"
                  aria-busy={loadingSessionId === session.id}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-left transition-colors hover:bg-muted"
                  onClick={() => onSelectResult(session.id)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-foreground">{sessionTitle(session.title)}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">{projectName || t('normalChat')} · {formatSessionTime(session.lastModified)}</span>
                  </span>
                </button>
              ))
            ) : (
              <div className="px-3 py-3 text-xs text-muted-foreground">{t('noSearchResults')}</div>
            )
          ) : (
            <div className="px-3 py-3 text-xs text-muted-foreground">{t('searchHint')}</div>
          )}
        </div>
      </div>
    </div>
  )
}
