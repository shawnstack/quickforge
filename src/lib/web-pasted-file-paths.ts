import { SHARE_ROUTE_PATH_PATTERN } from '@/lib/app-route'
import { isDesktopApp } from '@/lib/desktop-app'
import { isMobileShell, isNativeMobileEntry } from '@/lib/mobile-server'

/** Only the local Windows web app can interpret the server's clipboard as this user's clipboard. */
export function canResolveWebPastedPaths(): boolean {
  return /^https?:$/.test(location.protocol)
    && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
    && (/^Win/i.test(navigator.platform) || /Windows NT/i.test(navigator.userAgent))
    && !isDesktopApp() && !window.QuickForgeDesktopFiles
    && !SHARE_ROUTE_PATH_PATTERN.test(location.pathname) && !isNativeMobileEntry() && !isMobileShell()
}

export async function resolveWebPastedPaths(names: string[]): Promise<string[] | null> {
  try {
    const response = await fetch('/api/system/pasted-file-paths', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-quickforge-action': 'paste-file-paths' },
      body: JSON.stringify({ names }),
    })
    if (!response.ok) return null
    const { paths } = await response.json()
    // A partial, reordered or malformed reply is a miss, never a partial insertion.
    return Array.isArray(paths) && paths.length === names.length && paths.every((path, i) =>
      typeof path === 'string' && /^(?:[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+\\)/i.test(path)
      && path.split(/[\\/]/).at(-1)?.toLowerCase() === names[i].toLowerCase(),
    ) ? paths : null
  } catch {
    return null
  }
}
