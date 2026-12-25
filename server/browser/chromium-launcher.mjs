import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { resolveBrowserLocale } from './user-agent.mjs'

const LAUNCH_TIMEOUT_MS = 15_000
const KILL_GRACE_MS = 2_000
const DEVTOOLS_LISTENING_RE = /DevTools listening on (ws:\/\/[^\s]+)/i

function candidatePathsForPlatform(platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean)
    const relative = [
      ['Google', 'Chrome', 'Application', 'chrome.exe'],
      ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
      ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'],
      ['Chromium', 'Application', 'chrome.exe'],
    ]
    const candidates = []
    for (const root of roots) {
      for (const parts of relative) {
        candidates.push(path.win32.join(root, ...parts))
      }
    }
    return candidates
  }

  if (platform === 'darwin') {
    const home = env.HOME || ''
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      ...(home
        ? [
            path.posix.join(home, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
            path.posix.join(home, 'Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'),
          ]
        : []),
    ]
  }

  const dirs = String(env.PATH || '/usr/bin:/usr/local/bin:/snap/bin')
    .split(':')
    .filter(Boolean)
  const names = [
    'google-chrome',
    'google-chrome-stable',
    'chromium',
    'chromium-browser',
    'microsoft-edge',
    'microsoft-edge-stable',
    'brave-browser',
  ]
  const candidates = []
  for (const name of names) {
    for (const dir of dirs) {
      candidates.push(path.posix.join(dir, name))
    }
  }
  return candidates
}

/** 探测可用的 Chromium 系浏览器可执行文件路径或外部 CDP 地址。 */
export function detectChromiumExecutable({
  platform = process.platform,
  env = process.env,
  existsSync = fs.existsSync,
} = {}) {
  const externalCdpUrl = typeof env.QUICKFORGE_BROWSER_CDP_URL === 'string'
    ? env.QUICKFORGE_BROWSER_CDP_URL.trim()
    : ''
  if (externalCdpUrl) {
    return { available: true, mode: 'external-cdp', cdpUrl: externalCdpUrl, executablePath: '' }
  }

  const configured = typeof env.QUICKFORGE_BROWSER_EXECUTABLE === 'string'
    ? env.QUICKFORGE_BROWSER_EXECUTABLE.trim()
    : ''
  if (configured) {
    if (existsSync(configured)) {
      return { available: true, mode: 'launch', executablePath: configured }
    }
    return {
      available: false,
      mode: 'unavailable',
      executablePath: '',
      reason: `Configured QUICKFORGE_BROWSER_EXECUTABLE not found: ${configured}`,
    }
  }

  for (const candidate of candidatePathsForPlatform(platform, env)) {
    try {
      if (existsSync(candidate)) {
        return { available: true, mode: 'launch', executablePath: candidate }
      }
    } catch {
      continue
    }
  }

  return {
    available: false,
    mode: 'unavailable',
    executablePath: '',
    reason: 'No Chromium-based browser (Chrome, Edge, Chromium, or Brave) was found. Install one or set QUICKFORGE_BROWSER_EXECUTABLE.',
  }
}

