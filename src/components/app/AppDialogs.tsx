import { useEffect, type ComponentProps } from 'react'
import { BotSettingsDialog, NewBotDialog } from '@/components/bots/BotDialogs'
import { GitCommitPushDialog } from '@/components/git/GitCommitPushDialog'
import { GitGraphDialog } from '@/components/git/GitGraphDialog'
import { GitWorktreeCreateDialog, GitWorktreeMergeDialog } from '@/components/git/GitWorktreeDialog'
import type { GitWorktreeCreateResponse, GitWorktreeMergeResponse } from '@/components/workspace/workspace-types'
import { ProjectDirectoryPicker } from '@/components/project-directory-picker'
import { ShareConversationDialog } from '@/components/share/ShareConversationDialog'
import { SkillsDialog } from '@/components/skills'
import { ToastContainer } from '@/components/ui/toast'
import { SshHostKeyDialog } from '@/components/ssh/SshHostKeyDialog'
import { LanPairingApprovalDialog } from '@/components/lan/LanPairingApprovalDialog'
import { consumeLanHostNotice, subscribeLanHostNotice } from '@/lib/lan-host-context'
import { isRemoteQuickForgeClient } from '@/lib/mobile-server'
import { useSshSettings } from '@/lib/ssh-settings'
import { useLanPairingStore } from '@/stores/lan-pairing-store'
import { useSshStore } from '@/stores/ssh-store'
import { useTaskToastsStore } from '@/stores/task-toasts-store'
import type { ProjectInfo } from '@/lib/types'
import type { GitWorkbenchTab } from '@/stores/git-store'
import type { SkillsDialogRequest } from '@/stores/ui-store'

type GitDialogsProps = {
  graphOpen: boolean
  onGraphOpenChange: (open: boolean) => void
  workbenchTab: GitWorkbenchTab
  commitOpen: boolean
  onCommitOpenChange: (open: boolean) => void
  project?: ProjectInfo
  worktreePath?: string
  status?: ComponentProps<typeof GitCommitPushDialog>['status']
  onStatusChange: ComponentProps<typeof GitCommitPushDialog>['onStatusChange']
  onCheckout: ComponentProps<typeof GitCommitPushDialog>['onCheckout']
  onRefreshStatus: ComponentProps<typeof GitCommitPushDialog>['onRefreshStatus']
  onCompleted: ComponentProps<typeof GitCommitPushDialog>['onCompleted']
  worktreeCreateOpen: boolean
  onWorktreeCreateOpenChange: (open: boolean) => void
  onWorktreeCreated: (created: GitWorktreeCreateResponse) => void
  worktreeMergeTarget: {
    projectId: string
    worktreePath: string
    worktreeBranch: string
    defaultTargetBranch?: string
  } | null
  onWorktreeMergeTargetChange: (target: GitDialogsProps['worktreeMergeTarget']) => void
  onWorktreeMerged: (result: GitWorktreeMergeResponse) => void
}

type SkillsDialogGroupProps = {
  dialog?: SkillsDialogRequest
  onDialogChange: (dialog: SkillsDialogRequest | undefined) => void
  onSaved: ComponentProps<typeof SkillsDialog>['onSaved']
}

type BotDialogsProps = {
  existingBots?: ComponentProps<typeof NewBotDialog>['existingBots']
  newBotOpen: boolean
  newBotPending?: boolean
  newBotError?: string | null
  onCancelNewBot: ComponentProps<typeof NewBotDialog>['onCancel']
  onCreateBot: ComponentProps<typeof NewBotDialog>['onCreate']
  settings: ComponentProps<typeof BotSettingsDialog>['bot']
  remoteClient?: boolean
  onCloseSettings: (bot: ComponentProps<typeof BotSettingsDialog>['bot']) => void
  onSettingsChanged: ComponentProps<typeof BotSettingsDialog>['onChanged']
  onDeleteBot: ComponentProps<typeof BotSettingsDialog>['onDeleted']
}

