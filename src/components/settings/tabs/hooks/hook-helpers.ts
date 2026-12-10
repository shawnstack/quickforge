import { t } from '@/lib/i18n'
import {
  DEFAULT_HOOK_TIMEOUT_SECONDS,
  clampHookTimeoutSeconds,
  isValidHttpUrl,
  type HookAction,
  type HookConfig,
  type HookEvent,
  type HookWebhookHeader,
} from '@/lib/hooks-settings'

export type HookDraft = {
  name: string
  events: HookEvent[]
  actionType: 'command' | 'webhook'
  command: string
  url: string
  method: 'POST' | 'GET'
  headers: HookWebhookHeader[]
  bodyTemplate: string
  timeoutInput: string
  silentOnFailure: boolean
}

export type DraftErrors = {
  name?: boolean
  events?: boolean
  command?: boolean
  url?: boolean
}

export const EMPTY_DRAFT: HookDraft = {
  name: '',
  events: [],
  actionType: 'command',
  command: '',
  url: '',
  method: 'POST',
  headers: [],
  bodyTemplate: '',
  timeoutInput: String(DEFAULT_HOOK_TIMEOUT_SECONDS),
  silentOnFailure: false,
}

export const EXECUTIONS_PAGE_SIZE = 20

export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    cache: 'no-store',
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : undefined),
      ...init?.headers,
    },
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok) throw new Error(payload?.error || t('requestFailed'))
  return payload as T
}

export function createHookId() {
  const uuid = globalThis.crypto?.randomUUID?.()
  return `hook_${uuid ? uuid.slice(0, 8) : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`}`
}

export function draftFromHook(hook: HookConfig): HookDraft {
  const action = hook.action
  return {
    name: hook.name,
    events: [...hook.events],
    actionType: action.type,
    command: action.type === 'command' ? action.command : '',
    url: action.type === 'webhook' ? action.url : '',
    method: action.type === 'webhook' ? action.method : 'POST',
    headers: action.type === 'webhook' && action.headers ? action.headers.map((header) => ({ ...header })) : [],
    bodyTemplate: action.type === 'webhook' && action.bodyTemplate ? action.bodyTemplate : '',
    timeoutInput: String(hook.timeoutSeconds),
    silentOnFailure: hook.silentOnFailure,
  }
}

export function draftToHook(draft: HookDraft, id: string, enabled: boolean): HookConfig {
  const action: HookAction = draft.actionType === 'command'
    ? { type: 'command', command: draft.command.trim() }
    : {
      type: 'webhook',
      url: draft.url.trim(),
      method: draft.method,
      ...(draft.headers.some((header) => header.name.trim())
        ? { headers: draft.headers.filter((header) => header.name.trim()).map((header) => ({ name: header.name.trim(), value: header.value })) }
        : {}),
      ...(draft.bodyTemplate.trim() ? { bodyTemplate: draft.bodyTemplate } : {}),
    }
  return {
    id,
    name: draft.name.trim(),
    enabled,
    events: [...draft.events],
    action,
    timeoutSeconds: clampHookTimeoutSeconds(draft.timeoutInput),
    silentOnFailure: draft.silentOnFailure,
  }
}

export function validateDraft(draft: HookDraft): DraftErrors {
  const errors: DraftErrors = {}
  if (!draft.name.trim()) errors.name = true
  if (draft.events.length === 0) errors.events = true
  if (draft.actionType === 'command' && !draft.command.trim()) errors.command = true
  if (draft.actionType === 'webhook' && !isValidHttpUrl(draft.url.trim())) errors.url = true
  return errors
}

export function hookActionSummary(hook: HookConfig): string {
  return hook.action.type === 'command' ? hook.action.command : `${hook.action.method} ${hook.action.url}`
}

export function formatClockTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${hours}:${minutes}`
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return ''
  return `${(ms / 1000).toFixed(1)}s`
}
