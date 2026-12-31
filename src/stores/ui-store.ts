import { create } from 'zustand'
import type { Dispatch, SetStateAction } from 'react'
import type { ProjectInfo, SkillsScope } from '@/lib/types'
import type { SettingsInitialTab } from '@/lib/settings-tab-definitions'
import type { WorkspaceInspectorOpenRequest } from '@/components/workspace/workspace-types'
import type { ArtifactKind } from '@/components/workspace/artifact-preview-utils'
import { DEFAULT_WORKBENCH_SCREENSAVER, type WorkbenchScreensaverSettings } from '@/lib/workbench-screensaver-settings'

export type ConversationViewScope = { scopeId: string; view: 'chat' | 'trace' }
export type SkillsDialogRequest = { scope: SkillsScope; project?: ProjectInfo }
export type ArtifactPreviewKind = ArtifactKind
export type WorkbenchScreensaverMode = 'off' | 'idle' | 'preview' | 'screensaver'

interface UIStore {
  sidebarOpen: boolean
  mobileSidebarOpen: boolean
  sidebarWidth: number
  projectsCollapsed: boolean
  botsCollapsed: boolean
  pinnedCollapsed: boolean
  conversationsCollapsed: boolean
  skillsDialog: SkillsDialogRequest | undefined
  shareDialogOpen: boolean
  conversationMenuOpen: boolean
  workbenchOpen: boolean
  workbenchScreensaver: WorkbenchScreensaverSettings
  workbenchScreensaverMode: WorkbenchScreensaverMode
  workspaceInspectorRequest: WorkspaceInspectorOpenRequest | undefined
  workspaceInspectorOpenScopeId: string | null
  artifactPreviewOpen: boolean
  activeArtifactPath: string | undefined
  firstUseGuideDismissed: boolean
  settingsDialogOpen: boolean
  settingsInitialTab: SettingsInitialTab
  settingsCustomProvider: string | undefined
  conversationViewScope: ConversationViewScope | null
  botMode: boolean

  setSidebarOpen: Dispatch<SetStateAction<boolean>>
  setMobileSidebarOpen: Dispatch<SetStateAction<boolean>>
  setSidebarWidth: Dispatch<SetStateAction<number>>
  setProjectsCollapsed: Dispatch<SetStateAction<boolean>>
  setBotsCollapsed: Dispatch<SetStateAction<boolean>>
  setPinnedCollapsed: Dispatch<SetStateAction<boolean>>
  setConversationsCollapsed: Dispatch<SetStateAction<boolean>>
  setSkillsDialog: Dispatch<SetStateAction<SkillsDialogRequest | undefined>>
  setShareDialogOpen: Dispatch<SetStateAction<boolean>>
  setConversationMenuOpen: Dispatch<SetStateAction<boolean>>
  setWorkbenchOpen: Dispatch<SetStateAction<boolean>>
  setWorkbenchScreensaver: Dispatch<SetStateAction<WorkbenchScreensaverSettings>>
  enterWorkbenchScreensaver: (mode: Exclude<WorkbenchScreensaverMode, 'off'>) => void
  wakeWorkbenchScreensaver: () => void
  setWorkspaceInspectorRequest: Dispatch<SetStateAction<WorkspaceInspectorOpenRequest | undefined>>
  setWorkspaceInspectorOpenScopeId: Dispatch<SetStateAction<string | null>>
  setArtifactPreviewOpen: Dispatch<SetStateAction<boolean>>
  setActiveArtifactPath: Dispatch<SetStateAction<string | undefined>>
  setFirstUseGuideDismissed: Dispatch<SetStateAction<boolean>>
  setSettingsDialogOpen: Dispatch<SetStateAction<boolean>>
  setSettingsInitialTab: Dispatch<SetStateAction<SettingsInitialTab>>
  setSettingsCustomProvider: Dispatch<SetStateAction<string | undefined>>
  setConversationViewScope: Dispatch<SetStateAction<ConversationViewScope | null>>
  setBotMode: Dispatch<SetStateAction<boolean>>

  toggleProjectsCollapsed: () => void
  toggleBotsCollapsed: () => void
  togglePinnedCollapsed: () => void
  toggleConversationsCollapsed: () => void

