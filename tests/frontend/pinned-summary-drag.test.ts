import { describe, expect, it } from 'vitest'
import {
  PINNED_SUMMARY_CONTENT_GAP,
  PINNED_SUMMARY_MIN_CONTENT_RESERVE,
  PINNED_SUMMARY_PANEL_MIN_HEIGHT,
  getPinnedSummaryOutsideAction,
  resolvePinnedSummaryContentInset,
  resolvePinnedSummaryInitialPosition,
  resolvePinnedSummaryLayout,
  shouldClosePinnedSummaryBeforeInspectorOpen,
  shouldSuspendPinnedSummary,
} from '../../src/lib/pinned-summary-drag'

describe('pinned summary drag helpers', () => {
  it('resolves the first desktop position below and inset from the conversation header', () => {
    expect(resolvePinnedSummaryInitialPosition({
      anchorRect: { bottom: 88.2, right: 1080 },
      fallbackRect: { x: 940, y: 30, right: 1060 },
      targetSize: { width: 320, height: 240 },
    })).toEqual({ x: 748, y: 99 })
  })

  it('uses the provided fallback rect when the conversation header is unavailable', () => {
    expect(resolvePinnedSummaryInitialPosition({
      fallbackRect: { x: 940, y: 30, right: 1060 },
      targetSize: { width: 320, height: 240 },
    })).toEqual({ x: 740, y: 30 })
  })

  it('keeps panel top when there is enough space below', () => {
    expect(resolvePinnedSummaryLayout(
      { x: 720, y: 96 },
      { width: 320, height: 360 },
      { width: 1200, height: 800 },
      'panel',
    )).toEqual({ position: { x: 720, y: 96 }, panelMaxHeight: 692 })
  })

  it('limits an over-tall panel without moving its top', () => {
    expect(resolvePinnedSummaryLayout(
      { x: 720, y: 96 },
      { width: 320, height: 1400 },
      { width: 1200, height: 800 },
      'panel',
    )).toEqual({ position: { x: 720, y: 96 }, panelMaxHeight: 692 })
  })

  it('moves an extremely low panel up only enough for the named minimum height', () => {
    expect(resolvePinnedSummaryLayout(
      { x: 720, y: 740 },
      { width: 320, height: 420 },
      { width: 1200, height: 800 },
      'panel',
    )).toEqual({
      position: { x: 720, y: 788 - PINNED_SUMMARY_PANEL_MIN_HEIGHT },
      panelMaxHeight: PINNED_SUMMARY_PANEL_MIN_HEIGHT,
    })
  })

  it('uses the whole safe region when the viewport is shorter than the panel minimum', () => {
    expect(resolvePinnedSummaryLayout(
      { x: 40, y: 170 },
      { width: 320, height: 420 },
      { width: 360, height: 160 },
      'panel',
    )).toEqual({ position: { x: 28, y: 12 }, panelMaxHeight: 136 })
  })

  it('suspends only for the real desktop Inspector sidebar layout', () => {
    expect(shouldSuspendPinnedSummary({ inspectorOpen: true, desktopInspectorViewport: true, mobileShell: false })).toBe(true)
    expect(shouldSuspendPinnedSummary({ inspectorOpen: false, desktopInspectorViewport: true, mobileShell: false })).toBe(false)
    expect(shouldSuspendPinnedSummary({ inspectorOpen: true, desktopInspectorViewport: false, mobileShell: false })).toBe(false)
    expect(shouldSuspendPinnedSummary({ inspectorOpen: true, desktopInspectorViewport: true, mobileShell: true })).toBe(false)
  })

  it('keeps summary state only when the upcoming Inspector layout can suspend it', () => {
    expect(shouldClosePinnedSummaryBeforeInspectorOpen(true)).toBe(false)
    expect(shouldClosePinnedSummaryBeforeInspectorOpen(false)).toBe(true)
  })

  it('keeps desktop outside presses and closes mobile outside presses', () => {
    expect(getPinnedSummaryOutsideAction(true)).toBe('stay')
    expect(getPinnedSummaryOutsideAction(false)).toBe('close')
  })
})

describe('pinned summary conversation content inset', () => {
  const COLUMN_MAX = 896

  it('does not reserve anything on a wide panel where the column already clears the widget', () => {
    expect(resolvePinnedSummaryContentInset({
      panelLeft: 260,
      panelWidth: 1660,
      columnMaxWidth: COLUMN_MAX,
      widgetLeft: 1920 - 12 - 328,
    })).toBe(0)
  })

  it('reserves twice the column overlap because the column stays centred', () => {
    const panelWidth = 1280
    const widgetLeft = panelWidth - 12 - 328
    const reserved = resolvePinnedSummaryContentInset({
      panelLeft: 0,
      panelWidth,
      columnMaxWidth: COLUMN_MAX,
      widgetLeft,
    })
    expect(reserved).toBe(320)
    const columnRight = (panelWidth - reserved) / 2 + COLUMN_MAX / 2
    expect(columnRight + PINNED_SUMMARY_CONTENT_GAP).toBe(widgetLeft)
  })

  it('switches to the squeezed-column branch when reserving would push the column under its max width', () => {
    const panelWidth = 1000
    const widgetLeft = panelWidth - 12 - 328
    const reserved = resolvePinnedSummaryContentInset({
      panelLeft: 0,
      panelWidth,
      columnMaxWidth: COLUMN_MAX,
      widgetLeft,
    })
    expect(reserved).toBe(1000 - widgetLeft + PINNED_SUMMARY_CONTENT_GAP - 16)
    const columnWidth = panelWidth - reserved - 32
    expect(columnWidth).toBeLessThan(COLUMN_MAX)
    expect((panelWidth - reserved) / 2 + columnWidth / 2 + PINNED_SUMMARY_CONTENT_GAP).toBe(widgetLeft)
  })

  it('keeps the two branches continuous at the hand-off point', () => {
    const panelWidth = 1400
    const widgetLeft = COLUMN_MAX + PINNED_SUMMARY_CONTENT_GAP + 16
    const base = { panelLeft: 0, panelWidth, columnMaxWidth: COLUMN_MAX, widgetLeft }
    const atHandOff = resolvePinnedSummaryContentInset(base)
    const justBelow = resolvePinnedSummaryContentInset({ ...base, widgetLeft: widgetLeft - 0.01 })
    const justAbove = resolvePinnedSummaryContentInset({ ...base, widgetLeft: widgetLeft + 0.01 })
    expect(Math.abs(atHandOff - justBelow)).toBeLessThan(0.1)
    expect(Math.abs(atHandOff - justAbove)).toBeLessThan(0.1)
  })

  it('never squeezes the panel below the named minimum reserve', () => {
    const panelWidth = 400
    const reserved = resolvePinnedSummaryContentInset({
      panelLeft: 0,
      panelWidth,
      columnMaxWidth: COLUMN_MAX,
      widgetLeft: 100,
    })
    expect(reserved).toBe(panelWidth - PINNED_SUMMARY_MIN_CONTENT_RESERVE)
  })

  it('ignores non-finite input and a widget that is outside the panel', () => {
    expect(resolvePinnedSummaryContentInset({
      panelLeft: Number.NaN,
      panelWidth: Number.POSITIVE_INFINITY,
      columnMaxWidth: COLUMN_MAX,
      widgetLeft: Number.NaN,
    })).toBe(0)
    expect(resolvePinnedSummaryContentInset({
      panelLeft: 300,
      panelWidth: 900,
      columnMaxWidth: COLUMN_MAX,
      widgetLeft: 100,
    })).toBe(0)
  })
})
