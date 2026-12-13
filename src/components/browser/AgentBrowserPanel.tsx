import { useEffect, useMemo, useRef, useState } from 'react'
import { Globe } from 'lucide-react'
import { t } from '@/lib/i18n'
import { useUIStore } from '@/stores/ui-store'
import { getDesktopBrowserBridge, type DesktopBrowserState } from '@/lib/desktop-browser-bridge'

const DOM_OVERLAY_SELECTOR = '[role="dialog"][aria-modal="true"], .quickforge-desktop-titlebar-menu'

function hasBlockingDomOverlay(): boolean {
  if (typeof document === 'undefined') return false
  return document.querySelector(DOM_OVERLAY_SELECTOR) !== null
}

/**
 * 内嵌 AI 浏览器面板。
 *
 * DOM 里只放一块占位区域：真正的网页是主进程的原生 WebContentsView，永远盖在
 * DOM 之上。因此这个组件唯一的职责是「把占位区域的矩形和显隐意图同步给主进程」，
 * 外加一行只读状态（当前地址 / 标题 / 错误）。
 *
 * 两个必须显式处理的坑：
 * 1. 面板宽度有 CSS 过渡、侧边栏伸缩、窗口可缩放、标签可全屏 —— 矩形的位置与尺寸都会连续变化，
 *    用 ResizeObserver + transitionend + rAF 合帧上报，避免每次原生 setBounds 都触发一次重排。
 * 2. 原生视图会盖住 DOM 浮层，所以设置弹窗、工作台、模态对话框或标题栏菜单打开时必须把它藏起来。
 */
export function AgentBrowserPanel() {
  const bridge = useMemo(() => getDesktopBrowserBridge(), [])
  const settingsDialogOpen = useUIStore((state) => state.settingsDialogOpen)
  const skillsDialogOpen = useUIStore((state) => Boolean(state.skillsDialog))
  const shareDialogOpen = useUIStore((state) => state.shareDialogOpen)
  const workbenchOpen = useUIStore((state) => state.workbenchOpen)
  const screensaverActive = useUIStore((state) => state.workbenchScreensaverMode !== 'off')
  const artifactPreviewOpen = useUIStore((state) => state.artifactPreviewOpen)
  const sidebarOpen = useUIStore((state) => state.sidebarOpen)
  const sidebarWidth = useUIStore((state) => state.sidebarWidth)
  const containerRef = useRef<HTMLDivElement>(null)
  const lastRectRef = useRef('')
  const [state, setState] = useState<DesktopBrowserState | null>(null)
  const [domOverlayOpen, setDomOverlayOpen] = useState(() => hasBlockingDomOverlay())
  const [collapsed, setCollapsed] = useState(false)

  useEffect(() => {
    if (!bridge) return undefined
    let alive = true
    void bridge.getState().then((next) => {
      if (alive && next) setState(next)
    })
    const unsubscribe = bridge.onStateChange((next) => setState(next))
    return () => {
      alive = false
      unsubscribe()
    }
  }, [bridge])

  useEffect(() => {
    if (!bridge || typeof MutationObserver === 'undefined' || !document.body) return undefined
    const check = () => {
      setDomOverlayOpen(hasBlockingDomOverlay())
    }
    check()
    const observer = new MutationObserver(check)
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['role', 'aria-modal', 'class'],
    })
    return () => observer.disconnect()
  }, [bridge])

  useEffect(() => {
    if (!bridge) return undefined
    const element = containerRef.current
    if (!element) return undefined
    let frame = 0
    const report = () => {
      frame = 0
      const rect = element.getBoundingClientRect()
      const next = {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      }
      if (next.width < 1 || next.height < 1) {
        setCollapsed(true)
        return
      }
      setCollapsed(false)
      const key = `${next.x}:${next.y}:${next.width}:${next.height}`
      if (key === lastRectRef.current) return
      lastRectRef.current = key
      void bridge.setBounds(next)
    }
    const schedule = () => {
      if (frame) return
      frame = window.requestAnimationFrame(report)
    }
    report()
    const observer = new ResizeObserver(schedule)
    observer.observe(element)
    if (document.body) observer.observe(document.body)
    window.addEventListener('resize', schedule)
    window.addEventListener('transitionend', schedule)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('transitionend', schedule)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [bridge, sidebarOpen, sidebarWidth])

  const occluded = settingsDialogOpen
    || skillsDialogOpen
    || shareDialogOpen
    || workbenchOpen
    || screensaverActive
    || artifactPreviewOpen
    || domOverlayOpen
    || collapsed

  useEffect(() => {
    if (!bridge) return undefined
    const sync = () => {
      const hidden = occluded || document.visibilityState === 'hidden'
      void bridge.setVisible(!hidden)
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => {
      document.removeEventListener('visibilitychange', sync)
      void bridge.setVisible(false)
    }
  }, [bridge, occluded])

  if (!bridge) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
        {t('agentBrowserUnavailable')}
      </div>
    )
  }

  const status = state?.error || state?.url || t('agentBrowserEmpty')

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2 text-xs text-muted-foreground">
        <Globe className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate" title={state?.url || undefined}>{status}</span>
        {state?.title ? <span className="truncate text-muted-foreground/50">· {state.title}</span> : null}
      </div>
      <div ref={containerRef} className="relative min-h-0 flex-1 bg-background" />
    </div>
  )
}
