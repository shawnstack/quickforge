import { useState } from 'react'
import { t } from '@/lib/i18n'
import {
  requestSystemNotificationPermission,
  setSystemNotificationsEnabled as persistSystemNotificationsEnabled,
  showTaskSystemNotification,
  type SystemNotificationPermission,
} from '@/lib/system-notifications'

type SystemNotificationSettingsParams = {
  markSaved: (message?: string) => void
  setSaved: (value: boolean) => void
  setError: (message: string) => void
}

/** 管理系统通知开关、权限请求与测试通知发送。 */
export function useSystemNotificationSettings({
  markSaved,
  setSaved,
  setError,
}: SystemNotificationSettingsParams) {
  const [systemNotificationsEnabled, setSystemNotificationsEnabled] = useState(false)
  const [systemNotificationPermission, setSystemNotificationPermission] = useState<SystemNotificationPermission>('unsupported')
  const [systemNotificationBusy, setSystemNotificationBusy] = useState(false)

  const updateSystemNotifications = async (checked: boolean) => {
    setSystemNotificationBusy(true)
    setSaved(false)
    setError('')
    try {
      if (!checked) {
        persistSystemNotificationsEnabled(false)
        setSystemNotificationsEnabled(false)
        markSaved(t('systemNotificationsDisabled'))
        return
      }

      persistSystemNotificationsEnabled(true)
      const permission = await requestSystemNotificationPermission()
      setSystemNotificationPermission(permission)
      setSystemNotificationsEnabled(permission === 'granted')
      if (permission === 'granted') {
        markSaved(t('systemNotificationsEnabled'))
      } else if (permission === 'denied') {
        setError(t('systemNotificationsDeniedHelp'))
      } else if (permission === 'unsupported') {
        setError(t('systemNotificationsUnsupported'))
      }
    } catch (err) {
      setSystemNotificationsEnabled(false)
      setError(err instanceof Error ? err.message : t('requestFailed'))
    } finally {
      setSystemNotificationBusy(false)
    }
  }

  const sendTestSystemNotification = async () => {
    setSystemNotificationBusy(true)
    setError('')
    try {
      const shown = await showTaskSystemNotification({
        key: `test:${Date.now()}`,
        title: t('systemNotificationTestTitle'),
        status: 'idle',
        force: true,
      })
      if (!shown) setError(t('systemNotificationTestFailed'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('systemNotificationTestFailed'))
    } finally {
      setSystemNotificationBusy(false)
    }
  }

  return {
    systemNotificationsEnabled,
    systemNotificationPermission,
    systemNotificationBusy,
    setSystemNotificationsEnabled,
    setSystemNotificationPermission,
    updateSystemNotifications,
    sendTestSystemNotification,
  }
}
