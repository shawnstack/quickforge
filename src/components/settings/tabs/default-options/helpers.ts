import type { ToolDisplayMode } from '@/lib/tool-display-settings'
import type { SystemNotificationPermission } from '@/lib/system-notifications'
import { t } from '@/lib/i18n'

export type TerminalShellProfile = {
  id: string
  name: string
  command: string
  builtin: boolean
  detected?: boolean
}

export type TerminalShellConfig = {
  terminalShell: string
  defaultProfileId: string
  profiles: TerminalShellProfile[]
}

export const TOOL_DISPLAY_MODE_OPTIONS: { value: ToolDisplayMode; label: () => string }[] = [
  { value: 'compact', label: () => t('toolDisplayCompact') },
  { value: 'detailed', label: () => t('toolDisplayDetailed') },
]

export const CUSTOM_SHELL_OPTION = '__custom__'

export function customProfileId() {
  return `custom_${globalThis.crypto?.randomUUID?.().slice(0, 8) || Date.now().toString(36)}`
}

export function profileNameFromCommand(command: string) {
  const normalized = command.trim()
  const executable = normalized.split(/[\\/]/).pop()?.replace(/^"|"$/g, '') || normalized
  if (/^bash(\.exe)?$/i.test(executable)) return 'Bash'
  if (/^zsh$/i.test(executable)) return 'Zsh'
  if (/^fish$/i.test(executable)) return 'Fish'
  if (/^cmd(\.exe)?$/i.test(executable)) return 'Command Prompt'
  if (/^powershell(\.exe)?$/i.test(executable)) return 'Windows PowerShell'
  if (/^pwsh(\.exe)?$/i.test(executable)) return 'PowerShell 7+'
  return executable || 'Custom Shell'
}

export function getLanguageOptions() {
  return [
    { value: 'zh', label: t('simplifiedChinese') },
    { value: 'en', label: t('english') },
  ]
}

export function getTerminalShellOptions(config: TerminalShellConfig) {
  return [
    ...config.profiles.map((profile) => ({ value: profile.id, label: profile.name })),
    { value: CUSTOM_SHELL_OPTION, label: t('terminalShellCustomOption') },
  ]
}

export function getSelectedTerminalShellProfileId(config: TerminalShellConfig) {
  const profiles = config.profiles
  if (profiles.some((profile) => profile.id === config.defaultProfileId)) {
    return config.defaultProfileId
  }
  return profiles[0]?.id || CUSTOM_SHELL_OPTION
}

export function getSystemNotificationStatusText(permission: SystemNotificationPermission) {
  if (permission === 'unsupported') return t('systemNotificationsUnsupported')
  if (permission === 'denied') return t('systemNotificationsPermissionDenied')
  if (permission === 'granted') return t('systemNotificationsPermissionGranted')
  return t('systemNotificationsPermissionPrompt')
}

/** 跨标签页尽力通知设置变更，失败时静默忽略。 */
export function broadcastSettingsChanged() {
  if (typeof BroadcastChannel === 'undefined') return
  try {
    const channel = new BroadcastChannel('quickforge-sync')
    channel.postMessage({
      type: 'settings-changed',
      sourceTabId: 'default-options-settings-tab',
      timestamp: Date.now(),
    })
    channel.close()
  } catch {
    return
  }
}
