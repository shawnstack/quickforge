import { SHARE_ROUTE_PATH_PATTERN } from '@/lib/app-route'
import { t } from '@/lib/i18n'
import { isMobileShell, isNativeMobileEntry, isRemoteQuickForgeClient } from '@/lib/mobile-server'
import { showAlert, showConfirm } from '@/components/ui/confirm-dialog'
import { artifactFileName, isPresentationPath } from './artifact-preview-utils'
import { downloadWorkspacePresentation, openWorkspaceExternal } from './workspace-api'

export function canOpenPresentationLocally() {
  return typeof location !== 'undefined' && /^https?:$/.test(location.protocol)
    && !isRemoteQuickForgeClient() && !isNativeMobileEntry() && !isMobileShell()
    && !SHARE_ROUTE_PATH_PATTERN.test(location.pathname)
}

/** Only called from manual workspace actions. Failure never escalates to another app automatically. */
export async function openPresentationFromClick(projectId: string, path: string) {
  if (!projectId || !isPresentationPath(path)) return
  const local = canOpenPresentationLocally()
  try {
    if (local) {
      await openWorkspaceExternal(projectId, path, 'presentation')
      return
    }
    const blob = await downloadWorkspacePresentation(projectId, path)
    const anchor = document.createElement('a')
    const url = URL.createObjectURL(blob)
    try {
      anchor.href = url
      anchor.download = artifactFileName(path)
      document.body.append(anchor)
      anchor.click()
    } finally {
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
  } catch (error) {
    const description = `${artifactFileName(path)} — ${error instanceof Error ? error.message : String(error)}`
    if (!local) {
      await showAlert({ title: t('presentationDownloadFailed'), description, confirmLabel: t('close') })
      return
    }
    if (!await showConfirm({ title: t('presentationOpenFailed'), description, confirmLabel: t('assistantArtifactReveal'), cancelLabel: t('close') })) return
    if (!canOpenPresentationLocally()) return
    try {
      await openWorkspaceExternal(projectId, path, 'explorer')
    } catch (revealError) {
      await showAlert({ title: t('assistantArtifactRevealFailed'), description: String(revealError), confirmLabel: t('close') })
    }
  }
}
