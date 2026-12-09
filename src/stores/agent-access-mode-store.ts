import { create } from 'zustand'
import type { Dispatch, SetStateAction } from 'react'
import type { AgentAccessMode } from '@/lib/types'

interface AgentAccessModeStore {
  agentAccessMode: AgentAccessMode
  setAgentAccessMode: Dispatch<SetStateAction<AgentAccessMode>>
}

export const useAgentAccessModeStore = create<AgentAccessModeStore>((set) => ({
  agentAccessMode: 'default',

  setAgentAccessMode: (value) =>
    set((state) => ({ agentAccessMode: typeof value === 'function' ? value(state.agentAccessMode) : value })),
}))
