import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { isDesktopApp } from '@/lib/desktop-app'
import { getAppStorage } from '@/storage'
import { getDateLocale, t } from '@/lib/i18n'
import { showConfirm } from '@/components/ui/confirm-dialog'
import {
  DEFAULT_UPDATE_CHECK_SETTINGS,
  loadUpdateCheckSettings,
  saveUpdateCheckSettings,
  type UpdateCheckFrequency,
} from '@/lib/update-check-settings'
import { checkRuntimeUpdates, useUpdateActions } from '@/hooks/useUpdateCheck'
import { translateSystemActionError } from '@/lib/update-runner'
import { InfoTip } from '@/components/ui/info-tip'
import { SettingsSwitch } from '@/components/settings/tabs/shared'
import { useDesktopAutostart } from '@/hooks/useDesktopAutostart'

type AboutInfo = {
  name: string
  version: string
  repositoryUrl: string
  homepage?: string
  bugsUrl?: string
}

type ServiceStatus = {
  ok: boolean
  bootId: string
  restartSupported?: boolean
  restartUnsupportedReason?: string | null
  isLocalRequest?: boolean
}

const RESTART_TIMEOUT_MS = 30_000
const POLL_INTERVAL_MS = 1000
const QUICKFORGE_RELEASES_URL = 'https://github.com/shawnstack/quickforge/releases/latest'

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

const FREQUENCY_OPTIONS: { value: UpdateCheckFrequency; label: () => string }[] = [
  { value: 'startup', label: () => t('frequencyStartup') },
  { value: 'daily', label: () => t('frequencyDaily') },
  { value: 'weekly', label: () => t('frequencyWeekly') },
  { value: 'off', label: () => t('frequencyOff') },
]

