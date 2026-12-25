import { lazy, Suspense, useCallback, useMemo } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { QuickForgeBrandIcon } from '@/components/brand-icon'
import { ConversationHeader, type AppMainWorktreeControls } from '@/components/app/ConversationHeader'
import { ConversationLoadingScreen } from '@/components/app/StartupScreens'
import { BotMascot } from '@/components/bots/mascot/BotMascot'
import { locateChatMascotTarget, resolveMascotTitle } from '@/components/bots/mascot/mascot-state'
import { ChatConversationSurface } from '@/components/chat/ChatConversationSurface'
import { SessionViewPool } from '@/components/chat/SessionViewPool'
import { BotReflectionContext } from '@/components/chat/surface/bot-reflection-events'
import { ModelSetupEmptyState } from '@/components/chat/ModelSetupEmptyState'
import { NewChatProjectPicker } from '@/components/chat/NewChatProjectPicker'
import { FirstUseGuideCard } from '@/components/chat/FirstUseGuideCard'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import type { AgentManager } from '@/hooks/useAgentManager'
import type { useAppGitState } from '@/hooks/useAppGit'
import type { useAppLoadingState } from '@/hooks/useAppLoadingTransitions'
import type { useBotWorkspace } from '@/hooks/useBotWorkspace'
import type { useNewChatEmptyState } from '@/hooks/useNewChatEmptyState'
import { isBotProject } from '@/lib/bot-project'
import { DeferredSessionAgent } from '@/lib/deferred-session-agent'
import { t } from '@/lib/i18n'
import type { AiTurnArtifact } from '@/lib/tool-artifacts'
import type { ProjectInfo, RestoredDraft, SshRemoteInfo } from '@/lib/types'
import { cn } from '@/lib/utils'

const ChatPanelHost = lazy(() =>
  import('@/components/chat/ChatPanelHost').then((m) => ({ default: m.ChatPanelHost })),
)
const TerminalDock = lazy(() =>
  import('@/components/terminal/TerminalDock').then((m) => ({ default: m.TerminalDock })),
)
const ConversationTraceView = lazy(() =>
  import('@/components/chat/trace/ConversationTraceView').then((m) => ({ default: m.ConversationTraceView })),
)
type TraceAgentLike = ComponentProps<typeof ConversationTraceView>['agent']

export function LazyPanelFallback() {
  return <div className="flex min-h-0 flex-1 items-center justify-center text-sm text-muted-foreground">{t('loading')}</div>
}

type ChatPanelProps = ComponentProps<typeof ChatPanelHost>
type HeaderProps = ComponentProps<typeof ConversationHeader>
type ModelSetupProps = ComponentProps<typeof ModelSetupEmptyState>
type PickerProps = ComponentProps<typeof NewChatProjectPicker>
type GuideProps = ComponentProps<typeof FirstUseGuideCard>
type DockProps = ComponentProps<typeof TerminalDock>
type BotWorkspace = ReturnType<typeof useBotWorkspace>
type EmptyState = ReturnType<typeof useNewChatEmptyState>
type LoadingState = ReturnType<typeof useAppLoadingState>
type GitState = ReturnType<typeof useAppGitState>

type SessionArtifactsState = {
  projectId?: string
  sessionId?: string
  artifacts: AiTurnArtifact[]
}

