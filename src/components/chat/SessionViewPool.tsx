import { Component, type ReactElement, type ReactNode } from 'react'
import { resolvePoolOptions } from '@/lib/session-view-pool'
import { setActiveSessionView } from '@/lib/session-view-activity'

export type SessionViewPoolProps = {
  activeKey: string
  activeView: ReactNode
  activeWeight?: number
  maxInactive?: number
  weightBudget?: number
}

type CapturedView = { key: string; node: ReactNode; weight: number }

export class SessionViewPool extends Component<SessionViewPoolProps> {
  private order: string[] = [this.props.activeKey]
  private kept = new Map<string, CapturedView>()
  private committed: CapturedView = {
    key: this.props.activeKey,
    node: this.props.activeView,
    weight: this.props.activeWeight ?? 0,
  }

  override componentDidMount(): void {
    setActiveSessionView(this.props.activeKey)
  }

  override componentDidUpdate(previous: SessionViewPoolProps): void {
    if (previous.activeKey !== this.props.activeKey) {
      setActiveSessionView(this.props.activeKey)
    }
  }

  override render(): ReactElement {
    const { activeKey, activeView, activeWeight = 0, maxInactive, weightBudget } = this.props
    this.reconcile(activeKey, activeView, activeWeight, { maxInactive, weightBudget })
    return (
      <>
        {this.order.map((key) => {
          const active = key === activeKey
          return (
            <div
              key={key}
              style={active ? { display: 'contents' } : { display: 'none' }}
              data-quickforge-view={key}
              data-quickforge-view-active={active ? 'true' : 'false'}
            >
              {active ? activeView : this.kept.get(key)?.node}
            </div>
          )
        })}
      </>
    )
  }

  /**
   * Freeze the outgoing view, admit the incoming one, then evict down to policy.
   *
   * Runs during `render` (see the class note above) and is idempotent: calling it
   * twice for the same props leaves the same slot set, so React re-rendering the
   * same props cannot grow the pool.
   */
  private reconcile(
    activeKey: string,
    activeView: ReactNode,
    activeWeight: number,
    options: { maxInactive?: number; weightBudget?: number },
  ): void {
    if (this.committed.key !== activeKey) {
      this.kept.set(this.committed.key, this.committed)
      this.committed = { key: activeKey, node: activeView, weight: activeWeight }
    } else {
      this.committed = { key: activeKey, node: activeView, weight: activeWeight }
    }

    if (!this.order.includes(activeKey)) {
      this.order = [...this.order, activeKey]
    }

    const { maxInactive: slots, weightBudget: budget } = resolvePoolOptions(options)
    const keep = new Set<string>([activeKey])
    let used = Math.max(0, activeWeight)
    for (let index = this.order.length - 1; index >= 0; index -= 1) {
      if (keep.size - 1 >= slots) break
      const key = this.order[index]
      if (key === activeKey) continue
      const weight = this.kept.get(key)?.weight ?? 0
      if (used + weight > budget) continue
      keep.add(key)
      used += weight
    }

    if (keep.size !== this.order.length) {
      this.order = this.order.filter((key) => keep.has(key))
      for (const key of [...this.kept.keys()]) {
        if (!keep.has(key)) this.kept.delete(key)
      }
    }
  }
}
