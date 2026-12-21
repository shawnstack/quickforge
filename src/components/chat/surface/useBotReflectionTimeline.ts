import { useCallback, useSyncExternalStore } from 'react'
import { subscribeSseConnectionState, subscribeToAgentEvents } from '@/lib/global-agent-sse-client'
import type { ReflectionEvent } from './bot-reflection-events'

const empty: ReflectionEvent[] = []
type Page = { events: ReflectionEvent[]; nextCursor: string | null }
type Timeline = { events: ReflectionEvent[]; listeners: Set<() => void>; stop: () => void }
const timelines = new Map<string, Timeline>()

export function useBotReflectionTimeline(botId?: string, sessionId?: string) {
  const key = botId && sessionId?.startsWith(`bot-${botId}-`) ? JSON.stringify([botId, sessionId]) : ''
  const subscribe = useCallback((notify: () => void) => {
    if (!key || !botId || !sessionId) return () => {}
    let timeline = timelines.get(key)
    if (!timeline) {
      timeline = { events: empty, listeners: new Set(), stop: () => {} }
      timelines.set(key, timeline)
      timeline.stop = connect(botId, sessionId, timeline)
    }
    timeline.listeners.add(notify)
    return () => {
      timeline.listeners.delete(notify)
      if (!timeline.listeners.size) {
        timelines.delete(key)
        timeline.stop()
      }
    }
  }, [key, botId, sessionId])
  return useSyncExternalStore(subscribe, () => timelines.get(key)?.events ?? empty, () => empty)
}

function connect(botId: string, sessionId: string, timeline: Timeline) {
  const records = new Map<string, ReflectionEvent>()
  const controller = new AbortController()
  const { signal } = controller
  const url = `/api/bots/${encodeURIComponent(botId)}/reflection-timeline?sessionId=${encodeURIComponent(sessionId)}`
  let loading = false
  let refreshAgain = false
  let retry: number | undefined

  function merge(events: ReflectionEvent[]) {
    let changed = false
    for (const item of events) {
      if (!item || item.botId !== botId || item.sessionId !== sessionId || !item.id || !Number.isInteger(item.revision)) continue
      const old = records.get(item.id)
      if (old && (old.revision >= item.revision || (old.status !== 'running' && item.status === 'running'))) continue
      records.set(item.id, item)
      changed = true
    }
    if (changed && !signal.aborted) {
      const ordered = [...records.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id))
      timeline.events = ordered
      for (const notify of timeline.listeners) notify()
    }
  }

  async function refresh() {
    if (signal.aborted) return
    if (loading) {
      refreshAgain = true
      return
    }
    loading = true
    window.clearTimeout(retry)
    try {
      let cursor: string | null = null
      do {
        const res = await fetch(cursor ? `${url}&cursor=${encodeURIComponent(cursor)}` : url, { signal })
        if (!res.ok) return
        const page: Page = await res.json()
        if (signal.aborted || !Array.isArray(page.events)) return
        merge(page.events)
        if (page.nextCursor === cursor || (cursor && page.nextCursor && page.nextCursor >= cursor)) break
        cursor = page.nextCursor
      } while (cursor)
    } catch {
      if (!signal.aborted) retry = window.setTimeout(refresh, 15000)
    } finally {
      loading = false
      if (refreshAgain && !signal.aborted) {
        refreshAgain = false
        void refresh()
      }
    }
  }

  const unsubscribe = subscribeToAgentEvents(frame => {
    if (frame.type !== 'bot_reflection_progress' || frame.botId !== botId || frame.sessionId !== sessionId) return
    merge([frame.reflection as ReflectionEvent])
  })
  const disconnect = subscribeSseConnectionState(state => {
    if (state.status === 'connected') void refresh()
  })
  const visible = () => { if (!document.hidden) void refresh() }
  document.addEventListener('visibilitychange', visible)
  if (!loading) void refresh()
  return () => {
    controller.abort()
    window.clearTimeout(retry)
    unsubscribe()
    disconnect()
    document.removeEventListener('visibilitychange', visible)
  }
}