  settingsTabRequest: { tab: SettingsInitialTab; nonce: number } | null
  requestSettingsTab: (tab: SettingsInitialTab) => void
  clearSettingsTabRequest: () => void

  artifactPreviewRequest: { path: string; kind?: ArtifactPreviewKind; nonce: number } | null
  requestArtifactPreview: (path: string, kind?: ArtifactPreviewKind) => void
  clearArtifactPreviewRequest: () => void

  openSessionRequest: { sessionId: string; nonce: number; skipMetadataPrecheck?: boolean } | null
  requestOpenSession: (sessionId: string, options?: { skipMetadataPrecheck?: boolean }) => void
  clearOpenSessionRequest: () => void

  openProjectChatRequest: { project: ProjectInfo; nonce: number } | null
  requestOpenProjectChat: (project: ProjectInfo) => void
  clearOpenProjectChatRequest: () => void

  workbenchActionRequest:
    | { type: 'new-chat'; projectId?: string; nonce: number }
    | { type: 'new-bot'; nonce: number }
    | null
  requestWorkbenchNewChat: (projectId?: string) => void
  requestWorkbenchNewBot: () => void
  clearWorkbenchActionRequest: () => void
}

let requestNonce = 0

export const useUIStore = create<UIStore>((set) => ({
  sidebarOpen: true,
  mobileSidebarOpen: false,
  sidebarWidth: 320,
  projectsCollapsed: false,
  botsCollapsed: false,
  pinnedCollapsed: false,
  conversationsCollapsed: false,
  skillsDialog: undefined,
  shareDialogOpen: false,
  conversationMenuOpen: false,
  workbenchOpen: false,
  workbenchScreensaver: DEFAULT_WORKBENCH_SCREENSAVER,
  workbenchScreensaverMode: 'off',
  workspaceInspectorRequest: undefined,
  workspaceInspectorOpenScopeId: null,
  artifactPreviewOpen: false,
  activeArtifactPath: undefined,
  firstUseGuideDismissed: false,
  settingsDialogOpen: false,
  settingsInitialTab: 'defaults',
  settingsCustomProvider: undefined,
  conversationViewScope: null,
  botMode: false,

  setSidebarOpen: (value) =>
    set((s) => ({ sidebarOpen: typeof value === 'function' ? value(s.sidebarOpen) : value })),
  setMobileSidebarOpen: (value) =>
    set((s) => ({ mobileSidebarOpen: typeof value === 'function' ? value(s.mobileSidebarOpen) : value })),
  setSidebarWidth: (value) =>
    set((s) => ({ sidebarWidth: typeof value === 'function' ? value(s.sidebarWidth) : value })),
  setProjectsCollapsed: (value) =>
    set((s) => ({ projectsCollapsed: typeof value === 'function' ? value(s.projectsCollapsed) : value })),
  setBotsCollapsed: (value) =>
    set((s) => ({ botsCollapsed: typeof value === 'function' ? value(s.botsCollapsed) : value })),
  setPinnedCollapsed: (value) =>
    set((s) => ({ pinnedCollapsed: typeof value === 'function' ? value(s.pinnedCollapsed) : value })),
  setConversationsCollapsed: (value) =>
    set((s) => ({ conversationsCollapsed: typeof value === 'function' ? value(s.conversationsCollapsed) : value })),
  setSkillsDialog: (value) =>
    set((s) => ({ skillsDialog: typeof value === 'function' ? value(s.skillsDialog) : value })),
  setShareDialogOpen: (value) =>
    set((s) => ({ shareDialogOpen: typeof value === 'function' ? value(s.shareDialogOpen) : value })),
  setConversationMenuOpen: (value) =>
    set((s) => ({ conversationMenuOpen: typeof value === 'function' ? value(s.conversationMenuOpen) : value })),
  setWorkbenchOpen: (value) =>
    set((s) => {
      const open = typeof value === 'function' ? value(s.workbenchOpen) : value
      return { workbenchOpen: open, workbenchScreensaverMode: open ? s.workbenchScreensaverMode : 'off' }
    }),
  setWorkbenchScreensaver: (value) =>
    set((s) => ({
      workbenchScreensaver: typeof value === 'function' ? value(s.workbenchScreensaver) : value,
    })),
  enterWorkbenchScreensaver: (mode) => set({ workbenchOpen: true, workbenchScreensaverMode: mode }),
  wakeWorkbenchScreensaver: () =>
    set((s) => (s.workbenchScreensaverMode === 'idle' ? { workbenchScreensaverMode: 'off' } : s)),
  setWorkspaceInspectorRequest: (value) =>
    set((s) => ({
      workspaceInspectorRequest:
        typeof value === 'function' ? value(s.workspaceInspectorRequest) : value,
    })),
  setWorkspaceInspectorOpenScopeId: (value) =>
    set((s) => ({
      workspaceInspectorOpenScopeId:
        typeof value === 'function' ? value(s.workspaceInspectorOpenScopeId) : value,
    })),
  setArtifactPreviewOpen: (value) =>
    set((s) => ({ artifactPreviewOpen: typeof value === 'function' ? value(s.artifactPreviewOpen) : value })),
  setActiveArtifactPath: (value) =>
    set((s) => ({ activeArtifactPath: typeof value === 'function' ? value(s.activeArtifactPath) : value })),
  setFirstUseGuideDismissed: (value) =>
    set((s) => ({ firstUseGuideDismissed: typeof value === 'function' ? value(s.firstUseGuideDismissed) : value })),
  setSettingsDialogOpen: (value) =>
    set((s) => ({ settingsDialogOpen: typeof value === 'function' ? value(s.settingsDialogOpen) : value })),
  setSettingsInitialTab: (value) =>
    set((s) => ({ settingsInitialTab: typeof value === 'function' ? value(s.settingsInitialTab) : value })),
  setSettingsCustomProvider: (value) =>
    set((s) => ({ settingsCustomProvider: typeof value === 'function' ? value(s.settingsCustomProvider) : value })),
  setConversationViewScope: (value) =>
    set((s) => ({ conversationViewScope: typeof value === 'function' ? value(s.conversationViewScope) : value })),
  setBotMode: (value) =>
    set((s) => ({ botMode: typeof value === 'function' ? value(s.botMode) : value })),

  toggleProjectsCollapsed: () => set((s) => ({ projectsCollapsed: !s.projectsCollapsed })),
  toggleBotsCollapsed: () => set((s) => ({ botsCollapsed: !s.botsCollapsed })),
  togglePinnedCollapsed: () => set((s) => ({ pinnedCollapsed: !s.pinnedCollapsed })),
  toggleConversationsCollapsed: () => set((s) => ({ conversationsCollapsed: !s.conversationsCollapsed })),

  settingsTabRequest: null,
  requestSettingsTab: (tab) => set({
    settingsDialogOpen: true,
    settingsInitialTab: tab,
    settingsCustomProvider: undefined,
    mobileSidebarOpen: false,
    workbenchOpen: false,
    workbenchScreensaverMode: 'off',
    settingsTabRequest: { tab, nonce: ++requestNonce },
  }),
  clearSettingsTabRequest: () => set({ settingsTabRequest: null }),

  artifactPreviewRequest: null,
  requestArtifactPreview: (path, kind) =>
    set({ artifactPreviewRequest: { path, kind, nonce: ++requestNonce } }),
  clearArtifactPreviewRequest: () => set({ artifactPreviewRequest: null }),

  openSessionRequest: null,
  requestOpenSession: (sessionId, options) =>
    set({
      openSessionRequest: {
        sessionId,
        nonce: ++requestNonce,
        skipMetadataPrecheck: options?.skipMetadataPrecheck === true,
      },
    }),
  clearOpenSessionRequest: () => set({ openSessionRequest: null }),

  openProjectChatRequest: null,
  requestOpenProjectChat: (project) =>
    set({ openProjectChatRequest: { project, nonce: ++requestNonce } }),
  clearOpenProjectChatRequest: () => set({ openProjectChatRequest: null }),

  workbenchActionRequest: null,
  requestWorkbenchNewChat: (projectId) =>
    set({ workbenchActionRequest: { type: 'new-chat', projectId, nonce: ++requestNonce } }),
  requestWorkbenchNewBot: () =>
    set({ workbenchActionRequest: { type: 'new-bot', nonce: ++requestNonce } }),
  clearWorkbenchActionRequest: () => set({ workbenchActionRequest: null }),
}))
