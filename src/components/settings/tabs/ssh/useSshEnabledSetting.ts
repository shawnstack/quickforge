import { useEffect, useRef, useState } from 'react'
import { getAppStorage } from '@/storage'
import {
  getCachedSshSettings,
  loadSshSettings,
  normalizeSshSettings,
  saveSshSettings,
  useSshSettings,
  type SshSettings,
} from '@/lib/ssh-settings'
import { t } from '@/lib/i18n'

type UseSshEnabledSettingOptions = {
  onDisabled?: () => void
  onError: (message: string | null) => void
  onNotice: (message: string | null) => void
}

/** Manage the SSH enabled switch state with initial load race guard, serialized persistence, and rollback. */
export function useSshEnabledSetting({
  onDisabled,
  onError,
  onNotice,
}: UseSshEnabledSettingOptions) {
  const liveSettings = useSshSettings()
  const [sshEnabled, setSshEnabled] = useState(liveSettings.enabled)
  const mountedRef = useRef(true)
  const savingRef = useRef(false)
  const pendingRef = useRef<SshSettings | null>(null)
  const editedBeforeLoadRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!savingRef.current) {
      setSshEnabled(liveSettings.enabled)
    }
  }, [liveSettings.enabled])

  useEffect(() => {
    let storage: ReturnType<typeof getAppStorage>
    try {
      storage = getAppStorage()
    } catch {
      return
    }
    editedBeforeLoadRef.current = false
    void loadSshSettings(storage)
      .then((loaded) => {
        if (!mountedRef.current || editedBeforeLoadRef.current || savingRef.current) return
        setSshEnabled(loaded.enabled)
      })
      .catch(() => {
        void 0
      })
  }, [])

  const persistSshSettings = async (next: SshSettings) => {
    const normalized = normalizeSshSettings(next)
    if (savingRef.current) {
      pendingRef.current = normalized
      return
    }
    savingRef.current = true
    if (mountedRef.current) {
      onError(null)
    }
    try {
      const saved = await saveSshSettings(getAppStorage(), normalized)
      if (mountedRef.current && pendingRef.current === null) {
        setSshEnabled(saved.enabled)
        onNotice(saved.enabled ? t('sshSettingsEnabledSaved') : t('sshSettingsDisabledSaved'))
      }
    } catch (err) {
      if (mountedRef.current) {
        const persisted = getCachedSshSettings()
        setSshEnabled(persisted.enabled)
        onNotice(null)
        onError(err instanceof Error ? err.message : t('requestFailed'))
      }
    } finally {
      savingRef.current = false
      const queued = pendingRef.current
      if (queued) {
        pendingRef.current = null
        void persistSshSettings(queued)
      }
    }
  }

  const handleToggleEnabled = (nextEnabled: boolean) => {
    editedBeforeLoadRef.current = true
    setSshEnabled(nextEnabled)
    if (!nextEnabled) {
      onDisabled?.()
    }
    void persistSshSettings({ enabled: nextEnabled })
  }

  return {
    sshEnabled,
    handleToggleEnabled,
  }
}
