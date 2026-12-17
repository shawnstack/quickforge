/* eslint-disable react-refresh/only-export-components -- exports InlineCardContent plus external URL allowlist helpers covered by tests. */
import { Fragment, useCallback, useEffect, useMemo, useRef } from 'react'
import { cardNeedsRecord, inlineCardDigest } from 'simple-intelligent-ui'
import {
  CardView,
  DEFAULT_CARD_MESSAGES,
  ZH_CARD_MESSAGES,
  type CardMarkdownProps,
} from 'simple-intelligent-ui/react'
import 'simple-intelligent-ui/styles.css'
import './inline-cards.css'
import { getAppLanguage, t } from '@/lib/i18n'
import { parseSafeInlineCardReply } from '@/lib/inline-cards-parser'
import {
  findMatchingInlineCardRecord,
  inlineCardDispatchKey,
  isPendingSessionId,
  useInlineCardsStore,
} from '@/stores/inline-cards-store'
import { MarkdownBlock } from '../surface/Markdown'
import { useInlineCardsSurface } from '../surface/surface-context'

export type InlineCardContentProps = {
  content: string
  finalized: boolean
  processFinalSummary?: boolean
  itemId: string
  messageTimestamp?: number
  cardIndexOffset?: number
}

/** Parses an external card URL and returns its normalized href only for http(s) schemes. */
export function resolveSafeExternalCardUrl(rawUrl: string): string | null {
  if (typeof rawUrl !== 'string') return null
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.href
  } catch {
    return null
  }
}

/** Opens an external card URL in a new tab only when it passes the http(s) protocol allowlist. */
export function openExternalCardUrl(url: string): void {
  if (typeof window === 'undefined') return
  const safeUrl = resolveSafeExternalCardUrl(url)
  if (!safeUrl) return
  window.open(safeUrl, '_blank', 'noopener,noreferrer')
}

function indexReplySegments(segments: ReturnType<typeof parseSafeInlineCardReply>['segments'], cardIndexOffset: number) {
  const result: Array<
    | { kind: 'text'; segmentIndex: number; text: string }
    | {
        kind: 'card'
        segmentIndex: number
        absoluteCardIndex: number
        segment: Extract<ReturnType<typeof parseSafeInlineCardReply>['segments'][number], { type: 'card' }>
        digest: string
      }
  > = []
  let nextCardIndex = cardIndexOffset
  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex += 1) {
    const segment = segments[segmentIndex]!
    if (segment.type === 'text') {
      result.push({ kind: 'text', segmentIndex, text: segment.text })
      continue
    }
    const absoluteCardIndex = nextCardIndex
    nextCardIndex += 1
    result.push({
      kind: 'card',
      segmentIndex,
      absoluteCardIndex,
      segment,
      digest: segment.digest || inlineCardDigest(JSON.stringify(segment.card)),
    })
  }
  return result
}

/**
 * Renders an assistant text block containing `<card>` segments by interleaving
 * QuickForge's MarkdownBlock with stateful simple-intelligent-ui CardView blocks.
 */
