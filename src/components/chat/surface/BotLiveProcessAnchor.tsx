import { ChevronRight } from 'lucide-react'
import { t } from '@/lib/i18n'
import type { BotProcessOpenRequest } from '@/lib/bot-process-turn'
import type { BotLiveProcessState } from './bot-live-process'

type BotLiveProcessAnchorProps = {
  state: BotLiveProcessState
  onOpenBotProcess: (request: BotProcessOpenRequest) => void
}

/**
 * Bot 对话流末尾（正在回复位置）的轻量「运行详情」小口按钮，点击打开右侧本轮 bot-process 页签。
 */
export function BotLiveProcessAnchor({ state, onOpenBotProcess }: BotLiveProcessAnchorProps) {
  const statusSummary = state.toolCountLabel
    ? `${state.statusLabel} · ${state.toolCountLabel}`
    : state.statusLabel
  return (
    <div className="quickforge-bot-live-process-row px-4">
      <button
        type="button"
        className="quickforge-bot-live-process"
        data-quickforge-action="open-bot-process"
        data-quickforge-bot-live="true"
        data-phase={state.phase}
        title={t('botProcessLiveOpenTitle')}
        aria-label={`${statusSummary} · ${t('botProcessLiveOpenTitle')}`}
        onClick={() => onOpenBotProcess(state.request)}
      >
        <span className="quickforge-bot-live-dot" aria-hidden="true" />
        <span className="quickforge-bot-live-status quickforge-tool-running-sweep">{state.statusLabel}</span>
        {state.toolCountLabel ? (
          <span className="quickforge-bot-live-meta">{state.toolCountLabel}</span>
        ) : null}
        <span className="quickforge-bot-live-sep" aria-hidden="true" />
        <span className="quickforge-bot-live-link">
          <span>{t('botProcessLiveDetails')}</span>
          <ChevronRight className="quickforge-bot-live-chevron size-3.5" aria-hidden="true" />
        </span>
      </button>
    </div>
  )
}
