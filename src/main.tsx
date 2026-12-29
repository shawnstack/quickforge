import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { LucideProvider } from 'lucide-react'
import { Capacitor } from '@capacitor/core'
import './styles/index.css'
import { applyClipboardPolyfill } from '@/lib/clipboard-polyfill'
import { installLanHostRouting } from '@/lib/lan-host-context'
import { isMobileShell } from '@/lib/mobile-server'
import { logger } from '@/lib/logger'
import { isResizeObserverLoopError } from '@/lib/error-noise'
import {
  formatDiagnosticsReport,
  startBrowserConnectionDiagnostics,
} from '@/lib/browser-connection-diagnostics'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import App from './App.tsx'

installLanHostRouting()
startBrowserConnectionDiagnostics()
const diagnosticsWindow = window as Window & { __quickforgePerf?: () => string }
diagnosticsWindow.__quickforgePerf = () => {
  void fetch('/api/diagnostics')
    .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
    .then((snapshot) => console.log('[QuickForge] 服务端运行时诊断 /api/diagnostics', snapshot))
    .catch((error) => console.warn('[QuickForge] 服务端诊断不可用：', error))
  return formatDiagnosticsReport()
}
applyClipboardPolyfill()
if (Capacitor.isNativePlatform() && isMobileShell()) {
  document.documentElement.classList.add('quickforge-mobile-native')
}

// Global safety net for errors that escape React's render lifecycle
window.addEventListener('error', (event) => {
  if (isResizeObserverLoopError(event.message) || isResizeObserverLoopError(event.error)) {
    logger.debug('Ignored ResizeObserver loop error:', event.message)
    return
  }
  logger.error('Uncaught error:', event.error ?? event.message)
})
window.addEventListener('unhandledrejection', (event) => {
  if (isResizeObserverLoopError(event.reason)) {
    logger.debug('Ignored ResizeObserver loop rejection:', event.reason)
    return
  }
  logger.error('Unhandled promise rejection:', event.reason)
})

if (import.meta.env.PROD && 'serviceWorker' in navigator && !Capacitor.isNativePlatform()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing
          if (!installing) return
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              installing.postMessage('SKIP_WAITING')
            }
          })
        })
        if (registration.installing) registration.installing.postMessage('SKIP_WAITING')
        let refreshing = false
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (refreshing) return
          refreshing = true
          window.location.reload()
        })
      })
      .catch(() => {
        // Service Worker registration should not block the app.
      })
  })
}

const root = createRoot(document.getElementById('root')!)

root.render(
  <StrictMode>
    <LucideProvider strokeWidth={1.75}>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </LucideProvider>
  </StrictMode>,
)
