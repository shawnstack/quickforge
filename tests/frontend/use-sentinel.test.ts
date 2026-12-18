// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useSentinel } from '@/hooks/useSentinel'

/**
 * jsdom 没有 IntersectionObserver：用一个记账用的替身记下 observe / unobserve / disconnect，
 * 好断言「当前到底盯着哪个节点」。targets 在 disconnect 时清空，与浏览器语义一致。
 */
class FakeIntersectionObserver implements IntersectionObserver {
  static instances: FakeIntersectionObserver[] = []
  readonly root: Element | Document | null
  readonly rootMargin: string
  readonly thresholds: ReadonlyArray<number>
  readonly targets = new Set<Element>()
  disconnected = false
  private readonly handler: IntersectionObserverCallback

  constructor(handler: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.handler = handler
    this.root = (options?.root ?? null) as Element | Document | null
    this.rootMargin = options?.rootMargin ?? '0px'
    this.thresholds = [options?.threshold ?? 0]
    FakeIntersectionObserver.instances.push(this)
  }

  observe(target: Element) {
    this.targets.add(target)
  }

  unobserve(target: Element) {
    this.targets.delete(target)
  }

  disconnect() {
    this.disconnected = true
    this.targets.clear()
  }

  takeRecords(): IntersectionObserverEntry[] {
    return []
  }

  emit(isIntersecting: boolean) {
    this.handler([{ isIntersecting } as IntersectionObserverEntry], this)
  }
}

function liveObservers() {
  return FakeIntersectionObserver.instances.filter((observer) => !observer.disconnected)
}

function observedBy(target: Element | null) {
  if (!target) return []
  return liveObservers().filter((observer) => observer.targets.has(target))
}

function SentinelHarness({
  onIntersect,
  enabled,
  nodeKey,
}: {
  onIntersect: () => void
  enabled: boolean
  nodeKey: string
}) {
  const ref = useSentinel(onIntersect, enabled)
  return createElement('div', { key: nodeKey, ref, 'data-sentinel': nodeKey })
}

function DeferredHarness({
  onIntersect,
  enabled,
  show,
}: {
  onIntersect: () => void
  enabled: boolean
  show: boolean
}) {
  const ref = useSentinel(onIntersect, enabled)
  return createElement('div', null, show ? createElement('div', { ref, 'data-sentinel': 'late' }) : null)
}

describe('useSentinel', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    FakeIntersectionObserver.instances = []
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('哨兵节点被替换后重新观察新节点，旧节点不再被观察', () => {
    const onIntersect = vi.fn()
    const render = (nodeKey: string) => {
      act(() => {
        root.render(createElement(SentinelHarness, { onIntersect, enabled: true, nodeKey }))
      })
    }

    render('first')
    const firstNode = container.firstElementChild
    expect(firstNode).not.toBeNull()
    expect(observedBy(firstNode)).toHaveLength(1)

    render('second')
    const secondNode = container.firstElementChild
    expect(secondNode).not.toBeNull()
    expect(secondNode).not.toBe(firstNode)
    expect(observedBy(secondNode)).toHaveLength(1)
    expect(observedBy(firstNode)).toHaveLength(0)

    observedBy(secondNode)[0]?.emit(true)
    expect(onIntersect).toHaveBeenCalledTimes(1)
  })

  it('首次渲染时哨兵还没挂上，之后才出现也会被观察', () => {
    const onIntersect = vi.fn()
    const render = (show: boolean) => {
      act(() => {
        root.render(createElement(DeferredHarness, { onIntersect, enabled: true, show }))
      })
    }

    render(false)
    expect(FakeIntersectionObserver.instances).toHaveLength(0)

    render(true)
    const node = container.querySelector('[data-sentinel="late"]')
    expect(node).not.toBeNull()
    expect(observedBy(node)).toHaveLength(1)
  })

  it('交叉时用最新的 onIntersect 回调', () => {
    const first = vi.fn()
    const second = vi.fn()
    act(() => {
      root.render(createElement(SentinelHarness, { onIntersect: first, enabled: true, nodeKey: 'same' }))
    })
    const node = container.firstElementChild
    act(() => {
      root.render(createElement(SentinelHarness, { onIntersect: second, enabled: true, nodeKey: 'same' }))
    })

    const observer = observedBy(node)[0]
    expect(observer).toBeDefined()
    observer?.emit(true)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)

    observer?.emit(false)
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('enabled 为 false 时不观察，翻转 true / false 与卸载都会正确断开', () => {
    const onIntersect = vi.fn()
    const render = (enabled: boolean) => {
      act(() => {
        root.render(createElement(SentinelHarness, { onIntersect, enabled, nodeKey: 'node' }))
      })
    }

    render(false)
    expect(FakeIntersectionObserver.instances).toHaveLength(0)

    render(true)
    const node = container.firstElementChild
    expect(observedBy(node)).toHaveLength(1)

    render(false)
    expect(observedBy(node)).toHaveLength(0)

    render(true)
    expect(observedBy(node)).toHaveLength(1)

    act(() => root.unmount())
    expect(liveObservers()).toHaveLength(0)
    root = createRoot(container)
  })

  it('以最近的可滚动祖先作为 root', () => {
    const scroller = document.createElement('div')
    scroller.style.overflowY = 'auto'
    const host = document.createElement('div')
    scroller.appendChild(host)
    container.appendChild(scroller)

    act(() => {
      root.render(createElement(SentinelHarness, { onIntersect: vi.fn(), enabled: true, nodeKey: 'nested' }))
    })
    const hostRoot = createRoot(host)
    act(() => {
      hostRoot.render(createElement(SentinelHarness, { onIntersect: vi.fn(), enabled: true, nodeKey: 'inner' }))
    })

    const node = host.firstElementChild
    const observer = observedBy(node)[0]
    expect(observer).toBeDefined()
    expect(observer?.root).toBe(scroller)

    act(() => hostRoot.unmount())
  })
})