async function fetchJsonWithRetry(url, { fetchImpl = fetch, timeoutMs = 6_000 } = {}) {
  const deadline = Date.now() + timeoutMs
  let lastError = null
  while (Date.now() < deadline) {
    try {
      const response = await fetchImpl(url)
      if (response.ok) return await response.json()
      lastError = new Error(`HTTP ${response.status}`)
    } catch (error) {
      lastError = error
    }
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
  throw lastError || new Error(`Failed to fetch ${url}`)
}

function normalizeTargetDescriptor(target) {
  if (!target || typeof target.webSocketDebuggerUrl !== 'string') return null
  return {
    targetId: typeof target.id === 'string' ? target.id : null,
    wsUrl: target.webSocketDebuggerUrl,
    url: typeof target.url === 'string' ? target.url : '',
    type: typeof target.type === 'string' ? target.type : 'page',
  }
}

async function listPageTargets(debugOrigin, { fetchImpl = fetch } = {}) {
  const targets = await fetchJsonWithRetry(`${debugOrigin}/json/list`, { fetchImpl })
  return Array.isArray(targets)
    ? targets.map(normalizeTargetDescriptor).filter((item) => item?.type === 'page')
    : []
}

async function createPageTarget(debugOrigin, { fetchImpl = fetch } = {}) {
  const response = await fetchImpl(`${debugOrigin}/json/new?about:blank`, { method: 'PUT' })
  const created = response.ok ? await response.json() : null
  const descriptor = normalizeTargetDescriptor(created)
  if (!descriptor) throw new Error('Could not create a Chromium page target')
  return descriptor
}

async function closePageTarget(debugOrigin, targetId, { fetchImpl = fetch } = {}) {
  if (!targetId) return
  await fetchImpl(`${debugOrigin}/json/close/${encodeURIComponent(targetId)}`).catch(() => {})
}

async function resolvePageTarget(debugOrigin, { fetchImpl = fetch } = {}) {
  const existing = (await listPageTargets(debugOrigin, { fetchImpl }))[0]
  return existing || createPageTarget(debugOrigin, { fetchImpl })
}

function killProcessTree(child, platform = process.platform) {
  if (!child || child.exitCode !== null || child.killed) return Promise.resolve()
  return new Promise((resolve) => {
    let finished = false
    const done = () => {
      if (finished) return
      finished = true
      resolve()
    }
    child.once('exit', done)

    if (platform === 'win32' && child.pid) {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
        stdio: 'ignore',
        windowsHide: true,
      })
      killer.once('error', () => {
        try {
          child.kill('SIGKILL')
        } catch {
          done()
        }
      })
      killer.once('exit', done)
      setTimeout(done, KILL_GRACE_MS).unref?.()
      return
    }

    try {
      child.kill('SIGTERM')
    } catch {
      done()
      return
    }
    setTimeout(() => {
      if (finished) return
      try {
        child.kill('SIGKILL')
      } catch {
        done()
        return
      }
      done()
    }, KILL_GRACE_MS).unref?.()
  })
}

/** 附着外部已有 CDP 端点（支持 ws:// 页面地址或 http://127.0.0.1:<port> 调试地址）。 */
export async function attachExternalCdp(cdpUrl, { fetchImpl = fetch } = {}) {
  const trimmed = String(cdpUrl || '').trim()
  if (!trimmed) throw new Error('External CDP URL is empty')
  if (/^wss?:\/\//i.test(trimmed)) {
    return {
      wsUrl: trimmed,
      external: true,
      pid: null,
      close: async () => {},
      onExit: () => () => {},
    }
  }
  const normalizedOrigin = trimmed.replace(/\/+$/, '')
  const firstTarget = await resolvePageTarget(normalizedOrigin, { fetchImpl })
  return {
    wsUrl: firstTarget.wsUrl,
    targetId: firstTarget.targetId,
    browserWsUrl: null,
    external: true,
    pid: null,
    createTarget: async () => {
      const target = await createPageTarget(normalizedOrigin, { fetchImpl })
      return { ...target, close: () => closePageTarget(normalizedOrigin, target.targetId, { fetchImpl }) }
    },
    closeTarget: (targetId) => closePageTarget(normalizedOrigin, targetId, { fetchImpl }),
    close: async () => {},
    onExit: () => () => {},
  }
}

function normalizeLaunchScaleFactor(value) {
  const num = Number(value)
  if (!Number.isFinite(num)) return 2
  return Number(Math.max(1, Math.min(2, num)).toFixed(2))
}

