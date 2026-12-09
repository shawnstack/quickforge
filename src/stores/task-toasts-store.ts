import { create } from 'zustand'
import type { ToastItem } from '@/components/ui/toast'
import type { BackgroundTaskStatus } from '@/lib/types'
import { randomId } from '@/lib/random-id'

interface TaskToastsStore {
  toasts: ToastItem[]
  addToast: (toast: Omit<ToastItem, 'id' | 'createdAt'>) => void
  handleTaskComplete: (sessionId: string, title: string, status: BackgroundTaskStatus) => void
  dismissToast: (id: string) => void
}

export const useTaskToastsStore = create<TaskToastsStore>((set) => {
  const addToast = (toast: Omit<ToastItem, 'id' | 'createdAt'>) => {
    set((state) => ({
      toasts: [
        ...state.toasts,
        {
          ...toast,
          id: randomId(),
          createdAt: Date.now(),
        },
      ],
    }))
  }

  return {
    toasts: [],
    addToast,
    handleTaskComplete: (sessionId: string, title: string, status: BackgroundTaskStatus) => {
      addToast({ sessionId, title, status })
    },
    dismissToast: (id: string) => {
      set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }))
    },
  }
})
