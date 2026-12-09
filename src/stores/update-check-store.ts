import { create } from 'zustand'
import type { Dispatch, SetStateAction } from 'react'

export type UpdateCheckStatus = 'idle' | 'checking' | 'done' | 'error'

export type UpdateCheckResult = {
  status: UpdateCheckStatus
  currentVersion?: string
  latestVersion?: string
  updateAvailable: boolean
}

export const INITIAL_UPDATE_CHECK_RESULT: UpdateCheckResult = {
  status: 'idle',
  updateAvailable: false,
}

interface UpdateCheckStore {
  result: UpdateCheckResult
  setResult: Dispatch<SetStateAction<UpdateCheckResult>>
}

export const useUpdateCheckStore = create<UpdateCheckStore>((set) => ({
  result: INITIAL_UPDATE_CHECK_RESULT,
  setResult: (value) =>
    set((state) => ({ result: typeof value === 'function' ? value(state.result) : value })),
}))