/** 构造 Chromium 启动参数：默认使用新无头模式、独立用户目录、仅回环 CDP 端口与防节流/跨平台稳定参数。 */
export function buildChromiumLaunchArgs({
  userDataDir,
  viewportWidth = 1280,
  viewportHeight = 800,
  deviceScaleFactor = 2,
  platform = process.platform,
  env = process.env,
  headless,
  userAgent,
} = {}) {
  const useHeadless = typeof headless === 'boolean'
    ? headless
    : env.QUICKFORGE_BROWSER_HEADLESS !== '0'
  const locale = resolveBrowserLocale({ env })
  const scaleFactor = normalizeLaunchScaleFactor(env.QUICKFORGE_BROWSER_DPR ?? deviceScaleFactor)
  const configuredUa = typeof userAgent === 'string'
    ? userAgent.trim()
    : (typeof env.QUICKFORGE_BROWSER_USER_AGENT === 'string' ? env.QUICKFORGE_BROWSER_USER_AGENT.trim() : '')

  const args = [
    ...(useHeadless ? ['--headless=new'] : []),
    '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-component-update',
    '--disable-sync',
    '--disable-popup-blocking',
    '--disable-features=Translate,MediaRouter',
    '--mute-audio',
    `--lang=${locale}`,
    `--force-device-scale-factor=${scaleFactor}`,
    `--window-size=${Math.max(320, Math.round(viewportWidth))},${Math.max(200, Math.round(viewportHeight))}`,
    ...(platform === 'linux' ? ['--disable-dev-shm-usage', '--password-store=basic'] : []),
    ...(platform === 'darwin' ? ['--use-mock-keychain'] : []),
    ...(configuredUa ? [`--user-agent=${configuredUa}`] : []),
    ...(userDataDir ? [`--user-data-dir=${userDataDir}`] : []),
    'about:blank',
  ]

  return args
}

/** 以独立持久化用户目录与仅回环 CDP 端口启动 headless Chromium 进程。 */
export async function launchChromium({
  executablePath,
  userDataDir,
  viewportWidth = 1280,
  viewportHeight = 800,
  deviceScaleFactor = 2,
  spawnImpl = spawn,
  fetchImpl = fetch,
  platform = process.platform,
  env = process.env,
  headless,
  userAgent,
  launchTimeoutMs = LAUNCH_TIMEOUT_MS,
} = {}) {
  if (!executablePath) throw new Error('Chromium executablePath is required')
  if (userDataDir) {
    fs.mkdirSync(userDataDir, { recursive: true })
  }

  const args = buildChromiumLaunchArgs({
    userDataDir,
    viewportWidth,
    viewportHeight,
    deviceScaleFactor,
    platform,
    env,
    headless,
    userAgent,
  })

  const child = spawnImpl(executablePath, args, {
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  })

  const browserWsUrl = await new Promise((resolve, reject) => {
    let settled = false
    let stderrText = ''

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      void killProcessTree(child, platform)
      reject(new Error(`Timed out waiting for Chromium CDP endpoint (${launchTimeoutMs}ms)`))
    }, launchTimeoutMs)

    const fail = (message) => {
      clearTimeout(timer)
      if (settled) return
      settled = true
      reject(new Error(message))
    }

    child.stderr?.on('data', (chunk) => {
      if (settled) return
      stderrText += chunk.toString('utf8')
      if (stderrText.length > 16_384) stderrText = stderrText.slice(-8_192)
      const match = DEVTOOLS_LISTENING_RE.exec(stderrText)
      if (match) {
        clearTimeout(timer)
        settled = true
        resolve(match[1])
      }
    })

    child.once('error', (error) => fail(`Failed to launch Chromium: ${error.message}`))
    child.once('exit', (code, signal) => {
      fail(`Chromium exited before CDP became ready (code=${code}, signal=${signal})${stderrText ? `: ${stderrText.trim().slice(0, 400)}` : ''}`)
    })
  })

  const parsed = new URL(browserWsUrl)
  const debugOrigin = `http://127.0.0.1:${parsed.port}`
  let firstTarget
  try {
    firstTarget = await resolvePageTarget(debugOrigin, { fetchImpl })
  } catch (error) {
    await killProcessTree(child, platform)
    throw error
  }

  return {
    wsUrl: firstTarget.wsUrl,
    targetId: firstTarget.targetId,
    browserWsUrl,
    debugOrigin,
    debugPort: Number(parsed.port),
    executablePath,
    pid: child.pid ?? null,
    external: false,
    createTarget: async () => {
      const target = await createPageTarget(debugOrigin, { fetchImpl })
      return { ...target, close: () => closePageTarget(debugOrigin, target.targetId, { fetchImpl }) }
    },
    closeTarget: (targetId) => closePageTarget(debugOrigin, targetId, { fetchImpl }),
    getTarget: async (targetId) => (await listPageTargets(debugOrigin, { fetchImpl })).find((item) => item.targetId === targetId) || null,
    close: () => killProcessTree(child, platform),
    onExit: (listener) => {
      child.on('exit', listener)
      return () => child.off('exit', listener)
    },
  }
}
