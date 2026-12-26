import type { SubagentRunPayload } from '@/lib/subagent-run-detail'
import type { WorkflowRunPayload } from '@/lib/workflow-run-payload'
import type { BotProcessTabPayload } from '@/lib/bot-process-turn'
import type { DocumentFormat } from './artifact-preview-utils'

export type WorkspacePanelView = 'review' | 'files' | 'browser' | 'changes' | 'terminal' | 'document' | 'background-tasks'

export type WorkspaceInspectorRuntimeScope = Readonly<{
  projectId: string
  runtimeScopeId: string
}>

type WorkspaceInspectorRequestScope = {
  scope: WorkspaceInspectorRuntimeScope
}

export type WorkspaceInspectorOpenRequest =
  | ({ id: number; projectId: string; kind: 'goal'; sessionId: string; goalId: string; view: 'progress' | 'edit' } & WorkspaceInspectorRequestScope)
  | ({ id: number; projectId: string; kind: 'review'; view: 'review' | 'changes'; /** 指定文件时在 Review 面板内直达该文件的 diff tab */ path?: string } & WorkspaceInspectorRequestScope)
  | ({ id: number; projectId: string; kind: 'files' | 'terminal' | 'side-chat' | 'background-tasks' } & WorkspaceInspectorRequestScope)
  | ({ id: number; projectId: string; kind: 'reader'; path: string; line?: number } & WorkspaceInspectorRequestScope)
  | ({ id: number; projectId: string; kind: 'command-log'; sessionId: string; path: string; label?: string } & WorkspaceInspectorRequestScope)
  | ({ id: number; projectId: string; kind: 'document'; path: string; format: DocumentFormat } & WorkspaceInspectorRequestScope)
  | ({ id: number; projectId?: string; kind: 'browser'; url?: string; browserSessionId?: string; focusIfExisting?: boolean } & Partial<WorkspaceInspectorRequestScope>)
  | ({ id: number; projectId?: string; kind: 'subagent'; payload: SubagentRunPayload } & Partial<WorkspaceInspectorRequestScope>)
  | ({ id: number; projectId?: string; kind: 'workflow'; payload: WorkflowRunPayload } & Partial<WorkspaceInspectorRequestScope>)
  | ({ id: number; projectId?: string; kind: 'bot-process'; payload: BotProcessTabPayload } & Partial<WorkspaceInspectorRequestScope>)

export type WorkspaceInspectorOpenRequestInput =
  WorkspaceInspectorOpenRequest extends infer Request
    ? Request extends WorkspaceInspectorOpenRequest
      ? Omit<Request, 'id' | 'scope'>
      : never
    : never

export type WorkspaceTreeNode = {
  name: string
  path: string
  type: 'file' | 'directory'
  children?: WorkspaceTreeNode[]
}

export type GitFileStatus = 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked' | 'conflicted'

export type GitChangedFile = {
  path: string
  oldPath?: string
  status: GitFileStatus
  staged?: boolean
  unstaged?: boolean
  conflict?: boolean
  x?: string
  y?: string
  additions?: number
  deletions?: number
}

export type WorkspaceChildrenResponse = {
  root: string
  path: string
  entries: WorkspaceTreeNode[]
  nextCursor: string | null
  truncated: boolean
}

export type WorkspaceSearchResponse = {
  root: string
  query: string
  entries: WorkspaceTreeNode[]
  truncated: boolean
}

export type WorkspaceResolvedPathResponse = {
  relativePath: string
  exists: true
  isDirectory: boolean
}

export type WorkspaceFileResponse = {
  path: string
  content: string
  size: number
  mtimeMs: number
  language: string
  readonly: true
  binary?: boolean
}

export type CommandLogResponse = WorkspaceFileResponse & {
  totalLines: number
  truncated: boolean
}

export type WorkspaceFileMetaResponse = {
  path: string
  size: number
  mtimeMs: number
  language: string
  readonly: true
}