export default function InlineCardContent({
  content,
  finalized,
  processFinalSummary = false,
  itemId,
  messageTimestamp,
  cardIndexOffset = 0,
}: InlineCardContentProps) {
  const surface = useInlineCardsSurface()
  const activeSessionId = useInlineCardsStore((state) => state.activeSessionId)
  const sessionCards = useInlineCardsStore((state) => (
    surface.sessionId ? state.cardsBySession[surface.sessionId] : undefined
  ))
  const dispatchStateByCard = useInlineCardsStore((state) => state.dispatchStateByCard)
  const loadSessionCards = useInlineCardsStore((state) => state.loadSessionCards)
  const saveCardValues = useInlineCardsStore((state) => state.saveCardValues)
  const submitCardAction = useInlineCardsStore((state) => state.submitCardAction)
  const retryCardDispatch = useInlineCardsStore((state) => state.retryCardDispatch)
  const retriedSyncKeyRef = useRef<string | null>(null)

  const parsed = useMemo(
    () => parseSafeInlineCardReply(content, { streaming: !finalized }),
    [content, finalized],
  )

  const messages = getAppLanguage() === 'zh' ? ZH_CARD_MESSAGES : DEFAULT_CARD_MESSAGES

  const indexedSegments = useMemo(
    () => indexReplySegments(parsed.segments, cardIndexOffset),
    [cardIndexOffset, parsed.segments],
  )

  const renderCardMarkdown = useCallback(({ text, className, inline }: CardMarkdownProps) => {
    if (inline) {
      return <span className={className}>{text}</span>
    }
    return (
      <div className={className ? `hc-md ${className}` : 'hc-md'}>
        <MarkdownBlock content={text} finalized={finalized} />
      </div>
    )
  }, [finalized])

  const hasCards = indexedSegments.some((entry) => entry.kind === 'card')
  const hasUnmatchedInteractiveCard = useMemo(() => {
    if (!finalized || !surface.sessionId || isPendingSessionId(surface.sessionId)) return false
    return indexedSegments.some((entry) => {
      if (entry.kind !== 'card') return false
      if (entry.segment.streaming || !entry.segment.closed || entry.segment.interactionBroken) return false
      if (!cardNeedsRecord(entry.segment.card)) return false
      return !findMatchingInlineCardRecord(
        sessionCards,
        itemId,
        entry.absoluteCardIndex,
        entry.digest,
        messageTimestamp,
      )?.id
    })
  }, [finalized, indexedSegments, itemId, messageTimestamp, sessionCards, surface.sessionId])

  useEffect(() => {
    if (!surface.sessionId || isPendingSessionId(surface.sessionId)) return
    if (activeSessionId && activeSessionId !== surface.sessionId) {
      retriedSyncKeyRef.current = null
      return
    }
    if (!hasUnmatchedInteractiveCard) {
      retriedSyncKeyRef.current = null
      return
    }
    const retryKey = `${surface.sessionId}:${itemId}`
    if (retriedSyncKeyRef.current === retryKey) return
    retriedSyncKeyRef.current = retryKey
    void loadSessionCards(surface.sessionId, { baseUrl: surface.baseUrl })
  }, [activeSessionId, hasUnmatchedInteractiveCard, itemId, loadSessionCards, surface.baseUrl, surface.sessionId])

  if (!hasCards) {
    return (
      <MarkdownBlock
        content={content}
        finalized={finalized}
        processFinalSummary={processFinalSummary}
      />
    )
  }

  return (
    <div className="qf-inline-card-host">
      {indexedSegments.map((entry) => {
        if (entry.kind === 'text') {
          return (
            <Fragment key={`text-${entry.segmentIndex}`}>
              <MarkdownBlock
                content={entry.text}
                finalized={finalized}
                processFinalSummary={processFinalSummary}
              />
            </Fragment>
          )
        }

        const { absoluteCardIndex, segment, digest } = entry
        const matchedRecord = findMatchingInlineCardRecord(
          sessionCards,
          itemId,
          absoluteCardIndex,
          digest,
          messageTimestamp,
        )
        const needsRecord = cardNeedsRecord(segment.card)
        const isStreamingCard = Boolean(segment.streaming || !segment.closed)
        const isReadOnly = Boolean(
          surface.readOnly
          || isStreamingCard
          || segment.interactionBroken
          || (needsRecord && !matchedRecord?.id),
        )
        const showReadOnlyHint = Boolean(surface.readOnly && needsRecord && matchedRecord?.status !== 'done')
        const recordId = matchedRecord?.id
        const sessionId = surface.sessionId
        const dispatchState = sessionId && recordId
          ? dispatchStateByCard[inlineCardDispatchKey(sessionId, recordId)]
          : undefined

        return (
          <div key={`card-${absoluteCardIndex}`}>
            <CardView
              card={matchedRecord ? undefined : segment.card}
              record={matchedRecord}
              includeVersion={true}
              readOnly={isReadOnly}
              skeleton={segment.streaming}
              formulas={!finalized || isStreamingCard ? false : undefined}
              messages={messages}
              renderMarkdown={renderCardMarkdown}
              onOpenUrl={openExternalCardUrl}
              onValuesChange={!isReadOnly && sessionId && recordId
                ? (delta, options) => saveCardValues(sessionId, recordId, delta, {
                    baseUrl: surface.baseUrl,
                    getWriteHeaders: surface.getWriteHeaders,
                    keepalive: options?.keepalive,
                  })
                : undefined}
              onAction={!isReadOnly && sessionId && recordId
                ? async (request) => {
                    const rawDraft = surface.peekComposerDraft?.() ?? null
                    const note = rawDraft?.trim() || undefined
                    const outcome = await submitCardAction(sessionId, recordId, request, {
                      baseUrl: surface.baseUrl,
                      getWriteHeaders: surface.getWriteHeaders,
                      note,
                      onDispatched: surface.onCardDispatched,
                    })
                    if (outcome?.ok && rawDraft !== null) {
                      surface.clearComposerDraftIfUnchanged?.(rawDraft)
                    }
                    return outcome
                  }
                : undefined}
            />
            {dispatchState?.status === 'queued' ? (
              <div className="qf-inline-card-status qf-inline-card-status-queued" role="status">
                {t('inlineCardQueuedHint')}
              </div>
            ) : null}
            {dispatchState?.status === 'failed' ? (
              <div className="qf-inline-card-status qf-inline-card-status-failed" role="alert">
                <span>{t('inlineCardDispatchFailedHint')}</span>
                {!surface.readOnly && sessionId && recordId ? (
                  <button
                    type="button"
                    className="qf-inline-card-retry-btn"
                    disabled={Boolean(dispatchState.retrying)}
                    onClick={() => {
                      void retryCardDispatch(sessionId, recordId, {
                        baseUrl: surface.baseUrl,
                        getWriteHeaders: surface.getWriteHeaders,
                        onDispatched: surface.onCardDispatched,
                      })
                    }}
                  >
                    {dispatchState.retrying ? t('inlineCardRetryingDispatch') : t('inlineCardRetryDispatch')}
                  </button>
                ) : null}
              </div>
            ) : null}
            {showReadOnlyHint ? (
              <div className="qf-inline-card-readonly-hint">{t('inlineCardReadOnlyHint')}</div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
