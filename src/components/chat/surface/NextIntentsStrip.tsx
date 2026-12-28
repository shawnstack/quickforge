import { memo } from 'react'
import { t } from '@/lib/i18n'
import type { NextIntentItem } from '@/lib/next-intents-parser'
import { useComposerHasText, type ComposerStore } from './composer-store'

export type NextIntentsStripProps = {
  items: ReadonlyArray<NextIntentItem>
  onFill: (item: NextIntentItem) => void
  onSend: (item: NextIntentItem) => void
  onDismiss: () => void
}

export type ComposerNextIntentsSlotProps = NextIntentsStripProps & {
  composerStore: ComposerStore
}

function SendArrowIcon() {
  return (
    <svg className="size-3" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3 8h9.5M8.75 4.25 12.5 8l-3.75 3.75"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function DismissIcon() {
  return (
    <svg className="size-3" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

/** Lightweight suggestion pills above the composer; clicks fill the input by default to avoid accidental sends. */
export function NextIntentsStrip({
  items,
  onFill,
  onSend,
  onDismiss,
}: NextIntentsStripProps) {
  if (!items || items.length === 0) return null

  return (
    <div
      className="quickforge-next-intents-strip"
      role="region"
      aria-label={t('nextIntentsAriaLabel')}
    >
      <div className="quickforge-next-intents-list">
        {items.map((item) => (
          <div
            key={item.id}
            className="quickforge-next-intent-pill"
            data-intent-kind={item.kind}
            data-intent-source={item.source}
          >
            <button
              type="button"
              className="quickforge-next-intent-fill"
              title={t('nextIntentsPillTooltip')}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey) {
                  onSend(item)
                  return
                }
                onFill(item)
              }}
            >
              <span className="quickforge-next-intent-label">{item.label}</span>
            </button>
            <button
              type="button"
              className="quickforge-next-intent-send"
              title={t('nextIntentsSendNowTooltip')}
              aria-label={`${t('nextIntentsSendNowTooltip')}: ${item.label}`}
              onClick={() => onSend(item)}
            >
              <SendArrowIcon />
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        className="quickforge-next-intents-dismiss"
        title={t('nextIntentsDismissTooltip')}
        aria-label={t('nextIntentsDismissTooltip')}
        onClick={onDismiss}
      >
        <DismissIcon />
      </button>
    </div>
  )
}

/** Isolates composer has-text subscription to the suggestion strip leaf so typing does not re-render ChatSurface. */
export const ComposerNextIntentsSlot = memo(function ComposerNextIntentsSlot({
  composerStore,
  items,
  onFill,
  onSend,
  onDismiss,
}: ComposerNextIntentsSlotProps) {
  const composerHasText = useComposerHasText(composerStore)
  if (composerHasText || !items || items.length === 0) return null
  return (
    <NextIntentsStrip
      items={items}
      onFill={onFill}
      onSend={onSend}
      onDismiss={onDismiss}
    />
  )
})
