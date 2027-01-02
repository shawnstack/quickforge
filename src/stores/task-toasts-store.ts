import { create } from 'zustand'
import type { ToastItem } from '@/components/ui/toast'
import type { BackgroundTaskStatus } from '@/lib/types'
import { t } from '@/lib/i18n'
import { randomId } from '@/lib/random-id'

export const MAX_STORED_TOASTS = 20

export type AddToastInput = Omit<ToastItem, 'id' | 'createdAt'>

interface TaskToastsStore {
  toasts: ToastItem[]
  addToast: (toast: AddToastInput) => string
  handleTaskComplete: (sessionId: string, title: string, status: BackgroundTaskStatus) => string
  dismissToast: (id: string) => void
  clearToasts: () => void
}

function evictOverflow(list: ToastItem[]): ToastItem[] {
  if (list.length <= MAX_STORED_TOASTS) return list
  // 优先保留错误与正在运行的通知，从最旧的普通通知开始淘汰。
  const next = [...list]
  while (next.length > MAX_STORED_TOASTS) {
    const idx = next.findIndex((item) => item.tone !== 'error' && item.status !== 'error' && item.tone !== 'running' && item.status !== 'running')
    next.splice(idx >= 0 ? idx : 0, 1)
  }
  return next
}

export const useTaskToastsStore = create<TaskToastsStore>((set) => {
  const addToast = (toast: AddToastInput): string => {
    let resolvedId = ''
    set((state) => {
      const now = Date.now()
      if (toast.dedupeKey) {
        const existingIndex = state.toasts.findIndex((item) => item.dedupeKey === toast.dedupeKey)
        if (existingIndex >= 0) {
          const existing = state.toasts[existingIndex]
          resolvedId = existing.id
          const updated: ToastItem = {
            ...existing,
            ...toast,
            id: existing.id,
            createdAt: now,
          }
          const rest = state.toasts.filter((_, index) => index !== existingIndex)
          return { toasts: [...rest, updated] }
        }
      }

      resolvedId = randomId()
      const created: ToastItem = {
        ...toast,
        id: resolvedId,
        createdAt: now,
      }
      return { toasts: evictOverflow([...state.toasts, created]) }
    })
    return resolvedId
  }

  return {
    toasts: [],
    addToast,
    handleTaskComplete: (sessionId: string, title: string, status: BackgroundTaskStatus) => addToast({
      sessionId,
      title,
      status,
      source: t('backgroundTaskPanelTitle'),
      fallbackStatusMessage: true,
      dedupeKey: sessionId ? `task:${sessionId}` : undefined,
    }),
    dismissToast: (id: string) => {
      set((state) => ({ toasts: state.toasts.filter((item) => item.id !== id) }))
    },
    clearToasts: () => {
      set({ toasts: [] })
    },
  }
})