type AppMainProps = {
  conversationHeaderRef: HeaderProps['headerRef']
  agentManager: AgentManager
  headerProject: ProjectInfo | undefined
  headerGitRepository: boolean
  headerGitBranch: string | undefined
  headerGitDirtyCount: number
  mobileActivity?: HeaderProps['mobileActivity']
  branchMenuOpen: boolean
  setBranchMenuOpen: GitState['setBranchMenuOpen']
  handleCheckoutTitleBranch: HeaderProps['onCheckout']
  handleBranchCreated: HeaderProps['onBranchCreated']
  setGitGraphOpen: (open: boolean) => void
  openWorkspaceGitChanges: HeaderProps['onOpenChanges']
  worktree?: AppMainWorktreeControls
  conversationView: HeaderProps['conversationView']
  setConversationView: HeaderProps['onSetConversationView']
  showConversationTrace: boolean
  needsModelSetup: boolean
  currentSessionPinned: HeaderProps['currentSessionPinned']
  handleToggleCurrentSessionPinned: HeaderProps['onTogglePinned']
  handleRenameCurrentSession: HeaderProps['onRename']
  handleShareCurrentSession: HeaderProps['onShare']
  handleArchiveCurrentSession: HeaderProps['onArchive']
  mobileShell: boolean
  isMobileViewport?: boolean
  onStartNewChat?: () => void
  visibleLoadingSessionId: LoadingState['visibleLoadingSessionId']
  renderedLoadingSessionId: LoadingState['renderedLoadingSessionId']
  openModelSettings: ModelSetupProps['onAddModel']
  openModelSetupPreset: ModelSetupProps['onSelectPreset']
  chatCapabilities: ChatPanelProps['capabilities']
  botMode: boolean
  composerMascotVisible: BotWorkspace['composerMascotVisible']
  mascotStrolling: BotWorkspace['mascotStrolling']
  mascotAction: BotWorkspace['mascotAction']
  mascotState: BotWorkspace['mascotState']
  activeBot: BotWorkspace['activeBot']
  openBotSettings?: BotWorkspace['openBotSettings']
  handleComposerSend: ChatPanelProps['onComposerSend']
  openCustomModelSelector: ChatPanelProps['onModelSelect']
  agentAccessMode: ChatPanelProps['agentAccessMode']
  setAccessMode: ChatPanelProps['onAccessModeChange']
  rollbackFromMessage: ChatPanelProps['onRollbackFromMessage']
  rollbackForResend: ChatPanelProps['onRollbackForResend']
  retryFromMessage: ChatPanelProps['onRetryFromMessage']
  copyAnswer: ChatPanelProps['onCopyAnswer']
  forkFromMessage: ChatPanelProps['onForkFromMessage']
  handleApproveToolCall: ChatPanelProps['onApproveToolCall']
  handleRejectToolCall: ChatPanelProps['onRejectToolCall']
  handleAnswerAsk: ChatPanelProps['onAnswerAsk']
  openLocalFilePathFromChat: ChatPanelProps['onOpenLocalFilePath']
  openFilePreviewFromArtifactCard: ChatPanelProps['onOpenFilePreview']
  rollbackTurnFromArtifactCard: ChatPanelProps['onRollbackTurn']
  rolledBackTurns: ChatPanelProps['rolledBackTurns']
  reviewFileChangesFromArtifactCard: ChatPanelProps['onReviewFileChanges']
  openBotProcess: ChatPanelProps['onOpenBotProcess']
  revealFileFromArtifactCard: ChatPanelProps['onRevealFile']
  setCurrentSessionArtifactsState: (state: SessionArtifactsState) => void
  openLivePresentedArtifacts: ChatPanelProps['onLivePresentArtifacts']
  handleContextUsageDisplayChange: ChatPanelProps['onContextUsageDisplayChange']
  handleSessionInitialRenderReady: ChatPanelProps['onInitialRenderReady']
  handleSessionInitialRenderError: ChatPanelProps['onInitialRenderError']
  restoredDraft: RestoredDraft | undefined
  consumeRestoredDraft: ChatPanelProps['onRestoredDraftConsumed']
  showNewChatEmptyState: EmptyState['showNewChatEmptyState']
  newChatGreeting: ReactNode
  taskLauncherAgent: EmptyState['taskLauncherAgent']
  invalidateTaskLauncher: ChatPanelProps['onTaskLauncherDismiss']
  projects: PickerProps['projects']
  emptyStateProject: ProjectInfo | undefined
  emptyStateBranch: string | undefined
  titleGitStatus: GitState['titleGitStatus']
  handleSelectEmptyStateProject: PickerProps['onSelectProject']
  handleClearEmptyStateProject: PickerProps['onClearProject']
  handleSelectEmptyStateNewProject: PickerProps['onNewProject']
  handleCreateEmptyStateProject: PickerProps['onCreateProject']
  remoteClient: boolean
  defaultWorkspace: ProjectInfo | undefined
  showFirstUseGuide: boolean
  selectProjectDirectory: GuideProps['onAddProject']
  handleFillFirstGuidePrompt: GuideProps['onFillExamplePrompt']
  handleDismissFirstUseGuide: GuideProps['onDismiss']
  terminalDockOpen: boolean
  pendingTerminalCommand: DockProps['pendingCommand']
  handlePendingTerminalCommandHandled: DockProps['onPendingCommandHandled']
  setTerminalDockOpen: (open: boolean) => void
}

