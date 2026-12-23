import { create } from 'zustand'
import type { Dispatch, SetStateAction } from 'react'

export type UpdateCheckStatus = 'idle' | 'checking' | 'done' | 'error'

export type UpdateCheckResult = {
  status: UpdateCheckStatus
  checkedAt?: string
  checkError?: string
  currentVersion?: string
  latestVersion?: string
  updateAvailable: boolean
  hasNewerVersion?: boolean
  localVersionIsNewer?: boolean
  installCommand?: string
  releaseUrl?: string
}

export type UpdateActionPhase = 'idle' | 'updating' | 'restarting' | 'completed' | 'error'

export type UpdateActionState = {
  phase: UpdateActionPhase
  message?: string
  error?: string
  logFile?: string
}

export const INITIAL_UPDATE_CHECK_RESULT: UpdateCheckResult = {
  status: 'idle',
  updateAvailable: false,
}

export const INITIAL_UPDATE_ACTION_STATE: UpdateActionState = {
  phase: 'idle',
}

interface UpdateCheckStore {
  result: UpdateCheckResult
  action: UpdateActionState
  checkSeq: number
  setResult: Dispatch<SetStateAction<UpdateCheckResult>>
  setAction: Dispatch<SetStateAction<UpdateActionState>>
  resetAction: () => void
  nextCheckSeq: () => number
  commitCheckResult: (seq: number, value: SetStateAction<UpdateCheckResult>) => boolean
}

/** 更新检查结果与执行状态共享 store，供侧栏底部外层入口与关于页同步消费。 */
export const useUpdateCheckStore = create<UpdateCheckStore>((set, get) => ({
  result: INITIAL_UPDATE_CHECK_RESULT,
  action: INITIAL_UPDATE_ACTION_STATE,
  checkSeq: 0,
  setResult: (value) =>
    set((state) => ({ result: typeof value === 'function' ? value(state.result) : value })),
  setAction: (value) =>
    set((state) => ({ action: typeof value === 'function' ? value(state.action) : value })),
  resetAction: () => set({ action: INITIAL_UPDATE_ACTION_STATE }),
  nextCheckSeq: () => {
    const next = get().checkSeq + 1
    set({ checkSeq: next })
    return next
  },
  commitCheckResult: (seq, value) => {
    if (seq !== get().checkSeq) return false
    set((state) => ({ result: typeof value === 'function' ? value(state.result) : value }))
    return true
  },
}))
