import { useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
import { useModalIsolation } from '@/hooks/useModalIsolation'
import {
  DIALOG_CARD,
  DIALOG_FIELD,
  DIALOG_GHOST,
  DIALOG_OVERLAY,
  DIALOG_PRIMARY,
} from './bot-dialog-styles'

/** 新建 bot：只问一个名字，其余（目录、记忆、会话）都由服务端建。 */
export function NewBotDialog({
  open,
  pending,
  error,
  onCancel,
  onCreate,
}: {
  open: boolean
  pending?: boolean
  error?: string | null
  onCancel: () => void
  onCreate: (name: string) => void
}) {
  const [name, setName] = useState('')
  const panelRef = useRef<HTMLDivElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)

  useDialogFocusTrap(panelRef, { enabled: open })
  useModalIsolation(overlayRef, { enabled: open })

  const trimmed = name.trim()
  if (!open) return null

  return (
    <div ref={overlayRef} className={DIALOG_OVERLAY} role="dialog" aria-modal="true" aria-label={t('newBot')}>
      <div ref={panelRef} className={cn(DIALOG_CARD, 'max-w-md')}>
        <div className="px-5 pt-4 pb-2">
          <div className="text-sm font-semibold">{t('newBot')}</div>
          <div className="mt-1 text-xs leading-5 text-muted-foreground">{t('newBotHint')}</div>
        </div>
        <div className="flex flex-col gap-3 px-5 pb-4">
          <input
            className={DIALOG_FIELD}
            value={name}
            autoFocus
            placeholder={t('newBotNamePlaceholder')}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && trimmed && !pending) onCreate(trimmed)
              if (event.key === 'Escape') onCancel()
            }}
            aria-label={t('newBotName')}
          />
          <div className="truncate text-[11px] leading-4 text-muted-foreground">
            {t('newBotWorkspace').replace('{path}', '~/.quickforge/bots/')}
          </div>
          {error ? <div className="text-xs leading-5 text-destructive">{error}</div> : null}
        </div>
        <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
          <button type="button" className={DIALOG_GHOST} onClick={onCancel}>{t('cancel')}</button>
          <button
            type="button"
            className={DIALOG_PRIMARY}
            disabled={!trimmed || pending}
            onClick={() => onCreate(trimmed)}
          >
            {pending ? <Loader2 className="size-4 animate-spin" /> : t('create')}
          </button>
        </div>
      </div>
    </div>
  )
}
