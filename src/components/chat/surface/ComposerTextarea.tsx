import {
  memo,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type ClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'
import { t, type AppTextKey } from '@/lib/i18n'
import { isTouchMobileDevice, useMobileViewport } from '@/hooks/useMobileViewport'
import type { Attachment } from './ChatTypes'
import { editedRange, expandPathBatches, splicePathBatches, type PathBatch } from './composer-path-chips'
import { useComposerAttachments, useComposerText, type ComposerStore } from './composer-store'
import {
  insertPastedText,
  resolveEditorKeyDown,
  resolveInlinePredictionKeyDown,
  resolveInlinePredictionSuffix,
} from './message-editor-helpers'
import type { InlineComposerPrediction } from './use-next-intents-surface'

const textareaStyle = {
  maxHeight: '200px',
  minHeight: '1lh',
  height: 'auto',
  fieldSizing: 'content',
} as CSSProperties

export interface ComposerTextareaProps {
  store: ComposerStore
  textareaRef: RefObject<HTMLTextAreaElement | null>
  insertPathsRef: MutableRefObject<((paths: string[]) => void) | null>
  isStreaming: boolean
  processingFiles: boolean
  readOnly?: boolean
  readOnlyPlaceholderKey?: AppTextKey
  inlinePrediction?: InlineComposerPrediction | null
  onAcceptInlinePrediction?: (signature: string) => void
  onDismissInlinePrediction?: (signature: string) => void
  onInput?: (value: string) => void
  onSend?: (input: string, attachments: Attachment[]) => void
  onAbort?: () => void
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>, insertPaths: (paths: string[]) => void) => void
}