export function AppMain(props: AppMainProps) {
  const {
    conversationHeaderRef,
    agentManager,
    headerProject,
    headerGitRepository,
    headerGitBranch,
    headerGitDirtyCount,
    branchMenuOpen,
    setBranchMenuOpen,
    handleCheckoutTitleBranch,
    handleBranchCreated,
    setGitGraphOpen,
    openWorkspaceGitChanges,
    worktree,
    conversationView,
    setConversationView,
    showConversationTrace,
    needsModelSetup,
    currentSessionPinned,
    handleToggleCurrentSessionPinned,
    handleRenameCurrentSession,
    handleShareCurrentSession,
    handleArchiveCurrentSession,
    mobileShell,
    isMobileViewport = false,
    onStartNewChat,
    visibleLoadingSessionId,
    renderedLoadingSessionId,
    openModelSettings,
    openModelSetupPreset,
    chatCapabilities,
    botMode,
    composerMascotVisible,
    mascotStrolling, mascotAction, mascotState,
    activeBot,
    openBotSettings,
    handleComposerSend,
    openCustomModelSelector,
    agentAccessMode,
    setAccessMode,
    rollbackFromMessage,
    rollbackForResend,
    retryFromMessage,
    copyAnswer,
    forkFromMessage,
    handleApproveToolCall,
    handleRejectToolCall,
    handleAnswerAsk,
    openLocalFilePathFromChat,
    openFilePreviewFromArtifactCard,
    rollbackTurnFromArtifactCard,
    rolledBackTurns,
    reviewFileChangesFromArtifactCard,
  openBotProcess,
    revealFileFromArtifactCard,
    setCurrentSessionArtifactsState,
    openLivePresentedArtifacts,
    handleContextUsageDisplayChange,
    handleSessionInitialRenderReady,
    handleSessionInitialRenderError,
    restoredDraft,
    consumeRestoredDraft,
    showNewChatEmptyState,
    newChatGreeting,
    taskLauncherAgent,
    invalidateTaskLauncher,
    projects,
    emptyStateProject,
    emptyStateBranch,
    titleGitStatus,
    handleSelectEmptyStateProject,
    handleClearEmptyStateProject,
    handleSelectEmptyStateNewProject,
    handleCreateEmptyStateProject,
    remoteClient,
    defaultWorkspace,
    showFirstUseGuide,
    selectProjectDirectory,
    handleFillFirstGuidePrompt,
    handleDismissFirstUseGuide,
    terminalDockOpen,
    pendingTerminalCommand,
    handlePendingTerminalCommandHandled,
    setTerminalDockOpen,
  } = props

  const handleOpenChatView = useCallback(() => setConversationView('chat'), [setConversationView])
  const currentToolProjectId = agentManager.currentToolProject?.id
  const currentSessionId = agentManager.currentSessionId
  const isCurrentBotSession = Boolean(activeBot) || Boolean(currentSessionId?.startsWith('bot-'))
  const handleHeaderRename = useCallback(() => {
    if (activeBot && openBotSettings) {
      openBotSettings(activeBot)
      return
    }
    handleRenameCurrentSession()
  }, [activeBot, handleRenameCurrentSession, openBotSettings])
  const handleArtifactsChange = useCallback((artifacts: AiTurnArtifact[]) => {
    setCurrentSessionArtifactsState({
      projectId: currentToolProjectId,
      sessionId: currentSessionId,
      artifacts,
    })
  }, [currentSessionId, currentToolProjectId, setCurrentSessionArtifactsState])
  const sshRemote = (agentManager.agent?.state as { remote?: SshRemoteInfo | null } | undefined)?.remote ?? null
  const sshProjectRemote = headerProject?.remote ?? null
  const mascotAgentState = agentManager.agent?.state as
    { errorMessage?: string | null; pendingToolApproval?: unknown; pendingAsk?: unknown } | undefined
  const sessionMascotError = mascotAgentState?.errorMessage ?? null
  const heartbeatMascotError =
    activeBot?.heartbeat?.enabled !== false ? (activeBot?.heartbeat?.lastError ?? null) : null
  const mascotError = sessionMascotError ?? heartbeatMascotError
  const mascotWaitingForUser =
    Boolean(mascotAgentState?.pendingToolApproval) || Boolean(mascotAgentState?.pendingAsk)
  const handleComposerMascotActionClick = useCallback(() => {
    if (mascotError) {
      if (sessionMascotError) {
        locateChatMascotTarget('error')
        return
      }
      if (heartbeatMascotError && activeBot) {
        openBotSettings?.(activeBot)
        return
      }
      locateChatMascotTarget('error')
      return
    }
    if (mascotWaitingForUser) {
      locateChatMascotTarget('waiting')
    }
  }, [activeBot, heartbeatMascotError, mascotError, mascotWaitingForUser, openBotSettings, sessionMascotError])
  const composerMascotTitle = resolveMascotTitle(
    mascotStrolling ? 'walk' : mascotAction ?? mascotState,
    { error: mascotError, waitingForUser: mascotWaitingForUser },
  )
  const composerMascotElement = useMemo(() => (isMobileViewport ? null : (
    <BotMascot
      state={mascotStrolling ? 'walk' : mascotAction ?? mascotState}
      size={79}
      look={activeBot?.mascot}
      title={composerMascotTitle}
      stroll={mascotStrolling}
      interactive
      onActionClick={handleComposerMascotActionClick}
    />
  )), [
    activeBot?.mascot,
    composerMascotTitle,
    handleComposerMascotActionClick,
    isMobileViewport,
    mascotAction,
    mascotState,
    mascotStrolling,
  ])

  return (
    <main className={cn(
      'quickforge-mobile-main-shell flex min-w-0 flex-1 flex-col bg-[var(--quickforge-main-bg)] md:overflow-hidden md:rounded-tl-2xl md:border-l md:border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)]',
    )}>
      <ConversationHeader
        headerRef={conversationHeaderRef}
        mobileActivity={props.mobileActivity}
        title={agentManager.currentTitle}
        sessionId={currentSessionId}
        projectName={headerProject?.name}
        projectId={headerProject?.id}
        gitRepository={headerGitRepository}
        gitBranch={headerGitBranch}
        gitDirtyCount={headerGitDirtyCount}
        worktree={agentManager.currentWorktree}
        sshRemote={sshRemote}
        sshProjectRemote={sshProjectRemote}
        branchMenuOpen={branchMenuOpen}
        onBranchMenuToggle={() => setBranchMenuOpen((value) => !value)}
        onCheckout={handleCheckoutTitleBranch}
        onBranchCreated={handleBranchCreated}
        onOpenGraph={() => {
          setBranchMenuOpen(false)
          setGitGraphOpen(true)
        }}
        onOpenChanges={() => {
          setBranchMenuOpen(false)
          openWorkspaceGitChanges()
        }}
        onCreateWorktree={worktree?.onCreate}
        onStartWorktreeSession={worktree?.onStartSession}
        onOpenWorktreeSession={worktree?.onOpenSession}
        onMergeWorktree={worktree?.onMerge}
        onWorktreeChanged={worktree?.onChanged}
        onDetachWorktree={worktree?.onDetach}
        onRecreateWorktree={worktree?.onRecreate}
        showViewSwitch={showConversationTrace && Boolean(agentManager.currentSessionId)}
        conversationView={conversationView}
        onSetConversationView={setConversationView}
        conversationMenuDisabled={!agentManager.currentSessionId || needsModelSetup}
        isBotSession={isCurrentBotSession}
        currentSessionPinned={currentSessionPinned}
        onTogglePinned={handleToggleCurrentSessionPinned}
        onRename={handleHeaderRename}
        onShare={handleShareCurrentSession}
        onArchive={handleArchiveCurrentSession}
        mobileShell={mobileShell}
        isMobileViewport={isMobileViewport}
        onStartNewChat={onStartNewChat}
      />

      <section className="relative flex min-h-0 flex-1 flex-col">
        {visibleLoadingSessionId ? (
          <ConversationLoadingScreen
            key={visibleLoadingSessionId}
            exiting={renderedLoadingSessionId === visibleLoadingSessionId}
          />
        ) : null}
        {needsModelSetup ? (
          <ModelSetupEmptyState
            onAddModel={openModelSettings}
            onSelectPreset={openModelSetupPreset}
          />
        ) : (
            <>
              <ChatConversationSurface className={cn(
                showNewChatEmptyState ? 'quickforge-empty-chat' : undefined,
                Boolean(visibleLoadingSessionId) && renderedLoadingSessionId === visibleLoadingSessionId && 'quickforge-conversation-enter',
              )}>
                {/*
                  轨迹视图：铺在对话区之上的同级视图（不是浮层、不是侧栏）。
                  刻意不卸载 SessionViewPool —— ChatSurface 的滚动位置、输入框草稿、
                  消息窗口都在它里面，卸载后切回会整树重建；用不透明背景覆盖即可
                  达到「对话区换成轨迹」的视觉效果，且切回零成本。
                */}
                {conversationView === 'trace' && agentManager.agent ? (
                  <div className="quickforge-trace-layer">
                    <ErrorBoundary>
                      <Suspense fallback={<LazyPanelFallback />}>
                        <ConversationTraceView
                          agent={agentManager.agent as TraceAgentLike}
                          onOpenChat={handleOpenChatView}
                        />
                      </Suspense>
                    </ErrorBoundary>
                  </div>
                ) : null}
                {showNewChatEmptyState ? (
                  <div className="quickforge-empty-chat-hero" aria-hidden="true">
                    {isMobileViewport ? <QuickForgeBrandIcon className="quickforge-mobile-brand" /> : null}
                    <h1 className="quickforge-empty-chat-title">{newChatGreeting}</h1>
                  </div>
                ) : null}
                <ErrorBoundary>
                  <Suspense fallback={<LazyPanelFallback />}>
                  {/*
                    会话视图保活池：非活跃会话的渲染子树保留在 DOM 中（hidden），
                    切回时按行 key 复用 fiber，而不是整树重建。
                    key 与 ChatPanelHost 内部 ChatSurface 的 key 完全一致
                    （runtimeScopeId），所以「同 key 不重挂载」的语义不变；
                    Deferred→Real 提升期间 scope id 不变，也不会因为池而多一次切换。
                  */}
                  <SessionViewPool
                    activeKey={agentManager.currentRuntimeScopeId}
                    activeWeight={agentManager.agent?.state.messages.length ?? 0}
                    activeView={(
                  <BotReflectionContext.Provider value={activeBot && activeBot.sessionId === currentSessionId ? activeBot.id : undefined}>
                  <ChatPanelHost
                    agent={agentManager.agent}
                    capabilities={chatCapabilities}
                    agentRuntimeScopeId={agentManager.currentRuntimeScopeId}
                    composerMascot={botMode && composerMascotVisible ? composerMascotElement : undefined}
                    onComposerSend={handleComposerSend}
                    onModelSelect={openCustomModelSelector}
                    revision={agentManager.chatPanelRevision}
                    agentAccessMode={agentAccessMode}
                    workspaceToolsEnabled={Boolean(agentManager.currentToolProject?.id)}
                    project={agentManager.currentToolProject}
                    projectId={agentManager.currentToolProject?.id}
                    chatScope={agentManager.chatScope}
                    onAccessModeChange={setAccessMode}
                    onRollbackFromMessage={rollbackFromMessage}
                    onRollbackForResend={rollbackForResend}
                    onRetryFromMessage={retryFromMessage}
                    onCopyAnswer={copyAnswer}
                    onForkFromMessage={forkFromMessage}
                    onApproveToolCall={handleApproveToolCall}
                    onRejectToolCall={handleRejectToolCall}
                    onAnswerAsk={handleAnswerAsk}
                    onOpenWorkspaceGitChanges={openWorkspaceGitChanges}
                    onOpenLocalFilePath={openLocalFilePathFromChat}
                    onOpenFilePreview={openFilePreviewFromArtifactCard}
                    onRollbackTurn={rollbackTurnFromArtifactCard}
                    rolledBackTurns={rolledBackTurns}
                    onReviewFileChanges={reviewFileChangesFromArtifactCard}
                    onOpenBotProcess={openBotProcess}
                    onRevealFile={revealFileFromArtifactCard}
                    onArtifactsChange={handleArtifactsChange}
                    onLivePresentArtifacts={openLivePresentedArtifacts}
                    onContextUsageDisplayChange={handleContextUsageDisplayChange}
                    onInitialRenderReady={handleSessionInitialRenderReady}
                    onInitialRenderError={handleSessionInitialRenderError}
                    restoredDraft={restoredDraft}
                    onRestoredDraftConsumed={consumeRestoredDraft}
                    newChatEmptyState={showNewChatEmptyState}
                    taskLauncherEnabled
                    anchorSentUserMessage
                    taskLauncherVisible={!showFirstUseGuide && taskLauncherAgent !== null && taskLauncherAgent === agentManager.agent
                      && agentManager.agent instanceof DeferredSessionAgent && !agentManager.currentSessionId && showNewChatEmptyState}
                    onTaskLauncherDismiss={invalidateTaskLauncher}
                    hideTurnNavigation={botMode || conversationView === 'trace'}
                    processDisplayMode={botMode || isBotProject(agentManager.currentToolProject) ? 'bot-panel' : 'standard'}
                  />
                  </BotReflectionContext.Provider>
                    )}
                  />
                  </Suspense>
                </ErrorBoundary>
                {showNewChatEmptyState && !botMode ? (
                  <NewChatProjectPicker
                    projects={projects}
                    selectedProject={emptyStateProject}
                    branch={emptyStateBranch}
                    branchMenu={emptyStateProject?.id && emptyStateBranch ? {
                      projectId: emptyStateProject.id,
                      worktreePath: worktree?.activePath,
                      dirtyCount: titleGitStatus?.counts?.total ?? 0,
                      onCheckout: handleCheckoutTitleBranch,
                      onCreated: handleBranchCreated,
                      onOpenGraph: () => setGitGraphOpen(true),
                      onOpenChanges: openWorkspaceGitChanges,
                      onCreateWorktree: worktree?.onCreate,
                      onStartWorktreeSession: worktree?.onStartSession,
                      onOpenWorktreeSession: worktree?.onOpenSession,
                      onMergeWorktree: worktree?.onMerge,
                      onWorktreeChanged: worktree?.onChanged,
                    } : undefined}
                    worktreeRequest={worktree?.pendingRequest}
                    onChangeWorktreeRequest={worktree?.onChangePendingRequest}
                    onSelectProject={handleSelectEmptyStateProject}
                    onClearProject={handleClearEmptyStateProject}
                    onNewProject={handleSelectEmptyStateNewProject}
                    onCreateProject={remoteClient ? undefined : handleCreateEmptyStateProject}
                    workspacePath={defaultWorkspace?.path}
                  />
                ) : null}
                {showFirstUseGuide ? (
                  <FirstUseGuideCard
                    modelLabel={agentManager.agent?.state.model?.id}
                    hasProject={Boolean(emptyStateProject?.id)}
                    projectName={emptyStateProject?.name}
                    onConfigureModel={openModelSettings}
                    onAddProject={selectProjectDirectory}
                    onFillExamplePrompt={handleFillFirstGuidePrompt}
                    onDismiss={handleDismissFirstUseGuide}
                  />
                ) : null}
              </ChatConversationSurface>

            </>
        )}
      </section>
      {!isMobileViewport && terminalDockOpen && !remoteClient && agentManager.currentToolProject?.id ? (
        <Suspense fallback={<LazyPanelFallback />}>
          <TerminalDock
            project={agentManager.currentToolProject}
            worktreePath={worktree?.activePath}
            pendingCommand={pendingTerminalCommand}
            onPendingCommandHandled={handlePendingTerminalCommandHandled}
            onCollapse={() => setTerminalDockOpen(false)}
          />
        </Suspense>
      ) : null}
    </main>
  )
}
