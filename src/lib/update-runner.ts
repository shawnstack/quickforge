import { showConfirm, type ConfirmSecondaryAction } from '@/components/ui/confirm-dialog'
import { t } from '@/lib/i18n'
import {
  INITIAL_UPDATE_ACTION_STATE,
  type UpdateActionPhase,
  useUpdateCheckStore,
} from '@/stores/update-check-store'

const UPDATE_TIMEOUT_MS = 180_000
const POLL_INTERVAL_MS = 1000
const RELOAD_DELAY_MS = 300

type UpdateStartPayload = {
  currentVersion?: string
  latestVersion?: string
  updateAvailable?: boolean
  localVersionIsNewer?: boolean
  installCommand?: string
  releaseUrl?: string
  updateStarted?: boolean
  updated?: boolean
  updaterPid?: number
  logFile?: string
  bootId?: string
  error?: string
  code?: string
}

type ServiceHealthPayload = {
  ok?: boolean
  bootId?: string
}

export type RuntimeUpdateDeps = {
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  reload?: () => void
  confirmImpl?: typeof showConfirm
  timeoutMs?: number
  pollIntervalMs?: number
  reloadDelayMs?: number
}

let activeUpdatePromise: Promise<boolean> | null = null
let confirmDialogOpen = false

function defaultSleep(ms: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, ms))
}

function defaultReload() {
  window.location.reload()
}

/** 翻译系统管理类接口（更新/重启）的鉴权或错误返回。 */
export function translateSystemActionError(
  payload: { error?: string; code?: string } | null,
  fallback: string,
): string {
  if (payload?.code === 'system_restart_requires_auth') return t('systemRestartRequiresAuth')
  if (payload?.code === 'system_update_requires_auth') return t('systemUpdateRequiresAuth')
  return payload?.error || fallback
}

/** 判断更新动作是否处于进行中，用于统一锁定两端触发入口。 */
export function isUpdateInProgress(phase: UpdateActionPhase): boolean {
  return phase === 'updating' || phase === 'restarting'
}

/** 仅在错误态下清除更新报错，避免误清空进行中的状态。 */
export function clearUpdateError(): void {
  const { action, resetAction } = useUpdateCheckStore.getState()
  if (action.phase === 'error') resetAction()
}

/** 清理已结束（idle/completed/error）的残留提示，供重新检查更新时避免旧文案遮挡新结果。 */
export function clearSettledUpdateNotice(): void {
  const { action, resetAction } = useUpdateCheckStore.getState()
  if (action.phase === 'idle' || action.phase === 'completed' || action.phase === 'error') resetAction()
}

/** 仅供测试清理模块内并发防重入锁。 */
export function resetUpdateRunnerForTest(): void {
  activeUpdatePromise = null
  confirmDialogOpen = false
}

async function pollUntilUpdated(
  previousBootId: string | undefined,
  logFile: string | undefined,
  deps: Required<Pick<RuntimeUpdateDeps, 'fetchImpl' | 'sleep' | 'now' | 'reload' | 'timeoutMs' | 'pollIntervalMs' | 'reloadDelayMs'>>,
): Promise<void> {
  const started = deps.now()

  while (deps.now() - started < deps.timeoutMs) {
    await deps.sleep(deps.pollIntervalMs)
    try {
      const response = await deps.fetchImpl(`/api/health?updatePoll=${deps.now()}`, { cache: 'no-store' })
      const payload = (await response.json().catch(() => null)) as ServiceHealthPayload | null
      if (response.ok && payload?.ok && payload.bootId && payload.bootId !== previousBootId) {
        useUpdateCheckStore.getState().setAction({
          phase: 'completed',
          message: t('updateRestarted'),
          logFile,
        })
        await deps.sleep(deps.reloadDelayMs)
        deps.reload()
        return
      }
    } catch {
      continue
    }
  }

  throw new Error(t('updateRestartTimeout'))
}

