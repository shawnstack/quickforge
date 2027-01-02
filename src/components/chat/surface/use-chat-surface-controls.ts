import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import { getAppStorage } from '@/storage'
import { showAlert } from '@/components/ui/confirm-dialog'
import { useMobileViewport } from '@/hooks/useMobileViewport'
import { registerAgentAccessMenuCloser } from '../panel-decoration/agent-access-menu'
import { positionAgentAccessMenu } from './ComposerAccessControls'
import { useComposerPlusMenu } from './ComposerPlusMenu'
import { createComposerStore, type ComposerStore } from './composer-store'
import { runSendMessage } from './chat-surface-agent'
import type { Agent, Attachment, SurfaceEditorBridgeElement, ThinkingLevel } from './ChatTypes'

type LeaseActionParams = {
  onTakeOverLease?: () => Promise<boolean> | boolean
  onRetryLease?: () => Promise<boolean> | boolean
}

/** Tracks pending states and guarded handlers for session write-lease actions. */
export function useSessionLeaseActions({ onTakeOverLease, onRetryLease }: LeaseActionParams) {
  const [leaseTakeOverPending, setLeaseTakeOverPending] = useState(false)
  const [leaseRetryPending, setLeaseRetryPending] = useState(false)

  const handleTakeOverLease = useCallback(() => {
    if (!onTakeOverLease || leaseTakeOverPending) return
    setLeaseTakeOverPending(true)
    void Promise.resolve(onTakeOverLease())
      .catch(() => false)
      .finally(() => setLeaseTakeOverPending(false))
  }, [leaseTakeOverPending, onTakeOverLease])

  const handleRetryLease = useCallback(() => {
    if (!onRetryLease || leaseRetryPending) return
    setLeaseRetryPending(true)
    void Promise.resolve(onRetryLease())
      .catch(() => false)
      .finally(() => setLeaseRetryPending(false))
  }, [leaseRetryPending, onRetryLease])

  return {
    leaseTakeOverPending,
    leaseRetryPending,
    handleTakeOverLease,
    handleRetryLease,
  }
}

/** Owns composer store bindings, attachment picker trigger state, and the optional "+" menu. */
export function useComposerStoreControls(
  enableComposerPlusMenu: boolean,
  onDismissComposerSuggestions?: () => void,
) {
  const [composerStore] = useState(createComposerStore)
  const applyEditorText = useCallback((text: string) => {
    composerStore.setText(String(text ?? ''))
  }, [composerStore])
  const applyEditorAttachments = useCallback((files: unknown[]) => {
    composerStore.setAttachments(Array.isArray(files) ? (files as Attachment[]) : [])
  }, [composerStore])
  const [openAttachmentPicker, setOpenAttachmentPicker] = useState<(() => void) | null>(null)
  const pickAttachment = useCallback((open: () => void) => setOpenAttachmentPicker(() => open), [])
  const plusMenu = useComposerPlusMenu(onDismissComposerSuggestions)
  const activePlusMenu = enableComposerPlusMenu ? plusMenu : null
  return {
    composerStore,
    applyEditorText,
    applyEditorAttachments,
    openAttachmentPicker,
    pickAttachment,
    activePlusMenu,
  }
}

export type AgentAccessMenuAnchor = { left: number; top: number; width: number; placement?: 'top' | 'bottom' }

export type AgentAccessMenuState = {
  triggerRef: RefObject<HTMLButtonElement | null>
  menuRef: RefObject<HTMLDivElement | null>
  open: boolean
  anchor: AgentAccessMenuAnchor | null
  close: () => void
  toggle: () => void
}

/** Manages agent access menu open state, anchor positioning, and global dismissal listeners. */
export function useAgentAccessMenu(
  showAgentAccessControl: boolean,
  onDismissComposerSuggestions?: () => void,
): AgentAccessMenuState {
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const [observedShowControl, setObservedShowControl] = useState(showAgentAccessControl)
  const [anchor, setAnchor] = useState<AgentAccessMenuAnchor | null>(null)
  const mobileViewport = useMobileViewport()
  const close = useCallback(() => setOpen(false), [])

  if (observedShowControl !== showAgentAccessControl) {
    setObservedShowControl(showAgentAccessControl)
    if (!showAgentAccessControl && open) setOpen(false)
  }

  useEffect(() => {
    registerAgentAccessMenuCloser(() => setOpen(false))
    return () => registerAgentAccessMenuCloser(null)
  }, [])

  useLayoutEffect(() => {
    if (!open || mobileViewport) return undefined
    const reposition = () => {
      const trigger = triggerRef.current
      if (!trigger) return
      const measured = menuRef.current?.offsetHeight ?? 0
      const rect = trigger.getBoundingClientRect()
      setAnchor(positionAgentAccessMenu(
        { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width },
        measured,
        { width: window.innerWidth, height: window.innerHeight },
      ))
    }
    reposition()
    window.addEventListener('resize', reposition, true)
    window.addEventListener('scroll', reposition, true)
    return () => {
      window.removeEventListener('resize', reposition, true)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open, mobileViewport])

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event: Event) => {
      const target = event.target as Node | null
      if (menuRef.current?.contains(target ?? null)) return
      if (triggerRef.current?.contains(target ?? null)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
    }
    if (!mobileViewport) {
      document.addEventListener('pointerdown', onPointerDown, true)
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      if (!mobileViewport) {
        document.removeEventListener('pointerdown', onPointerDown, true)
      }
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open, mobileViewport])

  const toggle = useCallback(() => {
    if (open) {
      setOpen(false)
      return
    }
    onDismissComposerSuggestions?.()
    setAnchor(null)
    setOpen(true)
  }, [onDismissComposerSuggestions, open])

  return {
    triggerRef,
    menuRef,
    open,
    anchor,
    close,
    toggle,
  }
}

