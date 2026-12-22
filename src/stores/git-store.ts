import { create } from 'zustand'
import type { Dispatch, SetStateAction } from 'react'
import type { GitStatusResponse } from '@/components/workspace/workspace-types'

export type GitWorkbenchTab = 'local' | 'log'

interface GitStore {
  titleGitStatus: GitStatusResponse | undefined
  branchMenuOpen: boolean
  gitToolsExpanded: boolean
  gitCommitDialogOpen: boolean
  gitGraphOpen: boolean
  gitWorkbenchTab: GitWorkbenchTab

  setTitleGitStatus: Dispatch<SetStateAction<GitStatusResponse | undefined>>
  setBranchMenuOpen: Dispatch<SetStateAction<boolean>>
  setGitToolsExpanded: Dispatch<SetStateAction<boolean>>
  setGitCommitDialogOpen: Dispatch<SetStateAction<boolean>>
  setGitGraphOpen: Dispatch<SetStateAction<boolean>>
  setGitWorkbenchTab: Dispatch<SetStateAction<GitWorkbenchTab>>
}

export const useGitStore = create<GitStore>((set) => ({
  titleGitStatus: undefined,
  branchMenuOpen: false,
  gitToolsExpanded: false,
  gitCommitDialogOpen: false,
  gitGraphOpen: false,
  gitWorkbenchTab: 'log',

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
  setGitWorkbenchTab: (value) =>
    set((s) => ({ gitWorkbenchTab: typeof value === 'function' ? value(s.gitWorkbenchTab) : value })),
}))
