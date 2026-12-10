import { useRef, useState } from 'react'
import { t } from '@/lib/i18n'
import { showConfirm } from '@/components/ui/confirm-dialog'
import {
  CUSTOM_SHELL_OPTION,
  customProfileId,
  profileNameFromCommand,
  type TerminalShellConfig,
} from './helpers'

type TerminalShellSettingsParams = {
  markSaved: (message?: string) => void
  setError: (message: string) => void
}

/** 管理默认终端 Shell 配置的读取、切换以及自定义配置增删。 */
export function useTerminalShellSettings({ markSaved, setError }: TerminalShellSettingsParams) {
  const [terminalShellConfig, setTerminalShellConfig] = useState<TerminalShellConfig>({
    terminalShell: 'auto',
    defaultProfileId: 'auto',
    profiles: [],
  })
  const [customShellCommand, setCustomShellCommand] = useState('')
  const [customShellEditorOpen, setCustomShellEditorOpen] = useState(false)
  const terminalShellConfigRef = useRef(terminalShellConfig)

  const loadTerminalShell = async () => {
    try {
      const response = await fetch('/api/system/terminal-shell', { cache: 'no-store' })
      const payload = await response.json().catch(() => null)
      if (!response.ok) throw new Error(payload?.error || t('requestFailed'))
      const config = {
        terminalShell: payload?.terminalShell || 'auto',
        defaultProfileId: payload?.defaultProfileId || 'auto',
        profiles: Array.isArray(payload?.profiles) ? payload.profiles : [],
      }
      setTerminalShellConfig(config)
      terminalShellConfigRef.current = config
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    }
  }

  const customShellProfiles = () => {
    return terminalShellConfigRef.current.profiles.filter((profile) => !profile.builtin)
  }

  const saveTerminalShellConfig = async (
    defaultProfileId: string,
    customProfiles = customShellProfiles(),
    message = t('terminalShellSaved'),
  ) => {
    try {
      const response = await fetch('/api/system/terminal-shell', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultProfileId, profiles: customProfiles }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) throw new Error(payload?.error || t('requestFailed'))
      setTerminalShellConfig(payload as TerminalShellConfig)
      terminalShellConfigRef.current = payload as TerminalShellConfig
      markSaved(message)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    }
  }

  const updateTerminalShellSelection = (value: string) => {
    if (value === CUSTOM_SHELL_OPTION) {
      setCustomShellEditorOpen(true)
      return
    }

    setCustomShellEditorOpen(false)
    void saveTerminalShellConfig(value)
  }

  const addCustomTerminalShell = async () => {
    const command = customShellCommand.trim()
    if (!command) {
      setError(t('terminalShellProfileRequired'))
      return
    }

    const profile = { id: customProfileId(), name: profileNameFromCommand(command), command, builtin: false }
    const profiles = [
      ...customShellProfiles(),
      profile,
    ]
    setCustomShellCommand('')
    setCustomShellEditorOpen(false)
    await saveTerminalShellConfig(profile.id, profiles, t('terminalShellProfilesSaved'))
  }

  const deleteCustomTerminalShell = async (profileId: string) => {
    const profile = terminalShellConfigRef.current.profiles.find((item) => item.id === profileId)
    if (!profile || profile.builtin) return
    const confirmed = await showConfirm({
      description: t('terminalShellDeleteConfirm', { name: profile.name }),
      confirmLabel: t('confirmDelete'),
      cancelLabel: t('cancel'),
      variant: 'destructive',
    })
    if (!confirmed) return
    const profiles = customShellProfiles().filter((item) => item.id !== profileId)
    const defaultProfileId = terminalShellConfigRef.current.defaultProfileId === profileId
      ? 'auto'
      : terminalShellConfigRef.current.defaultProfileId
    await saveTerminalShellConfig(defaultProfileId, profiles, t('terminalShellProfilesSaved'))
  }

  return {
    terminalShellConfig,
    customShellCommand,
    customShellEditorOpen,
    setCustomShellCommand,
    loadTerminalShell,
    updateTerminalShellSelection,
    addCustomTerminalShell,
    deleteCustomTerminalShell,
  }
}