type SurfaceSendMessageParams = {
  agent?: Agent
  composerStore: ComposerStore
  onApiKeyRequired?: (provider: string) => Promise<boolean>
  onBeforeSend?: () => void | Promise<void>
  persistRestoredSendDraft?: () => void
  applyEditorText: (text: string) => void
  applyEditorAttachments: (files: unknown[]) => void
  resumeTail: () => void
}

/** Builds the composer send handler wired to storage provider keys and alert reporting. */
export function useSurfaceSendMessage({
  agent,
  composerStore,
  onApiKeyRequired,
  onBeforeSend,
  persistRestoredSendDraft,
  applyEditorText,
  applyEditorAttachments,
  resumeTail,
}: SurfaceSendMessageParams) {
  return useCallback(
    async (input: string, attachments?: Attachment[]) => {
      if (!agent) throw new Error('No agent set on ChatSurface')
      const ranges = input === composerStore.getText() ? composerStore.getPastedFilePaths() : undefined
      await runSendMessage(input, attachments, {
        pastedFilePaths: ranges,
        getApiKey: (provider) => getAppStorage().providerKeys.get(provider),
        onApiKeyRequired,
        onBeforeSend,
        isStreaming: () => agent.state.isStreaming,
        getProvider: () => agent.state.model?.provider,
        clearEditor: () => {
          applyEditorText('')
          applyEditorAttachments([])
        },
        restoreEditor: (nextInput, nextAttachments) => {
          composerStore.setText(nextInput, ranges)
          applyEditorAttachments(nextAttachments ?? [])
          persistRestoredSendDraft?.()
        },
        enableAutoScroll: resumeTail,
        prompt: (message) => (typeof message === 'string' ? agent.prompt(message) : agent.prompt(message)),
        getErrorMessage: () => {
          const message = agent.state.errorMessage
          return typeof message === 'string' && message.trim() ? message.trim().replace(/[.。]+$/, '') : undefined
        },
        onError: (message) => {
          console.error(message)
          void showAlert(message)
        },
      })
    },
    [agent, composerStore, onApiKeyRequired, onBeforeSend, persistRestoredSendDraft, applyEditorText, applyEditorAttachments, resumeTail],
  )
}

type SurfaceEditorBridgeParams = {
  agent?: Agent
  composerDockRef: RefObject<HTMLDivElement | null>
  editorBridgeRef: MutableRefObject<SurfaceEditorBridgeElement | null>
  composerStore: ComposerStore
  applyEditorText: (text: string) => void
  applyEditorAttachments: (files: unknown[]) => void
  sendMessage: (input: string, attachments?: Attachment[]) => Promise<void>
}

/** Attaches the imperative DOM bridge on `.qf-message-editor` for host decorations and shortcuts. */
export function useSurfaceEditorBridge({
  agent,
  composerDockRef,
  editorBridgeRef,
  composerStore,
  applyEditorText,
  applyEditorAttachments,
  sendMessage,
}: SurfaceEditorBridgeParams): void {
  const sendMessageRef = useRef(sendMessage)

  useEffect(() => {
    sendMessageRef.current = sendMessage
  }, [sendMessage])

  useEffect(() => {
    const editorNode = composerDockRef.current?.querySelector<HTMLElement>('.qf-message-editor')
    if (!editorNode) return
    const bridge = editorNode as SurfaceEditorBridgeElement
    const agentState = agent?.state
    editorBridgeRef.current = bridge
    const define = <K extends string>(key: K, descriptor: Pick<PropertyDescriptor, 'get' | 'set'>) => {
      Object.defineProperty(bridge, key, { configurable: true, enumerable: true, ...descriptor })
    }
    define('value', {
      get: () => composerStore.getText(),
      set: (text: unknown) => applyEditorText(typeof text === 'string' ? text : ''),
    })
    define('pastedFilePaths', { get: () => composerStore.getPastedFilePaths() })
    define('attachments', {
      get: () => composerStore.getAttachments(),
      set: (files: unknown) => applyEditorAttachments(Array.isArray(files) ? files : []),
    })
    define('currentModel', {
      get: () => agentState?.model as SurfaceEditorBridgeElement['currentModel'],
      set: () => undefined,
    })
    define('thinkingLevel', {
      get: () => agentState?.thinkingLevel as string | undefined,
      set: (level: unknown) => {
        if (agentState && typeof level === 'string') agentState.thinkingLevel = level as ThinkingLevel
      },
    })
    bridge.contextReferences = []
    bridge.selectedCapabilities = []
    bridge.onInput = undefined
    bridge.onFilesChange = undefined
    bridge.onThinkingChange = undefined
    bridge.requestUpdate = () => undefined
    bridge.__quickforgePlanBaseOnSend = undefined
    bridge.__quickforgePlanWrappedOnSend = undefined
    bridge.onSend = (input: string, attachments: unknown[]) => {
      void sendMessageRef.current(input, attachments as Attachment[] | undefined)
    }
    return () => {
      if (editorBridgeRef.current === bridge) editorBridgeRef.current = null
    }
  }, [agent, applyEditorText, applyEditorAttachments, composerDockRef, composerStore, editorBridgeRef])
}
