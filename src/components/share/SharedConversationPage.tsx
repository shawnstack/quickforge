import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Copy } from 'lucide-react'
import type { Api, Model } from '@earendil-works/pi-ai'
import { AppStorage, CustomProvidersStore, ProviderKeysStore, SessionsStore, SettingsStore, setAppStorage } from '@/storage'
import { showAlert } from '@/components/ui/confirm-dialog'
import { Button } from '@/components/ui/button'
import { ChatPanelHost } from '@/components/chat/ChatPanelHost'
import { t } from '@/lib/i18n'
import { HttpStorageBackend } from '@/lib/http-storage-backend'
import { copyTextToClipboard, draftTextFromUserMessage, rollbackStartIndexFromMessage } from '@/lib/message-utils'
import { resolveAttachmentsForDraft } from '@/components/chat/surface/attachment-client'
import { unlockSharedConversation, loadSharedConversationMeta, loadSharedModelProviders } from '@/lib/share-client'
import { defaultThinkingLevelForModel } from '@/lib/pi-chat'
import { filterSelectableModels } from '@/lib/model-visibility'
import { includeCurrentModel } from '@/lib/model-identity'
import { openCustomOnlyModelSelector } from '@/lib/custom-model-selector'
import { logger } from '@/lib/logger'
import { SharedServerAgent } from '@/lib/shared-server-agent'
import type { SharedSessionState } from '@/lib/shared-server-agent'
import type { RestoredDraft } from '@/lib/types'
import { cn } from '@/lib/utils'
import { SHARED_CONVERSATION_CHAT_CAPABILITIES } from '@/lib/chat-capabilities'

type SharedPageError =
  | { kind: 'message'; text: string }
  | { kind: 'key'; key: 'sharedUnlockFailed' | 'sharedUpdateModelFailed' | 'conversationLoadFailed' | 'fetchModelsFailed' | 'rollbackFailed' }

function providerFromModel(model: Model<Api>) {
  return {
    id: `shared-${model.provider}`,
    name: model.provider,
    type: model.api,
    baseUrl: model.baseUrl ?? '',
    models: [model],
  }
}

async function sharedModelProviders(shareId: string, fallbackModel?: Model<Api>) {
  try {
    const payload = await loadSharedModelProviders(shareId)
    if (payload.providers?.length) return payload.providers
  } catch {
    // Keep the share page usable even if model listing is unavailable.
  }
  return fallbackModel ? [providerFromModel(fallbackModel)] : []
}

function createAgentFromState(shareId: string, state: SharedSessionState) {
  const model = (state.model ?? { provider: 'shared', id: 'shared' }) as Model<Api>
  return new SharedServerAgent(shareId, {
    ...state,
    model,
    thinkingLevel: state.thinkingLevel ?? defaultThinkingLevelForModel(model),
  })
}

function installSharedPageStorage(shareId: string, model?: Model<Api>) {
  const stores = {
    settings: new SettingsStore(),
    providerKeys: new ProviderKeysStore(),
    sessions: new SessionsStore(),
    customProviders: new CustomProvidersStore(),
  }
  const backend = new HttpStorageBackend('', {
    blockedStores: ['sessions', 'provider-keys'],
    fakeProviderKeys: model ? [model.provider] : undefined,
    storeOverrides: model
      ? {
          'custom-providers': {
            keys: async () => (await sharedModelProviders(shareId, model)).map((provider) => provider.name),
            get: async <T = unknown>(key: string) => {
              const providers = await sharedModelProviders(shareId, model)
              return (providers.find((provider) => provider.name === key) ?? null) as T | null
            },
            has: async (key) => (await sharedModelProviders(shareId, model)).some((provider) => provider.name === key),
          },
        }
      : undefined,
  })
  stores.settings.setBackend(backend)
  stores.providerKeys.setBackend(backend)
  stores.sessions.setBackend(backend)
  stores.customProviders.setBackend(backend)
  const storage = new AppStorage(stores.settings, stores.providerKeys, stores.sessions, stores.customProviders, backend)
  setAppStorage(storage)
  // 分享页同样要注册本页存储实例，供页面内组件经 getAppStorage() 读取
}

