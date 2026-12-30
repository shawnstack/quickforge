import { useCallback, useEffect, useRef } from 'react'
import { isDesktopApp } from '@/lib/desktop-app'
import { t } from '@/lib/i18n'
import { logger } from '@/lib/logger'
import { requestUpdateCheck } from '@/lib/update-check-poll'
import {
  loadUpdateCheckSettings,
  saveUpdateCheckSettings,
  shouldCheckAtStartup,
} from '@/lib/update-check-settings'
import {
  clearSettledUpdateNotice,
  clearUpdateError,
  confirmAndRunRuntimeUpdate,
  isUpdateInProgress,
  type UpdateConfirmSecondaryHandlers,
} from '@/lib/update-runner'
import type { AppStorage } from '@/storage'
import { useUpdateCheckStore } from '@/stores/update-check-store'

/** 手动和启动检查共用结果提交路径；只有手动检查强制刷新服务端快照并展示错误。 */
export async function checkRuntimeUpdates(storage: AppStorage, source: 'startup' | 'manual') {
  const store = useUpdateCheckStore.getState()
  if (isDesktopApp() || isUpdateInProgress(store.action.phase)) return
  const manual = source === 'manual'
  if (!manual && (store.result.status !== 'idle' || store.action.phase !== 'idle')) return
  if (manual) clearSettledUpdateNotice()
  const seq = store.nextCheckSeq()
  store.commitCheckResult(seq, (prev) => ({ ...prev, status: 'checking', checkError: undefined }))
  const outcome = await requestUpdateCheck({ force: manual })
  if (useUpdateCheckStore.getState().checkSeq !== seq) return
  if (outcome.kind === 'error') {
    store.commitCheckResult(seq, (prev) => ({
      ...prev,
      status: 'error',
      checkError: manual ? outcome.message || t('updateCheckFailed') : undefined,
    }))
    return
  }

  const { payload } = outcome
  const checkedAt = new Date().toISOString()
  const hasNewerVersion = payload.updateAvailable === true
  let ignoredVersion: string | null = null
  try {
    ignoredVersion = (await loadUpdateCheckSettings(storage)).ignoredVersion
  } catch (error) {
    logger.error('Failed to load ignored update version:', error)
  }
  const committed = store.commitCheckResult(seq, (prev) => ({
    status: 'done',
    checkedAt,
    currentVersion: payload.currentVersion || payload.version,
    latestVersion: payload.latestVersion,
    hasNewerVersion,
    updateAvailable: hasNewerVersion && payload.latestVersion !== ignoredVersion
      && !(prev.latestVersion === payload.latestVersion && prev.hasNewerVersion && !prev.updateAvailable),
    localVersionIsNewer: payload.localVersionIsNewer,
    installCommand: payload.installCommand,
    releaseUrl: payload.releaseUrl,
  }))
  if (!committed) return
  try {
    await saveUpdateCheckSettings(storage, { lastCheckAt: checkedAt })
  } catch (error) {
    logger.error('Failed to persist last update-check time:', error)
  }
  if (useUpdateCheckStore.getState().checkSeq === seq) return payload
}

/** 侧栏、关于页和失败重试共用可用性判断、版本参数与确认入口。 */
export function useUpdateActions(fallbackVersion?: string) {
  const result = useUpdateCheckStore((s) => s.result)
  const action = useUpdateCheckStore((s) => s.action)
  const updating = isUpdateInProgress(action.phase)
  const checking = result.status === 'checking'
  const hasNewerVersion = result.hasNewerVersion ?? result.updateAvailable
  const canUpdate = !isDesktopApp() && (hasNewerVersion || action.phase === 'error') && !checking && !updating && action.phase !== 'completed'
  const startUpdate = useCallback(async (handlers?: UpdateConfirmSecondaryHandlers) => {
    if (!canUpdate) return false
    const base = {
      currentVersion: result.currentVersion || fallbackVersion,
      latestVersion: result.latestVersion,
    }
    return confirmAndRunRuntimeUpdate(handlers ? { ...base, ...handlers } : base)
  }, [canUpdate, result.currentVersion, result.latestVersion, fallbackVersion])
  return { result, action, checking, updating, hasNewerVersion, canUpdate, startUpdate }
}

/** 启动期按频率静默检查，忽略指定版本只隐藏侧栏提示。 */
export function useUpdateCheck(storageRef: React.MutableRefObject<AppStorage | null>, ready: boolean) {
  const { result, action, startUpdate } = useUpdateActions()
  const startedRef = useRef(false)

  useEffect(() => {
    if (!ready || startedRef.current || isDesktopApp()) return
    const storage = storageRef.current
    if (!storage) return
    startedRef.current = true
    void loadUpdateCheckSettings(storage).then(async (settings) => {
      if (shouldCheckAtStartup(settings)) await checkRuntimeUpdates(storage, 'startup')
    }).catch((error) => logger.error('Startup update check failed:', error))
  }, [ready, storageRef])

  const dismissUpdate = useCallback(() => {
    const storage = storageRef.current
    const latestVersion = result.latestVersion
    if (!storage || !latestVersion) return
    useUpdateCheckStore.getState().setResult((prev) => (
      prev.latestVersion === latestVersion ? { ...prev, updateAvailable: false } : prev
    ))
    void saveUpdateCheckSettings(storage, { ignoredVersion: latestVersion })
      .catch((error) => logger.error('Failed to persist ignored update version:', error))
  }, [result.latestVersion, storageRef])

  return { result, action, dismissUpdate, startUpdate, clearUpdateError }
}
