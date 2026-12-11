/* eslint-disable react-refresh/only-export-components -- exports shared open-state memory helpers alongside tool details components. */
import { createContext, useContext, useEffect, useRef, useState, type ComponentProps, type ReactNode, type SyntheticEvent } from 'react'

export const toolDetailsOpenMemory = new Map<string, boolean>()
const MAX_TOOL_DETAILS_OPEN_MEMORY_ENTRIES = 100

type ToolDetailsHostElement = HTMLElement & { toolCall?: { id?: string } }

function toolDetailsStateKey(element: HTMLDetailsElement | null, explicitStateKey?: string): string {
  if (explicitStateKey !== undefined) return explicitStateKey
  const host = element?.closest('.qf-tool-message') as ToolDetailsHostElement | null
  return host?.toolCall?.id || ''
}

/** 记录一次手动开合；重复 touch 刷新 LRU 位置，超限时淘汰最旧条目。 */
export function rememberToolDetailsOpen(key: string, open: boolean) {
  if (!key) return
  if (!toolDetailsOpenMemory.has(key) && toolDetailsOpenMemory.size >= MAX_TOOL_DETAILS_OPEN_MEMORY_ENTRIES) {
    const oldestKey = toolDetailsOpenMemory.keys().next().value
    if (oldestKey) toolDetailsOpenMemory.delete(oldestKey)
  }
  toolDetailsOpenMemory.delete(key)
  toolDetailsOpenMemory.set(key, open)
}

type LazyToolChildren = ReactNode | (() => ReactNode)

function resolveLazyChildren(children: LazyToolChildren | undefined): ReactNode {
  return typeof children === 'function' ? children() : children
}

type ToolDetailsProps = Omit<ComponentProps<'details'>, 'open' | 'onToggle' | 'children'> & {
  initiallyOpen: boolean
  stateKey?: string
  summary: ReactNode
  children?: LazyToolChildren
}

const ToolOpenContext = createContext<ReturnType<typeof useToolOpenState> | null>(null)

/** 开合状态的唯一实现：同步查记忆避免首帧闪烁，DOM 读 key 场景由 effect 兜底恢复。 */
function useToolOpenState(initiallyOpen: boolean, stateKey: string | undefined, enabled = true) {
  const detailsRef = useRef<HTMLDetailsElement | null>(null)
  const memoryAppliedRef = useRef(false)

  const syncMemoryHit = enabled && stateKey !== undefined && toolDetailsOpenMemory.has(stateKey)
  const [open, setOpen] = useState(() => {
    if (!enabled) return initiallyOpen
    const remembered = stateKey === undefined ? undefined : toolDetailsOpenMemory.get(stateKey)
    return remembered === undefined ? initiallyOpen : remembered
  })

  // eslint-disable-next-line react-hooks/exhaustive-deps -- memoryAppliedRef guards the retry loop; setOpen fires at most once.
  useEffect(() => {
    if (!enabled || memoryAppliedRef.current || syncMemoryHit) return
    const remembered = toolDetailsOpenMemory.get(toolDetailsStateKey(detailsRef.current, stateKey))
    if (remembered === undefined) return
    memoryAppliedRef.current = true
    setOpen(remembered)
  })

  return { detailsRef, memoryAppliedRef, open, setOpen }
}

/** 本地工具卡的外壳：持有开合状态，供 `<details>` 与兄弟面板共用。 */
export function ToolDetailsProvider({ initiallyOpen, stateKey, children }: {
  initiallyOpen: boolean
  stateKey?: string
  children: ReactNode
}) {
  const state = useToolOpenState(initiallyOpen, stateKey)
  return <ToolOpenContext.Provider value={state}>{children}</ToolOpenContext.Provider>
}

/** 兄弟面板：收起时不生成，必须渲染在 ToolDetailsProvider 内。 */
export function ToolPanel({ children }: { children?: LazyToolChildren }) {
  const state = useContext(ToolOpenContext)
  if (!state) throw new Error('ToolPanel must be rendered inside a ToolDetailsProvider')
  return state.open ? <>{resolveLazyChildren(children)}</> : null
}

/** 组合开合记忆与切换回调；传入外壳 state 时复用 Provider 状态，否则本地持有。 */
function useToolDetailsState(initiallyOpen: boolean, stateKey: string | undefined, state?: ReturnType<typeof useToolOpenState>) {
  const local = useToolOpenState(initiallyOpen, stateKey, state === undefined)
  const { detailsRef, memoryAppliedRef, open, setOpen } = state ?? local
  const onToggle = (event: SyntheticEvent<HTMLDetailsElement>) => {
    rememberToolDetailsOpen(toolDetailsStateKey(event.currentTarget, stateKey), event.currentTarget.open)
    memoryAppliedRef.current = true
    setOpen(event.currentTarget.open)
  }
  return { detailsRef, onToggle, open }
}

/** 独立使用的折叠卡：自己持有开合状态，不读取 ToolOpenContext。 */
export function ToolDetails({ initiallyOpen, stateKey, summary, children, ...props }: ToolDetailsProps) {
  const { detailsRef, onToggle, open } = useToolDetailsState(initiallyOpen, stateKey)
  return (
    <details {...props} ref={detailsRef} open={open} onToggle={onToggle}>
      {summary}
      {open ? resolveLazyChildren(children) : null}
    </details>
  )
}

/** 渲染在 ToolDetailsProvider 内的折叠头：与兄弟面板 ToolPanel 共享开合状态。 */
export function ToolDetailsBound({ initiallyOpen, stateKey, summary, children, ...props }: ToolDetailsProps) {
  const state = useContext(ToolOpenContext)
  if (!state) throw new Error('ToolDetailsBound must be rendered inside a ToolDetailsProvider')
  const { detailsRef, onToggle, open } = useToolDetailsState(initiallyOpen, stateKey, state)
  return (
    <details {...props} ref={detailsRef} open={open} onToggle={onToggle}>
      {summary}
      {open ? resolveLazyChildren(children) : null}
    </details>
  )
}