export type GitStatusResponse = {
  isGitRepository: boolean
  branch?: string
  detached?: boolean
  counts?: {
    staged: number
    unstaged: number
    untracked: number
    conflicts: number
    total: number
  }
  files: GitChangedFile[]
}

export type GitFileDiffResponse = {
  path: string
  oldPath?: string
  status: GitFileStatus
  oldContent: string
  newContent: string
  language: string
}

export type GitBranchSummary = {
  name: string
  current: boolean
  remote: boolean
  upstream?: string
  commit?: string
  lastCommitAt?: string
}

export type GitBranchesResponse = {
  isGitRepository: boolean
  current?: string
  branches: GitBranchSummary[]
  tags?: string[]
}

export type GitCheckoutResponse = GitStatusResponse & {
  branch?: string
}

export type GitCreateBranchResponse = GitStatusResponse & {
  branch?: string
}

export type GitLogDecoration = {
  name: string
  type: 'head' | 'branch' | 'remote' | 'tag' | 'other'
}

export type GitLogCommit = {
  hash: string
  shortHash: string
  parents: string[]
  author: string
  date: string
  subject: string
  decorations: GitLogDecoration[]
}

export type GitLogQueryOptions = {
  branch?: string
  author?: string
  search?: string
  skip?: number
  limit?: number
  signal?: AbortSignal
}

export type GitLogResponse = {
  isGitRepository: boolean
  commits: GitLogCommit[]
  hasMore?: boolean
}

export type GitCommitDetailFile = {
  path: string
  oldPath?: string
  status: 'added' | 'modified' | 'deleted' | 'renamed'
  additions?: number
  deletions?: number
}

export type GitCommitDetailResponse = {
  hash: string
  shortHash: string
  parents: string[]
  author: string
  email: string
  date: string
  decorations: GitLogDecoration[]
  subject: string
  body: string
  files: GitCommitDetailFile[]
}

export type GitCommitFileDiffResponse = {
  hash: string
  shortHash: string
  parentHash?: string
  path: string
  oldPath?: string
  status: GitFileStatus
  oldContent: string
  newContent: string
  language: string
}

export type GitOperationResponse = GitStatusResponse & {
  message?: string
}

export type GitCommitPushResponse = GitOperationResponse & {
  committed: true
  pushed: boolean
  pushError?: string
}

export type GitWorktreeSessionLink = {
  id: string
  title: string
  status: string
  lastModified: string
}

export type GitWorktreeInfo = {
  path: string
  head: string
  branch?: string
  detached: boolean
  bare: boolean
  locked: boolean
  lockedReason?: string
  prunable: boolean
  prunableReason?: string
  isMain: boolean
  exists: boolean
  managed: boolean
  dirtyCount: number
  ahead: number
  behind: number
  sessions?: GitWorktreeSessionLink[]
}

export type GitWorktreesResponse = {
  isGitRepository: boolean
  mainBranch?: string
  worktrees: GitWorktreeInfo[]
}

export type GitWorktreeSafetyResponse = {
  exists: boolean
  isMain: boolean
  branch?: string
  dirtyCount: number
  unmergedCommits: number
}

export type GitWorktreeCreateResponse = {
  path: string
  branch: string
  baseBranch?: string
  managed: boolean
  createdAt: string
  bootstrap?: {
    copiedFiles: string[]
    skippedFiles: Array<{ path: string; skipped: string }>
    setup: { ok: boolean; exitCode?: number; error?: string; output?: string } | null
  }
}

export type GitWorktreeRemoveResponse = {
  ok: true
  removedPath: string
  deletedBranch: string | null
  released?: { stoppedCommands: number; closedTerminals: number }
}

export type GitWorktreeMergeResponse = {
  ok: true
  alreadyUpToDate: boolean
  mergedBranch: string
  targetBranch: string
  strategy: 'merge' | 'squash'
  commitHash: string | null
  removedWorktree: boolean
  deletedBranch: string | null
}

export type GitWorktreeRootInfoResponse = {
  defaultRoot: string
  configuredRoot: string
  effectiveRoot: string
  isLocalRequest: boolean
}
