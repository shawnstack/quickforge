/**
 * Zero-dependency Git worktree types shared across `types.ts`, `server-agent-types.ts`,
 * `server-agent/*`, and UI components without introducing module cycles.
 */
export type SessionWorktree = {
  path: string
  branch?: string
  baseBranch?: string
  managed?: boolean
  createdAt?: string
  status?: 'active' | 'missing'
}

export type SessionWorktreeRequest =
  | {
      mode: 'new'
      branch?: string
      baseBranch?: string
      copyIgnoredFiles?: string[]
      setupCommand?: string
    }
  | {
      mode: 'attach'
      path: string
      branch?: string
      baseBranch?: string
    }
