import { useCallback, useEffect, useRef } from 'react'
import { isDesktopApp } from '@/lib/desktop-app'
import type { initializePiStorage } from '@/lib/pi-chat'
import {
  loadUpdateCheckSettings,
  saveUpdateCheckSettings,
  shouldCheckAtStartup,
} from '@/lib/update-check-settings'
import { requestUpdateCheck } from '@/lib/update-check-poll'
import {
  clearUpdateError,
  confirmAndRunRuntimeUpdate,
  runRuntimeUpdate,
} from '@/lib/update-runner'
import { logger } from '@/lib/logger'
import { useUpdateCheckStore } from '@/stores/update-check-store'
import type { UpdateActionState, UpdateCheckResult } from '@/stores/update-check-store'

type PiStorage = Awaited<ReturnType<typeof initializePiStorage>>

type UpdateCheckInfo = {
  result: UpdateCheckResult
  action: UpdateActionState
  dismissUpdate: () => void
  startUpdate: () => Promise<boolean>
  retryUpdate: () => Promise<boolean>
  clearUpdateError: () => void
}

/** 驱动启动期自动检查更新，并向外层壳层暴露共享更新状态与操作。 */
export function useUpdateCheck(
  storageRef: React.MutableRefObject<PiStorage | null>,
  ready: boolean,
): UpdateCheckInfo {
  const result = useUpdateCheckStore((s) => s.result)
  const action = useUpdateCheckStore((s) => s.action)
  const setResult = useUpdateCheckStore((s) => s.setResult)
  const nextCheckSeq = useUpdateCheckStore((s) => s.nextCheckSeq)
  const commitCheckResult = useUpdateCheckStore((s) => s.commitCheckResult)
  const startedRef = useRef(false)

  useEffect(() => {
    if (!ready || startedRef.current) return
    if (isDesktopApp()) return
    const storage = storageRef.current
    if (!storage) return
    startedRef.current = true

    void (async () => {
      let settings
      try {
        settings = await loadUpdateCheckSettings(storage)
      } catch (error) {
        logger.error('Failed to load update-check settings:', error)
        return
      }
      if (!shouldCheckAtStartup(settings)) return

      const seq = nextCheckSeq()
      commitCheckResult(seq, (prev) => ({ ...prev, status: 'checking' }))
      try {
        const outcome = await requestUpdateCheck()
        if (outcome.kind !== 'ok') {
          commitCheckResult(seq, (prev) => ({ ...prev, status: 'error' }))
          return
        }
        const payload = outcome.payload
        const hasNewerVersion = payload.updateAvailable === true
        const updateAvailable = hasNewerVersion && payload.latestVersion !== settings.ignoredVersion
        try {
          await saveUpdateCheckSettings(storage, {
            ...settings,
            lastCheckAt: new Date().toISOString(),
          })
        } catch (error) {
          logger.error('Failed to persist last update-check time:', error)
        }
        commitCheckResult(seq, {
          status: 'done',
          currentVersion: payload.currentVersion,
          latestVersion: payload.latestVersion,
          updateAvailable,
          hasNewerVersion,
          localVersionIsNewer: payload.localVersionIsNewer,
          installCommand: payload.installCommand,
          releaseUrl: payload.releaseUrl,
        })
      } catch (error) {
        logger.error('Startup update check failed:', error)
        commitCheckResult(seq, (prev) => ({ ...prev, status: 'error' }))
      }
    })()
  }, [ready, storageRef, nextCheckSeq, commitCheckResult])

  const dismissUpdate = useCallback(() => {
    const storage = storageRef.current
    const latestVersion = result.latestVersion
    if (!storage || !latestVersion) return
    setResult((prev) => ({ ...prev, updateAvailable: false }))
    void (async () => {
      try {
        const settings = await loadUpdateCheckSettings(storage)
        await saveUpdateCheckSettings(storage, {
          ...settings,
          ignoredVersion: latestVersion,
        })
      } catch (error) {
        logger.error('Failed to persist ignored update version:', error)
      }
    })()
  }, [result.latestVersion, storageRef, setResult])

  const startUpdate = useCallback(() => confirmAndRunRuntimeUpdate(), [])
  const retryUpdate = useCallback(() => runRuntimeUpdate(), [])

  return {
    result,
    action,
    dismissUpdate,
    startUpdate,
    retryUpdate,
    clearUpdateError,
  }
}