/** 执行 npm 运行时更新并轮询重启，全局单飞防止重复触发。 */
export function runRuntimeUpdate(deps: RuntimeUpdateDeps = {}): Promise<boolean> {
  if (activeUpdatePromise) return activeUpdatePromise

  const resolved = {
    fetchImpl: deps.fetchImpl ?? globalThis.fetch.bind(globalThis),
    sleep: deps.sleep ?? defaultSleep,
    now: deps.now ?? (() => Date.now()),
    reload: deps.reload ?? defaultReload,
    timeoutMs: deps.timeoutMs ?? UPDATE_TIMEOUT_MS,
    pollIntervalMs: deps.pollIntervalMs ?? POLL_INTERVAL_MS,
    reloadDelayMs: deps.reloadDelayMs ?? RELOAD_DELAY_MS,
  }

  const promise = (async () => {
    const store = useUpdateCheckStore.getState()
    store.setAction({
      phase: 'updating',
      message: t('updatingQuickForge'),
    })

    let latestLogFile: string | undefined

    try {
      const response = await resolved.fetchImpl('/api/system/update', {
        method: 'POST',
        headers: { 'x-quickforge-action': 'update' },
      })
      const payload = (await response.json().catch(() => null)) as UpdateStartPayload | null
      if (!response.ok || !payload || typeof payload !== 'object') {
        throw new Error(translateSystemActionError(payload, t('updateFailed')))
      }

      latestLogFile = payload?.logFile

      const resultStore = useUpdateCheckStore.getState()
      const resultSeq = resultStore.nextCheckSeq()
      resultStore.commitCheckResult(resultSeq, (prev) => ({
        ...prev,
        status: 'done',
        currentVersion: payload?.currentVersion ?? prev.currentVersion,
        latestVersion: payload?.latestVersion ?? prev.latestVersion,
        installCommand: payload?.installCommand ?? prev.installCommand,
        releaseUrl: payload?.releaseUrl ?? prev.releaseUrl,
        localVersionIsNewer: payload?.localVersionIsNewer ?? prev.localVersionIsNewer,
        hasNewerVersion: payload?.updateStarted ? true : (payload?.updated ? false : payload?.updateAvailable ?? prev.hasNewerVersion),
        updateAvailable: payload?.updateStarted ? prev.updateAvailable : (payload?.updated ? false : Boolean(payload?.updateAvailable)),
      }))

      if (payload?.updateStarted) {
        const logHint = payload.logFile ? ` ${t('updateLogFile', { path: payload.logFile })}` : ''
        useUpdateCheckStore.getState().setAction({
          phase: 'restarting',
          message: `${t('updateStarted')}${logHint}`,
          logFile: payload.logFile,
        })
        await pollUntilUpdated(payload.bootId, payload.logFile, resolved)
        return true
      }

      if (payload?.updated) {
        useUpdateCheckStore.getState().setAction({
          phase: 'completed',
          message: t('updateCompleted'),
          logFile: payload.logFile,
        })
        return true
      }

      const fallbackVersion = payload?.currentVersion || useUpdateCheckStore.getState().result.currentVersion || '-'
      useUpdateCheckStore.getState().setAction({
        ...INITIAL_UPDATE_ACTION_STATE,
        message: t('alreadyLatestVersion', { version: fallbackVersion }),
      })
      return true
    } catch (err) {
      useUpdateCheckStore.getState().setAction({
        phase: 'error',
        error: err instanceof TypeError && /failed to fetch|networkerror|load failed/i.test(err.message)
          ? t('updateConnectionLost')
          : err instanceof Error ? err.message : t('updateFailed'),
        logFile: latestLogFile,
      })
      return false
    } finally {
      activeUpdatePromise = null
    }
  })()

  activeUpdatePromise = promise
  return promise
}

export type UpdateConfirmSecondaryHandlers = {
  onDismiss?: () => void
  onOpenDetails?: () => void
  onClearError?: () => void
}

/** 弹出统一确认框后执行运行时更新，外层侧栏与关于页共用。 */
export async function confirmAndRunRuntimeUpdate(
  options: RuntimeUpdateDeps & UpdateConfirmSecondaryHandlers & {
    currentVersion?: string
    latestVersion?: string
  } = {},
): Promise<boolean> {
  const { result, action } = useUpdateCheckStore.getState()
  if (activeUpdatePromise || isUpdateInProgress(action.phase) || confirmDialogOpen) {
    return activeUpdatePromise ?? false
  }

  const currentVersion = options.currentVersion ?? result.currentVersion
  const latestVersion = options.latestVersion ?? result.latestVersion
  const confirmImpl = options.confirmImpl ?? showConfirm
  const isError = action.phase === 'error'
  const versionBadge = currentVersion && latestVersion ? `${currentVersion} → ${latestVersion}` : undefined

  const secondaryActions: ConfirmSecondaryAction[] = []
  if (isError) {
    if (options.onOpenDetails) secondaryActions.push({ label: t('viewDetails'), onClick: options.onOpenDetails })
    if (options.onClearError) secondaryActions.push({ label: t('dismissUpdateError'), onClick: options.onClearError })
  } else {
    if (options.onDismiss) secondaryActions.push({ label: t('updateLater'), onClick: options.onDismiss })
    if (options.onOpenDetails) secondaryActions.push({ label: t('viewDetails'), onClick: options.onOpenDetails })
  }

  confirmDialogOpen = true
  let confirmed: boolean
  try {
    confirmed = await confirmImpl({
      title: isError
        ? t('updateFailedShort')
        : latestVersion ? t('updateConfirmTitle', { version: latestVersion }) : t('updateRuntimeNow'),
      badge: versionBadge,
      description: isError
        ? t('updateFailedRetryHint')
        : currentVersion
          ? t('updateConfirmWithVersion', { current: currentVersion })
          : t('updateConfirm'),
      detailAlert: isError ? action.error || t('updateFailed') : undefined,
      confirmLabel: isError ? t('retry') : t('updateRuntimeNow'),
      cancelLabel: t('cancel'),
      ...(secondaryActions.length > 0 ? { secondaryActions } : {}),
    })
  } finally {
    confirmDialogOpen = false
  }

  if (!confirmed) return false
  return runRuntimeUpdate(options)
}
