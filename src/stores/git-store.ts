import { create } from 'zustand'
import type { Dispatch, SetStateAction } from 'react'
import type { GitStatusResponse } from '@/components/workspace/workspace-types'

interface GitStore {
  titleGitStatus: GitStatusResponse | undefined
  branchMenuOpen: boolean
  gitToolsExpanded: boolean
  gitCommitDialogOpen: boolean
  gitGraphOpen: boolean

  setTitleGitStatus: Dispatch<SetStateAction<GitStatusResponse | undefined>>
  setBranchMenuOpen: Dispatch<SetStateAction<boolean>>
  setGitToolsExpanded: Dispatch<SetStateAction<boolean>>
  setGitCommitDialogOpen: Dispatch<SetStateAction<boolean>>
  setGitGraphOpen: Dispatch<SetStateAction<boolean>>
}

export const useGitStore = create<GitStore>((set) => ({
  titleGitStatus: undefined,
  branchMenuOpen: false,
  gitToolsExpanded: false,
  gitCommitDialogOpen: false,
  gitGraphOpen: false,

  setTitleGitStatus: (value) =>
    set((s) => ({ titleGitStatus: typeof value === 'function' ? value(s.titleGitStatus) : value })),
  setBranchMenuOpen: (value) =>
    set((s) => ({ branchMenuOpen: typeof value === 'function' ? value(s.branchMenuOpen) : value })),
  setGitToolsExpanded: (value) =>
    set((s) => ({ gitToolsExpanded: typeof value === 'function' ? value(s.gitToolsExpanded) : value })),
  setGitCommitDialogOpen: (value) =>
    set((s) => ({ gitCommitDialogOpen: typeof value === 'function' ? value(s.gitCommitDialogOpen) : value })),
  setGitGraphOpen: (value) =>
    set((s) => ({ gitGraphOpen: typeof value === 'function' ? value(s.gitGraphOpen) : value })),
}))
