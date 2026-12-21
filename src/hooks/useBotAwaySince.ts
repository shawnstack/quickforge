import { useLayoutEffect, useRef, useState } from 'react'

const keyFor = (id: string) => `quickforge:bot-away-since:${id}`

function readDeparture(id: string, fallback: Map<string, string>) {
  try {
    const raw = fallback.get(id) ?? window.sessionStorage.getItem(keyFor(id))
    if (!raw || !/^[1-9]\d*$/.test(raw)) return undefined
    const since = Number(raw)
    return since <= Date.now() ? since : undefined
  } catch {
    return undefined
  }
}

function recordDeparture(id: string, fallback: Map<string, string>) {
  const now = String(Date.now())
  try {
    window.sessionStorage.setItem(keyFor(id), now)
    fallback.delete(id)
  } catch {
    fallback.set(id, now)
  }
}

/** 只在主视图真正离开时记录；StrictMode 重放的 cleanup 仅解绑监听。 */
export function useBotVisit(sessionId?: string) {
  const watching = useRef<string | undefined>(undefined)
  const pageHidden = useRef(false)
  const fallback = useRef(new Map<string, string>())
  const [snapshot, setSnapshot] = useState<{ id: string; since: number; returnedAt: number }>()

  useLayoutEffect(() => {
    function sync() {
      const next = !pageHidden.current && document.visibilityState === 'visible' ? sessionId : undefined
      if (watching.current === next) return
      if (watching.current) recordDeparture(watching.current, fallback.current)
      watching.current = next
      if (next) {
        const since = readDeparture(next, fallback.current)
        setSnapshot(since === undefined ? undefined : { id: next, since, returnedAt: Date.now() })
      }
    }

    function hide() {
      pageHidden.current = true
      sync()
    }

    function resume() {
      pageHidden.current = false
      sync()
    }

    sync()
    if (!sessionId) return
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', resume)
    return () => {
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', resume)
    }
  }, [sessionId])

  return snapshot && snapshot.id === sessionId ? snapshot : undefined
}