/** 输入框叶子组件，仅订阅文本与附件切片以避免输入时触发整卡重渲染，并承载内联幽灵预测层。 */
export const ComposerTextarea = memo(function ComposerTextarea({
  store,
  textareaRef,
  insertPathsRef,
  isStreaming,
  processingFiles,
  readOnly = false,
  readOnlyPlaceholderKey = 'sessionLeaseComposerPlaceholder',
  inlinePrediction = null,
  onAcceptInlinePrediction,
  onDismissInlinePrediction,
  onInput,
  onSend,
  onAbort,
  onPaste,
}: ComposerTextareaProps) {
  const value = useComposerText(store)
  const nextId = useRef(0)
  const overlayRef = useRef<HTMLDivElement | null>(null)
  const [isComposing, setIsComposing] = useState(false)
  const [hasContextChips, setHasContextChips] = useState(false)
  const [caretAtEnd, setCaretAtEnd] = useState(true)
  const [suppressedSignature, setSuppressedSignature] = useState<string | null>(null)
  const [projection, setProjection] = useState<{ text: string; canonical: string; batches: PathBatch[] } | null>(null)
  const localValue = useRef<string | null>(null)
  useLayoutEffect(() => store.subscribeText(() => {
    if (localValue.current !== store.getText()) setProjection(null)
  }), [store])
  const current = projection?.canonical === value ? projection : null
  const visible = current?.text ?? value
  const batches = current?.batches ?? []

  const commit = (text: string, groups: PathBatch[]) => {
    const ranges: { start: number; end: number }[] = []
    const canonical = expandPathBatches(text, groups, ranges)
    setProjection(groups.length ? { text, canonical, batches: groups } : null)
    localValue.current = canonical
    store.setText(canonical, ranges)
    localValue.current = null
    onInput?.(canonical)
  }

  const insertPaths = (paths: string[]) => {
    const textarea = textareaRef.current
    if (!textarea || paths.length === 0) return
    const start = textarea.selectionStart ?? textarea.value.length
    const end = textarea.selectionEnd ?? start
    const batch = { id: ++nextId.current, at: start, paths: paths.map(path => ({ id: ++nextId.current, path })) }
    const text = insertPastedText(textarea, '')
    commit(text, splicePathBatches(batches, start, end, 0, batch))
  }

  useLayoutEffect(() => {
    insertPathsRef.current = insertPaths
    return () => {
      if (insertPathsRef.current === insertPaths) insertPathsRef.current = null
    }
  })

  const removePath = (batchId: number, pathId: number) => {
    const groups = batches.map(batch => batch.id !== batchId ? batch : {
      ...batch, paths: batch.paths.filter(item => item.id !== pathId),
    }).filter(batch => batch.paths.length)
    commit(visible, groups)
    textareaRef.current?.focus()
  }
  const hasAttachments = useComposerAttachments(store).length > 0
  const canSend = !!value.trim() || hasAttachments
  const predictionSignature = inlinePrediction?.signature ?? null
  const predictionText = inlinePrediction?.text ?? null
  const isPredictionSuppressed = Boolean(predictionSignature && suppressedSignature === predictionSignature)
  const ghostSuffix = resolveInlinePredictionSuffix(visible, predictionText, {
    readOnly,
    isComposing,
    hasAttachments,
    hasPathChips: batches.length > 0,
    hasContextChips,
    caretAtEnd,
    suppressed: isPredictionSuppressed,
  })
  const hasGhostSuffix = Boolean(ghostSuffix)
  const isTouchMobile = isTouchMobileDevice()
  const isMobileViewport = useMobileViewport()
  const isMobilePrediction = isMobileViewport || isTouchMobile
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null)
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null)
  const lastDoubleTapAcceptAtRef = useRef(0)

  const syncCaretAtEnd = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) {
      setCaretAtEnd(true)
      return
    }
    const len = el.value.length
    const atEnd = el.selectionStart === len && el.selectionEnd === len
    setCaretAtEnd(atEnd)
  }, [])

  const syncPredictionScroll = useCallback(() => {
    const textarea = textareaRef.current
    const overlay = overlayRef.current
    if (!textarea || !overlay) return
    overlay.scrollTop = textarea.scrollTop
    overlay.scrollLeft = textarea.scrollLeft
  }, [textareaRef])

  const syncPredictionOverlay = useCallback(() => {
    const textarea = textareaRef.current
    const overlay = overlayRef.current
    if (!textarea || !overlay) return
    if (textarea.placeholder !== '') textarea.placeholder = ''
    overlay.style.top = `${textarea.offsetTop}px`
    overlay.style.left = `${textarea.offsetLeft}px`
    overlay.style.width = `${textarea.clientWidth}px`
    overlay.style.height = `${textarea.clientHeight}px`
    const style = window.getComputedStyle(textarea)
    overlay.style.paddingTop = style.paddingTop
    overlay.style.paddingRight = style.paddingRight
    overlay.style.paddingBottom = style.paddingBottom
    overlay.style.paddingLeft = style.paddingLeft
    overlay.style.fontFamily = style.fontFamily
    overlay.style.fontSize = style.fontSize
    overlay.style.fontWeight = style.fontWeight
    overlay.style.letterSpacing = style.letterSpacing
    overlay.style.lineHeight = style.lineHeight
    overlay.style.tabSize = style.tabSize
    overlay.scrollTop = textarea.scrollTop
    overlay.scrollLeft = textarea.scrollLeft
  }, [textareaRef])

  useLayoutEffect(() => {
    const textarea = textareaRef.current
    const inputCard = textarea?.parentElement
    if (!inputCard) return
    const syncChipsAndPosition = () => {
      const nextHasChips = Boolean(inputCard.querySelector('.quickforge-context-chips'))
      setHasContextChips(nextHasChips)
      if (!nextHasChips) syncPredictionOverlay()
    }
    syncChipsAndPosition()
    if (typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver((records) => {
      const hasExternalMutation = records.some((record) =>
        [...record.addedNodes, ...record.removedNodes].some(
          (node) => !(node instanceof HTMLElement && node.classList.contains('quickforge-inline-prediction-overlay')),
        ))
      if (hasExternalMutation) syncChipsAndPosition()
    })
    observer.observe(inputCard, { childList: true })
    return () => observer.disconnect()
  }, [syncPredictionOverlay, textareaRef])

  useLayoutEffect(() => {
    if (!hasGhostSuffix) return
    syncPredictionOverlay()
    const textarea = textareaRef.current
    if (!textarea || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => syncPredictionOverlay())
    observer.observe(textarea)
    return () => observer.disconnect()
  }, [hasGhostSuffix, syncPredictionOverlay, textareaRef])

  useLayoutEffect(() => {
    if (!hasGhostSuffix) return
    syncPredictionScroll()
  }, [hasGhostSuffix, syncPredictionScroll, visible])

  const hasVisibleText = visible.length > 0

  useLayoutEffect(() => {
    if (!predictionText || !hasVisibleText) {
      setCaretAtEnd(true)
      return
    }
    const handleSelectionChange = () => {
      const textarea = textareaRef.current
      if (!textarea || document.activeElement !== textarea) return
      syncCaretAtEnd(textarea)
    }
    document.addEventListener('selectionchange', handleSelectionChange)
    return () => document.removeEventListener('selectionchange', handleSelectionChange)
  }, [hasVisibleText, predictionText, syncCaretAtEnd, textareaRef])

  const acceptPrediction = useCallback(() => {
    if (!predictionText || !predictionSignature) return
    store.setText(predictionText)
    onInput?.(predictionText)
    onAcceptInlinePrediction?.(predictionSignature)
    setCaretAtEnd(true)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.focus()
      const end = el.value.length
      el.setSelectionRange(end, end)
    })
  }, [onAcceptInlinePrediction, onInput, predictionSignature, predictionText, store, textareaRef])

  const canAcceptPredictionOnDoubleTap = useCallback((el: HTMLTextAreaElement) => {
    if (!hasGhostSuffix || readOnly || isComposing || !predictionText || !predictionSignature) return false
    return el.value.length === 0 || (el.selectionStart === el.value.length && el.selectionEnd === el.value.length)
  }, [hasGhostSuffix, isComposing, predictionSignature, predictionText, readOnly])

  const handleTextareaPointerDown = (event: ReactPointerEvent<HTMLTextAreaElement>) => {
    if (!isMobilePrediction || !hasGhostSuffix) {
      pointerDownRef.current = null
      return
    }
    pointerDownRef.current = { x: event.clientX, y: event.clientY }
  }

  const handleTextareaPointerUp = (event: ReactPointerEvent<HTMLTextAreaElement>) => {
    const down = pointerDownRef.current
    pointerDownRef.current = null
    if (!isMobilePrediction || !down) return
    if (event.pointerType === 'mouse') return
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 24) {
      lastTapRef.current = null
      return
    }
    const target = event.currentTarget
    if (!canAcceptPredictionOnDoubleTap(target)) {
      lastTapRef.current = null
      return
    }
    const now = Date.now()
    const prev = lastTapRef.current
    if (prev && now - prev.time <= 320 && Math.hypot(event.clientX - prev.x, event.clientY - prev.y) <= 28) {
      lastTapRef.current = null
      lastDoubleTapAcceptAtRef.current = now
      event.preventDefault()
      acceptPrediction()
      return
    }
    lastTapRef.current = { time: now, x: event.clientX, y: event.clientY }
  }

  const handleTextareaDoubleClick = (event: ReactMouseEvent<HTMLTextAreaElement>) => {
    if (!isMobilePrediction || !canAcceptPredictionOnDoubleTap(event.currentTarget)) return
    const now = Date.now()
    if (now - lastDoubleTapAcceptAtRef.current <= 350) return
    lastTapRef.current = null
    lastDoubleTapAcceptAtRef.current = now
    event.preventDefault()
    acceptPrediction()
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly) {
      if (event.key === 'Enter' && !event.shiftKey) event.preventDefault()
      return
    }
    const target = event.currentTarget
    const liveCaretAtEnd = target.value.length === 0
      || (target.selectionStart === target.value.length && target.selectionEnd === target.value.length)
    const predictionAction = resolveInlinePredictionKeyDown(
      {
        key: event.key,
        shiftKey: event.shiftKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        isComposing: event.nativeEvent.isComposing,
        defaultPrevented: event.defaultPrevented,
      },
      { hasGhostSuffix: hasGhostSuffix && liveCaretAtEnd, isStreaming },
    )
    if (predictionAction === 'accept' && predictionText && predictionSignature) {
      event.preventDefault()
      acceptPrediction()
      return
    }
    if (predictionAction === 'dismiss' && predictionSignature) {
      event.preventDefault()
      onDismissInlinePrediction?.(predictionSignature)
      return
    }
    const decision = resolveEditorKeyDown(
      { key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing },
      { isStreaming, processingFiles, canSend, enterInsertsNewline: isTouchMobile },
    )
    if (decision.preventDefault) event.preventDefault()
    if (decision.action === 'send') onSend?.(store.getText(), store.getAttachments())
    else if (decision.action === 'abort') onAbort?.()
  }

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    lastTapRef.current = null
    const next = event.currentTarget.value
    syncCaretAtEnd(event.currentTarget)
    if (predictionSignature && predictionText && next.length > 0 && !predictionText.startsWith(next)) {
      setSuppressedSignature(predictionSignature)
    }
    if (!current) {
      store.setText(next)
      onInput?.(next)
      return
    }
    const { start, end, insertedLength } = editedRange(visible, next, event.currentTarget.selectionStart)
    commit(next, splicePathBatches(batches, start, end, insertedLength))
  }

  return (<>
    {batches.length > 0 && <div className="quickforge-composer-path-chips flex flex-wrap gap-1 px-4 pt-3">
      {batches.flatMap(batch => batch.paths.map(({ id, path }) => (
        <span key={id} className="quickforge-context-chip" title={path}>
          <span className="quickforge-context-chip-label">{path.split(/[\\/]/).at(-1)}</span>
          <button type="button" className="quickforge-context-chip-remove" disabled={readOnly}
            aria-label={t('removeFileReference', { path })} onClick={() => removePath(batch.id, id)}>×</button>
        </span>
      )))}
    </div>}
    <textarea
      ref={textareaRef}
      className="w-full resize-none overflow-y-auto bg-transparent p-4 text-foreground placeholder-muted-foreground outline-none"
      placeholder={ghostSuffix ? '' : (readOnly ? t(readOnlyPlaceholderKey) : t('composerPlaceholder'))}
      data-inline-prediction-active={ghostSuffix ? 'true' : undefined}
      aria-label={t('composerInputLabel')}
      rows={1}
      style={textareaStyle}
      value={visible}
      readOnly={readOnly}
      aria-readonly={readOnly || undefined}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onKeyUp={event => syncCaretAtEnd(event.currentTarget)}
      onPointerDown={handleTextareaPointerDown}
      onPointerUp={handleTextareaPointerUp}
      onDoubleClick={handleTextareaDoubleClick}
      onMouseUp={event => syncCaretAtEnd(event.currentTarget)}
      onSelect={event => syncCaretAtEnd(event.currentTarget)}
      onFocus={event => syncCaretAtEnd(event.currentTarget)}
      onCompositionStart={() => setIsComposing(true)}
      onCompositionEnd={event => {
        setIsComposing(false)
        syncCaretAtEnd(event.currentTarget)
      }}
      onScroll={hasGhostSuffix ? syncPredictionScroll : undefined}
      onPaste={event => onPaste(event, insertPaths)}
    />
    {ghostSuffix ? (
      <div
        ref={overlayRef}
        className="quickforge-inline-prediction-overlay"
        data-mobile-prediction={isMobilePrediction ? 'true' : undefined}
        data-empty={visible.length === 0 ? 'true' : undefined}
        aria-hidden={isMobilePrediction ? undefined : 'true'}
      >
        <div className="quickforge-inline-prediction-line">
          {visible ? <span className="quickforge-inline-prediction-prefix">{visible}</span> : null}
          <span className="quickforge-inline-prediction-suffix">{ghostSuffix}</span>
          {isMobilePrediction ? (
            <button
              type="button"
              className="quickforge-inline-prediction-kbd quickforge-inline-prediction-kbd--touch"
              aria-label={t('nextIntentsAcceptPrediction')}
              onPointerDown={(event) => event.preventDefault()}
              onMouseDown={(event) => event.preventDefault()}
              onClick={acceptPrediction}
            >{t('nextIntentsMobileDoubleTapHint')}</button>
          ) : (
            <span className="quickforge-inline-prediction-kbd">Tab</span>
          )}
        </div>
      </div>
    ) : null}
  </>)
})
