export type { Agent, AgentEvent, AgentMessage, AgentState, AgentTool, ThinkingLevel } from '@earendil-works/pi-agent-core'

export type {
  Api,
  AssistantMessage,
  ImageContent,
  Message,
  Model,
  StopReason,
  TextContent,
  ThinkingContent,
  ToolCall,
  ToolResultMessage,
  Usage,
  UserMessage,
} from '@earendil-works/pi-ai'

import type { Agent } from '@earendil-works/pi-agent-core'
import type { ImageContent, TextContent } from '@earendil-works/pi-ai'

export interface Attachment {
  id: string
  type: 'image' | 'document'
  fileName: string
  mimeType: string
  size: number
  content?: string
  assetUrl?: string
  extractedText?: string
  preview?: string
}

export type UserMessageWithAttachments = {
  role: 'user-with-attachments'
  content: string | (TextContent | ImageContent)[]
  timestamp: number
  attachments?: Attachment[]
}

export interface ArtifactMessage {
  role: 'artifact'
  action: 'create' | 'update' | 'delete'
  filename: string
  content?: string
  title?: string
  timestamp: string
}

declare module '@earendil-works/pi-agent-core' {
  interface CustomAgentMessages {
    'user-with-attachments': UserMessageWithAttachments
    artifact: ArtifactMessage
  }
}

export interface ChatSurfaceHandle {
  /** Pre-fill the composer with text (and optionally attachments). */
  setInput(text: string, attachments?: Attachment[]): void
  /** Enable/disable auto-scrolling to the bottom while messages stream in. */
  setAutoScroll(enabled: boolean): void
}

export type SurfaceEditorBridgeElement = HTMLElement & {
  value: string
  attachments: unknown[]
  contextReferences: unknown[]
  selectedCapabilities: unknown[]
  currentModel?: { id?: string; provider?: string; reasoning?: boolean }
  thinkingLevel?: string
  onInput?: (value: string) => void
  onSend?: (input: string, attachments: unknown[]) => void
  onFilesChange?: (files: unknown[]) => void
  onThinkingChange?: (level: string) => void
  requestUpdate?: () => void
  __quickforgePlanBaseOnSend?: (input: string, attachments: unknown[]) => void
  __quickforgePlanWrappedOnSend?: (input: string, attachments: unknown[]) => void
  __quickforgeAttachmentPasteGuard?: (event: ClipboardEvent) => void
  __quickforgeAttachmentDropGuard?: (event: DragEvent) => void
  __quickforgeLargePasteHandler?: (event: ClipboardEvent) => void
}

export interface ChatSurfaceProps {
  agent?: Agent
  enableAttachments?: boolean
  enableModelSelector?: boolean
  enableThinkingSelector?: boolean
  enableCompactionDivider?: boolean
  readOnly?: boolean
  chatPanelRevision?: number
  commandActionsEnabled?: boolean
  onApiKeyRequired?: (provider: string) => Promise<boolean>
  onBeforeSend?: () => void | Promise<void>
  persistRestoredSendDraft?: () => void
  onCostClick?: () => void
  onModelSelect?: () => void
  isReplyWaiting?: boolean
  onBeforeAbort?: () => void
}
