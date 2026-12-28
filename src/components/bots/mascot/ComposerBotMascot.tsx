import { memo } from 'react'
import type { BotSummary } from '@/components/bots/bots-data'
import { BotMascot } from './BotMascot'
import type { MascotStateId } from './mascot-geometry'
import { resolveMascotTitle } from './mascot-state'
import { useMascotActions } from './use-mascot-actions'
import { useMascotStroll } from './use-mascot-stroll'

export type ComposerBotMascotProps = {
  botMode: boolean
  composerMascotVisible: boolean
  activeBot: BotSummary | null
  mascotState: MascotStateId
  mascotPraiseCounter: number
  mascotError: string | null
  mascotWaitingForUser: boolean
  onActionClick: () => void
}

/** Isolates composer mascot peek/ambient/stroll timers inside a leaf component so typing never re-renders AppMain. */
export const ComposerBotMascot = memo(function ComposerBotMascot({
  botMode,
  composerMascotVisible,
  activeBot,
  mascotState,
  mascotPraiseCounter,
  mascotError,
  mascotWaitingForUser,
  onActionClick,
}: ComposerBotMascotProps) {
  const mascotStrolling = useMascotStroll(botMode && mascotState === 'idle')
  const mascotAction = useMascotActions(
    botMode && composerMascotVisible && (activeBot?.mascot.animated ?? true),
    mascotState,
    mascotStrolling,
    activeBot?.id,
    mascotPraiseCounter,
  )
  const composerMascotTitle = resolveMascotTitle(
    mascotStrolling ? 'walk' : mascotAction ?? mascotState,
    { error: mascotError, waitingForUser: mascotWaitingForUser },
  )
  return (
    <BotMascot
      state={mascotStrolling ? 'walk' : mascotAction ?? mascotState}
      size={79}
      look={activeBot?.mascot}
      title={composerMascotTitle}
      stroll={mascotStrolling}
      interactive
      onActionClick={onActionClick}
    />
  )
})