/** 关于设置页：展示项目信息、开机自启、自动检查频率，并与外层共享更新状态和执行器。 */
export function AboutSettingsTab({ active }: { active?: boolean } = {}) {
  const [about, setAbout] = useState<AboutInfo | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [restarting, setRestarting] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [frequency, setFrequency] = useState<UpdateCheckFrequency>(DEFAULT_UPDATE_CHECK_SETTINGS.frequency)
  const [lastCheckAt, setLastCheckAt] = useState<string | null>(null)
  const [serviceStatus, setServiceStatus] = useState<ServiceStatus | undefined>(undefined)
  const autostart = useDesktopAutostart({ active })

  const {
    result: updateResult,
    action: updateAction,
    checking,
    updating,
    canUpdate,
    hasNewerVersion,
    startUpdate,
  } = useUpdateActions(about?.version)

  const loadServiceStatus = async () => {
    const response = await fetch('/api/health', { cache: 'no-store' })
    const payload = await response.json().catch(() => null)
    if (!response.ok) throw new Error(payload?.error || t('requestFailed'))
    return payload as ServiceStatus
  }

  useEffect(() => {
    if (active === false) return
    let cancelled = false
    void (async () => {
      setLoading(true)
      setError('')
      try {
        const response = await fetch('/api/system/about', { cache: 'no-store' })
        const payload = await response.json().catch(() => null)
        if (!response.ok) throw new Error(payload?.error || t('requestFailed'))
        if (cancelled) return
        setAbout(payload as AboutInfo)
        try {
          const [settings, status] = await Promise.all([
            loadUpdateCheckSettings(getAppStorage()),
            loadServiceStatus(),
          ])
          if (cancelled) return
          setFrequency(settings.frequency)
          setLastCheckAt(settings.lastCheckAt)
          setServiceStatus(status)
        } catch {
          return
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : t('requestFailed'))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [active])

  const checkUpdate = async () => {
    if (checking || updating) return

    if (isDesktopApp()) {
      window.open(QUICKFORGE_RELEASES_URL, '_blank', 'noopener,noreferrer')
      setMessage(t('desktopUpdateHint'))
      setError('')
      return
    }

    setMessage('')
    setError('')
    const payload = await checkRuntimeUpdates(getAppStorage(), 'manual')
    if (payload?.name && payload.version && payload.repositoryUrl) {
      setAbout({
        name: payload.name,
        version: payload.version,
        repositoryUrl: payload.repositoryUrl,
        homepage: payload.homepage,
        bugsUrl: payload.bugsUrl,
      })
    }
  }

  const pollUntilRestarted = async (previousBootId?: string) => {
    const started = Date.now()

    while (Date.now() - started < RESTART_TIMEOUT_MS) {
      await sleep(POLL_INTERVAL_MS)
      try {
        const response = await fetch(`/api/health?restartPoll=${Date.now()}`, { cache: 'no-store' })
        const payload = await response.json().catch(() => null) as ServiceStatus | null
        if (response.ok && payload?.ok && payload.bootId && payload.bootId !== previousBootId) {
          setMessage(t('backendRestarted'))
          window.setTimeout(() => window.location.reload(), 300)
          return
        }
      } catch {
        continue
      }
    }

    throw new Error(t('backendRestartTimeout'))
  }

  const restartService = async () => {
    if (!serviceStatus || restarting) return
    const confirmed = await showConfirm({
      description: t('restartBackendConfirm'),
      confirmLabel: t('restartBackendService'),
      cancelLabel: t('cancel'),
    })
    if (!confirmed) return

    setRestarting(true)
    setMessage(t('backendRestarting'))
    setError('')

    const previousBootId = serviceStatus.bootId

    try {
      const response = await fetch('/api/system/restart', {
        method: 'POST',
        headers: { 'x-quickforge-action': 'restart' },
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) throw new Error(translateSystemActionError(payload, t('backendRestartFailed')))
      await pollUntilRestarted(previousBootId)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('backendRestartFailed'))
      setMessage('')
      setRestarting(false)
    }
  }

  const updateQuickForge = () => {
    setMessage('')
    setError('')
    void startUpdate()
  }

  const selectFrequency = async (next: UpdateCheckFrequency) => {
    if (frequency === next) return
    setFrequency(next)
    try {
      await saveUpdateCheckSettings(getAppStorage(), { frequency: next })
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    }
  }

  const renderFrequencyOption = (option: { value: UpdateCheckFrequency; label: () => string }) => {
    const selected = frequency === option.value
    return (
      <button
        key={option.value}
        type="button"
        className={`quickforge-settings-segmented-option${selected ? ' quickforge-settings-segmented-option-active' : ''}`}
        aria-pressed={selected ? 'true' : 'false'}
        onClick={() => void selectFrequency(option.value)}
      >
        {option.label()}
      </button>
    )
  }

  const infoRows = () => {
    if (!about) return null

    return (
      <>
        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('packageName')}
              <InfoTip label={t('packageNameDescription')} />
            </div>
          </div>
          <div className="quickforge-settings-row-control quickforge-settings-readonly-value">{about.name}</div>
        </div>
        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('currentVersion')}
              <InfoTip label={t('currentVersionDescription')} />
            </div>
          </div>
          <div className="quickforge-settings-row-control quickforge-settings-readonly-value">{about.version}</div>
        </div>
        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('github')}
              <InfoTip label={t('githubDescription')} />
            </div>
          </div>
          <div className="quickforge-settings-row-control quickforge-settings-row-control-wide quickforge-settings-readonly-value">
            <a className="quickforge-settings-link" href={about.repositoryUrl} target="_blank" rel="noreferrer">
              {about.repositoryUrl}
            </a>
          </div>
        </div>
      </>
    )
  }

  const updateStatus = () => {
    if (updateAction.phase === 'error') return updateAction.error || t('updateFailed')
    if (updateAction.phase === 'restarting') return t('updateStarted')
    if (updating) return t('updateAutoReloadHint')
    if (updateAction.message) return updateAction.message
    if (updateResult.status !== 'done') return updateResult.checkError
    const current = updateResult.currentVersion || about?.version || '-'
    const latest = updateResult.latestVersion || '-'
    if (hasNewerVersion) return t('updateAvailableMessage', { current, latest })
    if (updateResult.localVersionIsNewer) return t('localVersionNewerMessage', { current, latest })
    return t('alreadyLatestVersion', { version: current })
  }

  const restartSection = () => {
    const unsupportedReason = serviceStatus?.restartUnsupportedReason || t('backendRestartUnsupported')
    const restartDisabled = restarting || updating || !serviceStatus?.restartSupported

    return (
      <section className="quickforge-settings-section" aria-label={t('restartBackendService')}>
        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('restartBackendService')}
              <InfoTip label={t('restartBackendServiceDescription')} />
            </div>
            {serviceStatus?.restartSupported ? null : (
              <div className="quickforge-settings-row-description">{unsupportedReason}</div>
            )}
          </div>
          <div className="quickforge-settings-row-control quickforge-settings-row-control-wide">
            <button
              className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-danger-subtle"
              type="button"
              disabled={restartDisabled}
              onClick={() => void restartService()}
            >
              {restarting ? t('backendRestarting') : t('restartBackendService')}
            </button>
          </div>
        </div>
      </section>
    )
  }

  if (loading) {
    return <div className="text-sm text-muted-foreground">{t('loading')}</div>
  }

  const desktopApp = isDesktopApp()
  const checkedAt = updateResult.checkedAt ?? lastCheckAt
  const updateMessage = desktopApp ? undefined : updateStatus()
  const updateFailed = updateAction.phase === 'error' || Boolean(updateResult.checkError)
  const updateLabel = updateAction.phase === 'restarting' ? t('updateRestartingShort')
    : updating ? t('updatingQuickForge') : updateAction.phase === 'error' ? t('retry') : t('updateRuntimeNow')

  return (
    <div className="quickforge-settings-stack">
      <section className="quickforge-settings-section" aria-label={t('projectInfo')}>
        {infoRows()}
      </section>

      {desktopApp ? (
        <section
          className="quickforge-settings-section"
          aria-label={t('launchAtStartup')}
          aria-busy={autostart.loading || autostart.saving}
        >
          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">
                {t('launchAtStartup')}
                <InfoTip label={t('launchAtStartupDescription')} />
              </div>
              {!autostart.loading && !autostart.state.supported ? (
                <div className="quickforge-settings-row-description">{t('launchAtStartupUnsupported')}</div>
              ) : null}
            </div>
            {autostart.loading || autostart.state.supported ? (
              <div className="quickforge-settings-row-control">
                <SettingsSwitch
                  checked={autostart.state.openAtLogin}
                  disabled={autostart.loading || autostart.saving}
                  onChange={(checked) => void autostart.setEnabled(checked)}
                />
              </div>
            ) : null}
          </div>
          {autostart.failed ? (
            <div className="quickforge-settings-alert" role="alert">
              {t('launchAtStartupFailed')}
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="quickforge-settings-section" aria-label={desktopApp ? t('desktopUpdates') : t('runtimeUpdates')}>
        {desktopApp ? null : (
          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">
                {t('updateFrequencySection')}
                <InfoTip label={t('updateFrequencyDescription')} />
              </div>
              <div className="quickforge-settings-row-description">
                {checkedAt
                  ? t('lastCheckedAt', { time: new Date(checkedAt).toLocaleString(getDateLocale()) })
                  : t('lastCheckedNever')}
              </div>
            </div>
            <div className="quickforge-settings-row-control quickforge-settings-row-control-wide">
              <div
                className="quickforge-settings-segmented quickforge-settings-segmented-wrap"
                role="group"
                aria-label={t('updateFrequencySection')}
              >
                {FREQUENCY_OPTIONS.map((option) => renderFrequencyOption(option))}
              </div>
            </div>
          </div>
        )}

        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {desktopApp ? t('desktopUpdates') : t('runtimeUpdates')}
              <InfoTip label={desktopApp ? t('desktopUpdatesDescription') : t('runtimeUpdatesDescription')} />
            </div>
            {updateMessage ? (
              <div className={updateFailed ? 'quickforge-settings-alert' : 'quickforge-settings-row-description'} role={updateFailed ? 'alert' : 'status'}>
                {updateMessage}
              </div>
            ) : null}
          </div>
          <div className="quickforge-settings-row-control quickforge-settings-row-control-wide">
            <button
              className="quickforge-settings-button quickforge-settings-button-secondary"
              type="button"
              disabled={checking || updating || restarting}
              onClick={() => void checkUpdate()}
            >
              {checking ? <Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" /> : null}
              {checking ? t('checkingUpdate') : (desktopApp ? t('openDesktopReleases') : t('checkRuntimeUpdate'))}
            </button>
            {desktopApp ? null : (
              <button
                className="quickforge-settings-button quickforge-settings-button-primary"
                type="button"
                disabled={!canUpdate || restarting}
                onClick={updateQuickForge}
              >
                {updating ? <Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" /> : null}
                {updateLabel}
              </button>
            )}
          </div>
        </div>
        {!desktopApp && updateAction.logFile ? (
          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">
                {t('updateLog')}
                <InfoTip label={t('updateLogDescription')} />
              </div>
            </div>
            <div className="quickforge-settings-row-control quickforge-settings-row-control-wide quickforge-settings-readonly-value">
              <code className="[overflow-wrap:anywhere]">{updateAction.logFile}</code>
            </div>
          </div>
        ) : null}
      </section>

      {restartSection()}

      {message && !error ? <div className="quickforge-settings-message" role="status">{message}</div> : null}
      {error ? <div className="quickforge-settings-alert" role="alert">{error}</div> : null}
    </div>
  )
}