export function SharedConversationPage({ shareId }: { shareId: string }) {
  const [password, setPassword] = useState('')
  const [agent, setAgent] = useState<SharedServerAgent | null>(null)
  const [permission, setPermission] = useState<'read' | 'operate'>('read')
  const [title, setTitle] = useState(t('sharedPageDefaultTitle'))
  const [error, setError] = useState<SharedPageError>()
  const [loading, setLoading] = useState(false)
  const [restoredDraft, setRestoredDraft] = useState<RestoredDraft>()
  const autoUnlockAttemptedRef = useRef(false)

  const operate = permission === 'operate'
  const unlocked = Boolean(agent)
  const workspaceToolsEnabled = Boolean(agent?.state.tools?.length)

  useEffect(() => {
    installSharedPageStorage(shareId, agent?.state.model)
  }, [agent?.state.model, shareId])

  useEffect(() => {
    return () => agent?.dispose()
  }, [agent])

  const unlock = useCallback(async (inputPassword = password.trim()) => {
    setError(undefined)
    setLoading(true)
    try {
      const result = await unlockSharedConversation(shareId, inputPassword)
      setPermission(result.permission)
      setTitle(result.title || result.share.titleSnapshot || t('sharedPageDefaultTitle'))
      const state = await SharedServerAgent.loadState(shareId)
      installSharedPageStorage(shareId, state.model)
      const sharedAgent = createAgentFromState(shareId, state)
      setAgent(sharedAgent)
    } catch (err) {
      setError(err instanceof Error ? { kind: 'message', text: err.message } : { kind: 'key', key: 'sharedUnlockFailed' })
    } finally {
      setLoading(false)
    }
  }, [password, shareId])

  useEffect(() => {
    if (unlocked || loading || autoUnlockAttemptedRef.current) return
    autoUnlockAttemptedRef.current = true
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const meta = await loadSharedConversationMeta(shareId)
          if (!meta.share.hasPassword) {
            await unlock('')
          }
        } catch (err) {
          setError(err instanceof Error ? { kind: 'message', text: err.message } : { kind: 'key', key: 'conversationLoadFailed' })
        }
      })()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [loading, shareId, unlock, unlocked])

  const copyAnswer = useCallback(async (text: string) => {
    await copyTextToClipboard(text)
  }, [])

  const openSharedModelSelector = useCallback(async () => {
    if (!agent || agent.permission !== 'operate') return
    try {
      const providers = await sharedModelProviders(shareId, agent.state.model)
      const models = includeCurrentModel(
        filterSelectableModels(providers.flatMap((provider) => provider.models ?? [])),
        agent.state.model,
      )
      if (!models.length) return
      openCustomOnlyModelSelector(
        agent.state.model,
        models,
        (model) => {
          if (!model.reasoning && agent.state.thinkingLevel !== 'off') {
            void agent.updateThinkingLevel('off').catch((err) => {
              logger.error('Failed to update shared thinking level:', err)
            })
          }
          installSharedPageStorage(shareId, model)
          void agent.updateModel(model).catch((err) => {
            setError(err instanceof Error ? { kind: 'message', text: err.message } : { kind: 'key', key: 'sharedUpdateModelFailed' })
          })
        },
      )
    } catch (err) {
      setError(err instanceof Error ? { kind: 'message', text: err.message } : { kind: 'key', key: 'fetchModelsFailed' })
    }
  }, [agent, shareId])

  const consumeRestoredDraft = useCallback((id: number) => {
    setRestoredDraft((current) => current?.id === id ? undefined : current)
  }, [])

  const rollback = useCallback(async (messageIndex: number) => {
    if (!agent || agent.permission !== 'operate') return
    setError(undefined)
    if (agent.state.isStreaming) {
      void showAlert(t('generationStillRunning'))
      return
    }

    const rollbackIndex = rollbackStartIndexFromMessage(agent.state.messages, messageIndex)
    if (rollbackIndex < 0) return
    const rollbackMessage = agent.state.messages[rollbackIndex]

    try {
      const attachments = rollbackMessage?.role === 'user-with-attachments'
        ? await resolveAttachmentsForDraft(rollbackMessage.attachments)
        : undefined
      await agent.rollback(messageIndex)
      setRestoredDraft({
        id: Date.now(),
        sessionId: agent.sessionId,
        text: rollbackMessage ? draftTextFromUserMessage(rollbackMessage) : '',
        attachments,
      })
    } catch (err) {
      setError(err instanceof Error ? { kind: 'message', text: err.message } : { kind: 'key', key: 'rollbackFailed' })
    }
  }, [agent])

  const rollbackForResend = useCallback(async (messageIndex: number): Promise<boolean> => {
    if (!agent || agent.permission !== 'operate') return false
    setError(undefined)
    if (agent.state.isStreaming) {
      void showAlert(t('generationStillRunning'))
      return false
    }

    const rollbackIndex = rollbackStartIndexFromMessage(agent.state.messages, messageIndex)
    if (rollbackIndex < 0) return false

    try {
      await agent.rollback(messageIndex)
      return true
    } catch (err) {
      setError(err instanceof Error ? { kind: 'message', text: err.message } : { kind: 'key', key: 'rollbackFailed' })
      return false
    }
  }, [agent])

  if (!unlocked) {
    return (
      <div className="quickforge-mobile-main-shell flex min-h-screen supports-[height:100dvh]:min-h-dvh items-center justify-center bg-background px-6 pb-[max(1.5rem,var(--qf-safe-bottom))] pt-[max(1.5rem,var(--qf-safe-top))] text-foreground">
        <div className="quickforge-shared-unlock-card w-full max-w-md rounded-2xl border border-border bg-background p-6 shadow-quickforge">
          <div className="flex items-center gap-2 text-base font-semibold">
            <AlertTriangle className="size-5 text-amber-500" />
            {t('sharedPageLanTitle')}
          </div>
          <p className="mt-2 text-sm text-muted-foreground">{t('sharedPagePasswordHint')}</p>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') void unlock() }}
            className="mt-5 min-h-[44px] w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring"
            placeholder={t('sharePasswordTitle')}
            aria-label={t('sharePasswordTitle')}
            autoFocus
          />
          {error ? <div className="mt-3 rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{error.kind === 'key' ? t(error.key) : error.text}</div> : null}
          <Button className="mt-5 min-h-[44px] w-full" onClick={() => void unlock()} disabled={loading || !password.trim()}>
            {loading ? t('loading') : t('sharedPageUnlockWithPassword')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="quickforge-mobile-main-shell flex h-screen supports-[height:100dvh]:h-dvh min-h-0 flex-col bg-background text-foreground">
      <header className={cn('quickforge-shared-header shrink-0 border-b px-4 pb-3 pt-[max(0.75rem,var(--qf-safe-top))]', operate ? 'quickforge-shared-header-operate border-destructive/50 bg-destructive/10 text-foreground' : 'border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background')}>
        <div className="mx-auto flex max-w-4xl items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">{title}</div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium', operate ? 'bg-destructive/10 text-[var(--destructive)]' : 'bg-muted text-muted-foreground')}>
                {operate ? <AlertTriangle className="size-3.5" /> : null}
                {operate ? t('sharedPageBadgeOperate') : t('sharedPageBadgeReadOnly')}
              </span>
              <span className={cn(operate ? 'text-[var(--destructive)]' : 'text-muted-foreground')}>
                {operate ? t('sharedPageOperateStatus') : t('sharedPageReadOnlyStatus')}
              </span>
            </div>
            {!operate ? (
              <div className="mt-1 text-xs leading-5 text-muted-foreground">{t('sharedPageReadOnlyLayoutNote')}</div>
            ) : null}
          </div>
          <Button variant="ghost" size="sm" className={cn('shrink-0', operate ? 'text-[var(--destructive)] hover:bg-destructive/10 hover:text-[var(--destructive)]' : undefined)} onClick={() => void copyTextToClipboard(window.location.href)} aria-label={operate ? t('sharedPageCopyOperateLinkAria') : t('copyShareLink')} title={operate ? t('sharedPageCopyOperateLinkAria') : t('copyShareLink')}>
            <Copy className="size-4" />
            <span className="hidden sm:inline">{operate ? t('sharedPageCopyOperateLinkLabel') : t('sharedPageCopyLinkLabel')}</span>
          </Button>
        </div>
      </header>

      {error ? <div className="mx-auto w-full max-w-4xl px-4 py-2 text-sm text-destructive">{error.kind === 'key' ? t(error.key) : error.text}</div> : null}

      <ChatPanelHost
        agent={agent}
        sessionTitle={title}
        capabilities={SHARED_CONVERSATION_CHAT_CAPABILITIES}
        revision={0}
        agentAccessMode={workspaceToolsEnabled ? 'full-access' : 'default'}
        workspaceToolsEnabled={workspaceToolsEnabled}
        onModelSelect={openSharedModelSelector}
        onAccessModeChange={() => undefined}
        onRollbackFromMessage={rollback}
        onRollbackForResend={rollbackForResend}
        onRetryFromMessage={() => undefined}
        onCopyAnswer={copyAnswer}
        onForkFromMessage={() => undefined}
        onApproveToolCall={() => undefined}
        onRejectToolCall={() => undefined}
        disableFork
        rollbackConfirmTitle={t('sharedRollbackConfirmTitle')}
        rollbackConfirmDescription={t('sharedRollbackConfirm')}
        readOnly={!operate}
        approvalReadOnly
        approvalReadOnlyMessage={t('sharedApprovalReadOnly')}
        restoredDraft={restoredDraft}
        onRestoredDraftConsumed={consumeRestoredDraft}
        bypassClientApiKeyCheck
        showTurnNavigation={false}
      />
    </div>
  )
}