export function AppGitDialogs({ git }: { git: GitDialogsProps }) {
  const project = git.project

  return (
    <>
      {git.graphOpen && project?.id ? (
        <GitGraphDialog
          key={`${project.id}:${git.worktreePath ?? ''}:${git.workbenchTab}`}
          projectId={project.id}
          projectName={project.name}
          worktreePath={git.worktreePath}
          initialTab={git.workbenchTab}
          status={git.status}
          onStatusChange={git.onStatusChange}
          onCheckout={git.onCheckout}
          onCompleted={git.onCompleted}
          onClose={() => git.onGraphOpenChange(false)}
        />
      ) : null}
      {git.commitOpen ? (
        <GitCommitPushDialog
          key={`${project?.id ?? 'git-commit'}:${git.worktreePath ?? ''}`}
          open
          projectId={project?.id}
          worktreePath={git.worktreePath}
          status={git.status}
          onClose={() => git.onCommitOpenChange(false)}
          onCheckout={git.onCheckout}
          onRefreshStatus={git.onRefreshStatus}
          onStatusChange={git.onStatusChange}
          onCompleted={git.onCompleted}
        />
      ) : null}
      {git.worktreeCreateOpen && project?.id ? (
        <GitWorktreeCreateDialog
          open
          projectId={project.id}
          defaultBaseBranch={project.worktree?.defaultBaseBranch || git.status?.branch}
          onClose={() => git.onWorktreeCreateOpenChange(false)}
          onCreated={git.onWorktreeCreated}
        />
      ) : null}
      {git.worktreeMergeTarget ? (
        <GitWorktreeMergeDialog
          open
          projectId={git.worktreeMergeTarget.projectId}
          worktreePath={git.worktreeMergeTarget.worktreePath}
          worktreeBranch={git.worktreeMergeTarget.worktreeBranch}
          defaultTargetBranch={git.worktreeMergeTarget.defaultTargetBranch}
          onClose={() => git.onWorktreeMergeTargetChange(null)}
          onMerged={git.onWorktreeMerged}
        />
      ) : null}
    </>
  )
}

export function AppOverlays({
  picker,
  skills,
  bot,
  share,
  toast,
}: {
  picker: ComponentProps<typeof ProjectDirectoryPicker>
  skills: SkillsDialogGroupProps
  bot: BotDialogsProps
  share: ComponentProps<typeof ShareConversationDialog>
  toast: ComponentProps<typeof ToastContainer>
}) {
  const { enabled: sshEnabled } = useSshSettings()
  useEffect(() => {
    if (!sshEnabled) return undefined
    return useSshStore.getState().startEventStream()
  }, [sshEnabled])

  useEffect(() => {
    if (isRemoteQuickForgeClient()) return undefined
    const showNotice = (title: string) => {
      useTaskToastsStore.getState().addToast({
        sessionId: '',
        title,
        status: 'error',
      })
    }
    const notice = consumeLanHostNotice()
    if (notice) showNotice(notice)
    const unsubscribeNotice = subscribeLanHostNotice(showNotice)
    const unsubscribeStream = useLanPairingStore.getState().startEventStream()
    return () => {
      unsubscribeNotice()
      unsubscribeStream()
    }
  }, [])
  return (
    <>
      <SshHostKeyDialog />
      <LanPairingApprovalDialog />
      <ProjectDirectoryPicker {...picker} />
      <SkillsDialog
        open={Boolean(skills.dialog)}
        scope={skills.dialog?.scope ?? 'global'}
        project={skills.dialog?.project}
        onOpenChange={(open) => {
          if (!open) skills.onDialogChange(undefined)
        }}
        onSaved={skills.onSaved}
      />
      <NewBotDialog
        key={bot.newBotOpen ? 'new-bot-open' : 'new-bot-closed'}
        open={bot.newBotOpen}
        existingBots={bot.existingBots}
        pending={bot.newBotPending}
        error={bot.newBotError}
        onCancel={bot.onCancelNewBot}
        onCreate={(name, mascot, extra) => { void bot.onCreateBot(name, mascot, extra) }}
      />
      <BotSettingsDialog
        key={bot.settings?.id ?? 'no-bot'}
        bot={bot.settings}
        remoteClient={bot.remoteClient}
        onClose={() => { bot.onCloseSettings(null) }}
        onChanged={bot.onSettingsChanged}
        onDeleted={(botId) => { void bot.onDeleteBot(botId) }}
      />
      <ShareConversationDialog {...share} />
      <ToastContainer {...toast} />
    </>
  )
}
