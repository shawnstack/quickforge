import { promises as fs } from 'node:fs'
import path from 'node:path'

// 读取桌面打包运行时版本号，失败时回退至 Electron 应用版本
export async function getDesktopRuntimeVersion({ projectRoot, getFallbackVersion }) {
  try {
    const text = await fs.readFile(path.join(projectRoot, 'package.json'), 'utf8')
    const pkg = JSON.parse(text)
    return pkg.version || getFallbackVersion()
  } catch {
    return getFallbackVersion()
  }
}

// 构造桌面启动失败时的可读错误对话框文案
export function getStartupErrorMessage(error) {
  if (error?.code === 'QUICKFORGE_VERSION_MISMATCH') {
    return {
      message: 'QuickForge Desktop detected a mismatched local service.',
      detail: [
        `Desktop runtime version: ${error.expectedVersion || 'unknown'}`,
        `Running service version: ${error.actualVersion || 'unknown'}`,
        error.pid ? `Running service PID: ${error.pid}` : null,
        error.port ? `Port: ${error.port}` : null,
        '',
        'To avoid loading incompatible frontend assets and styles, Desktop will not reuse this service.',
        'Please close the existing QuickForge/qf service and start QuickForge Desktop again, or set QUICKFORGE_DESKTOP_PORT to an unused port.',
      ].filter(Boolean).join('\n'),
    }
  }

  return {
    message: 'QuickForge could not start.',
    detail: error?.stack || error?.message || String(error),
  }
}
