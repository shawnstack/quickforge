import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { openPathInWindowsFileManager } from './windows-file-manager.mjs'

export function spawnCollect(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: options.windowsHide ?? true,
      shell: false,
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true
          child.kill('SIGTERM')
        }, options.timeoutMs)
      : undefined
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString()
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    child.on('error', (error) => {
      if (timer) clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      if (timer) clearTimeout(timer)
      resolve({ code, stdout, stderr, timedOut })
    })
  })
}

export async function selectDirectoryDialog() {
  if (process.platform === 'win32') {
    const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$form = New-Object System.Windows.Forms.Form
$form.Text = 'QuickForge'
$form.StartPosition = 'CenterScreen'
$form.Size = New-Object System.Drawing.Size(1, 1)
$form.ShowInTaskbar = $false
$form.TopMost = $true
$form.Opacity = 0.01

$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'Select QuickForge project folder'
$dialog.ShowNewFolderButton = $true

try {
  [void]$form.Show()
  [void]$form.Activate()
  $result = $dialog.ShowDialog($form)
  if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::Out.Write($dialog.SelectedPath)
  }
  exit 0
} finally {
  if ($dialog) { $dialog.Dispose() }
  if ($form) { $form.Dispose() }
}
`
    let result = await spawnCollect(
      'powershell.exe',
      ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: false, timeoutMs: 10 * 60 * 1000 },
    ).catch(() => null)
    if (!result) {
      result = await spawnCollect(
        'pwsh.exe',
        ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', script],
        { windowsHide: false, timeoutMs: 10 * 60 * 1000 },
      ).catch(() => null)
    }
    if (!result) {
      const error = new Error('PowerShell was not found. Please install PowerShell or enable Windows PowerShell.')
      error.statusCode = 500
      throw error
    }
    if (result.timedOut) {
      const error = new Error('Folder picker timed out. It may have been blocked by Windows or opened on another desktop.')
      error.statusCode = 504
      throw error
    }
    if (result.code === 0) return result.stdout.trim()
    const error = new Error(result.stderr.trim() || 'Failed to open folder picker')
    error.statusCode = 500
    throw error
  }

  if (process.platform === 'darwin') {
    const result = await spawnCollect('osascript', ['-e', 'POSIX path of (choose folder with prompt "Select QuickForge project folder")'])
    if (result.code === 0) return result.stdout.trim()
    if (/User canceled/i.test(result.stderr)) return ''
    const error = new Error(result.stderr.trim() || 'Failed to open folder picker')
    error.statusCode = 500
    throw error
  }

  const zenity = await spawnCollect('zenity', ['--file-selection', '--directory', '--title=Select QuickForge project folder']).catch(() => null)
  if (zenity) {
    if (zenity.code === 0) return zenity.stdout.trim()
    if (zenity.code === 1) return ''
  }

  const kdialog = await spawnCollect('kdialog', ['--getexistingdirectory', os.homedir(), 'Select QuickForge project folder']).catch(() => null)
  if (kdialog) {
    if (kdialog.code === 0) return kdialog.stdout.trim()
    if (kdialog.code === 1) return ''
  }

  const error = new Error('No supported folder picker found. Install zenity or kdialog on Linux.')
  error.statusCode = 501
  throw error
}

async function findExistingFile(candidates) {
  for (const candidate of candidates) {
    if (!candidate) continue
    const stat = await fs.stat(candidate).catch(() => null)
    if (stat?.isFile()) return candidate
  }
  return undefined
}

export function createExternalAppEnv(source = process.env) {
  const env = { ...source }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_NO_ATTACH_CONSOLE
  delete env.ATOM_SHELL_INTERNAL_RUN_AS_NODE
  return env
}

export function createVSCodeOpenArgs(targetPath, platform = process.platform) {
  return platform === 'win32' ? ['--reuse-window', targetPath] : [targetPath]
}

export function shouldHideVSCodeLauncherWindow(command, platform = process.platform) {
  if (platform !== 'win32') return false
  const base = path.win32.basename(command).toLowerCase()
  return base === 'cmd.exe' || base === 'powershell.exe' || base === 'pwsh.exe'
}

async function findWindowsExecutableInPath(exeNames, env = process.env, shimSiblingExes = []) {
  const rawPath = env?.PATH ?? env?.Path ?? ''
  if (!rawPath) return undefined
  const dirs = String(rawPath)
    .split(path.win32.delimiter)
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean)

  for (const dir of dirs) {
    const direct = await findExistingFile(exeNames.map((name) => path.join(dir, name)))
    if (direct) return direct
    for (const entry of shimSiblingExes) {
      const shimPath = await findExistingFile([path.join(dir, entry.shim)])
      if (!shimPath) continue
      const sibling = await findExistingFile(entry.relativeExes.map((rel) => path.resolve(dir, rel)))
      if (sibling) return sibling
    }
  }
  return undefined
}

/** Build a PowerShell launch that resolves the Windows CLI shim and passes the target via environment variables. */
export function createWindowsEditorFallbackLaunch(commandName, fixedArgs, targetPath, baseEnv = process.env) {
  const env = createExternalAppEnv(baseEnv)
  env.QUICKFORGE_OPEN_CMD = commandName
  env.QUICKFORGE_OPEN_TARGET = targetPath
  const prefix = fixedArgs.length ? `${fixedArgs.join(' ')} ` : ''
  const script = [
    "$ErrorActionPreference='Stop'",
    '$cmd = Get-Command -Name $env:QUICKFORGE_OPEN_CMD -ErrorAction Stop',
    "$quoted = [char]34 + ($env:QUICKFORGE_OPEN_TARGET -replace '(\\\\*)$', '$1$1') + [char]34",
    '$p = New-Object System.Diagnostics.ProcessStartInfo',
    '$p.FileName = $cmd.Source',
    '$p.UseShellExecute = $false',
    `$p.Arguments = '${prefix}' + $quoted`,
    '[void][System.Diagnostics.Process]::Start($p)',
  ].join('; ')
  const command = path.win32.join(
    baseEnv?.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  return {
    command,
    args: ['-NoProfile', '-NonInteractive', '-Command', script],
    env,
  }
}

async function findIntelliJIdeaExecutable(env = process.env) {
  const roots = [
    env?.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Programs') : undefined,
    env?.PROGRAMFILES ? path.join(env.PROGRAMFILES, 'JetBrains') : undefined,
    env?.['PROGRAMFILES(X86)'] ? path.join(env['PROGRAMFILES(X86)'], 'JetBrains') : undefined,
  ].filter(Boolean)
  const candidates = []

  for (const root of roots) {
    const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.toLowerCase().includes('intellij idea')) continue
      const dir = path.join(root, entry.name)
      const stat = await fs.stat(dir).catch(() => null)
      candidates.push({ file: path.join(dir, 'bin', 'idea64.exe'), mtimeMs: stat?.mtimeMs ?? 0 })
      candidates.push({ file: path.join(dir, 'bin', 'idea.exe'), mtimeMs: stat?.mtimeMs ?? 0 })
    }
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs || Number(b.file.endsWith('idea64.exe')) - Number(a.file.endsWith('idea64.exe')))
  return findExistingFile(candidates.map((candidate) => candidate.file))
}

/** Build file manager arguments, keeping Windows `/select,` outside quotes for verbatim spawning. */
export function createFileManagerOpenArgs(targetPath, isDirectory, platform = process.platform) {
  if (platform === 'win32') {
    return isDirectory ? [`"${targetPath}"`] : [`/select,"${targetPath}"`]
  }
  if (platform === 'darwin') {
    return isDirectory ? [targetPath] : ['-R', targetPath]
  }
  return [isDirectory ? targetPath : path.dirname(targetPath)]
}

/** Spawn the platform file manager directly, using verbatim arguments on Windows so `/select,` is never quoted. */
async function spawnFileManagerProcess(resolved, isDirectory, platform, launch) {
  if (platform === 'win32' && resolved.includes('"')) {
    const error = new Error('Invalid Windows path')
    error.statusCode = 400
    throw error
  }
  const command = platform === 'win32' ? 'explorer.exe' : platform === 'darwin' ? 'open' : 'xdg-open'
  const args = createFileManagerOpenArgs(resolved, isDirectory, platform)
  const spawnOptions = {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    shell: false,
    env: createExternalAppEnv(),
    ...(platform === 'win32' ? { windowsVerbatimArguments: true } : {}),
  }
  await new Promise((resolve, reject) => {
    const child = launch(command, args, spawnOptions)
    child.once('error', (error) => {
      error.statusCode = 500
      reject(error)
    })
    child.once('spawn', () => {
      child.unref?.()
      resolve()
    })
  })
}

/** Open a local file using the OS default application without passing the path through a shell command string. */
export async function openFileWithDefaultApp(file, { platform = process.platform, launch = spawn } = {}) {
  const resolved = path.resolve(String(file || ''))
  const env = createExternalAppEnv()
  let command
  let args
  if (platform === 'win32') {
    command = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    env.QUICKFORGE_OPEN_FILE = resolved
    args = ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; $p=New-Object System.Diagnostics.ProcessStartInfo; $p.UseShellExecute=$true; $p.Verb='open'; $p.FileName=$env:QUICKFORGE_OPEN_FILE; [void][System.Diagnostics.Process]::Start($p)"]
  } else if (platform === 'darwin') {
    command = '/usr/bin/open'
    args = [resolved]
  } else if (platform === 'linux') {
    command = 'gio'
    args = ['open', resolved]
  } else {
    throw Object.assign(new Error('Unsupported platform for opening local files'), { statusCode: 501 })
  }
  const runLaunch = (cmd, cmdArgs) => new Promise((resolve, reject) => {
    const child = launch(cmd, cmdArgs, { shell: false, windowsHide: true, stdio: 'ignore', env })
    child.once('error', reject)
    child.once('close', (code) => (code === 0 ? resolve() : reject(new Error('Could not open the file with the default application'))))
  })
  try {
    await runLaunch(command, args)
  } catch (error) {
    if (platform === 'linux' && error?.code === 'ENOENT') {
      await runLaunch('xdg-open', [resolved])
      return
    }
    throw error
  }
}

// Keep the document path out of command text, including on Windows. ShellExecute
// here selects the registered document association, not a command interpreter.
export async function openPresentationFile(file, platform = process.platform, launch = spawn) {
  const env = createExternalAppEnv()
  let command, args
  if (platform === 'win32') {
    command = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    env.QUICKFORGE_PRESENTATION_FILE = file
    args = ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; $p=New-Object System.Diagnostics.ProcessStartInfo; $p.UseShellExecute=$true; $p.Verb='open'; $p.FileName=$env:QUICKFORGE_PRESENTATION_FILE; [void][System.Diagnostics.Process]::Start($p)"]
  } else if (platform === 'darwin') {
    command = '/usr/bin/open'
    args = [file]
  } else if (platform === 'linux') {
    command = 'gio'
    args = ['open', file]
  } else {
    throw Object.assign(new Error('Unsupported platform for opening presentations'), { statusCode: 501 })
  }
  await new Promise((resolve, reject) => {
    const child = launch(command, args, { shell: false, windowsHide: true, stdio: 'ignore', env })
    child.once('error', reject)
    child.once('close', code => code === 0 ? resolve() : reject(new Error('Could not open the presentation with the default application')))
  })
}

/** Open a directory or reveal and highlight a file in the system file manager. */
export async function openPathInFileManager(targetPath, { platform = process.platform, launch = spawn } = {}) {
  const resolved = path.resolve(String(targetPath || ''))
  const stat = await fs.stat(resolved).catch(() => null)
  if (!stat || (!stat.isDirectory() && !stat.isFile())) {
    const error = new Error('Path does not exist')
    error.statusCode = 400
    throw error
  }

  const isDirectory = stat.isDirectory()
  if (platform === 'win32') {
    try {
      await openPathInWindowsFileManager(resolved, isDirectory, { env: createExternalAppEnv(), launch })
      return
    } catch {
      await spawnFileManagerProcess(resolved, isDirectory, platform, launch)
      return
    }
  }

  await spawnFileManagerProcess(resolved, isDirectory, platform, launch)
}

export async function openPathInVSCode(targetPath, { platform = process.platform, launch = spawn, env = process.env } = {}) {
  const resolved = path.resolve(String(targetPath || ''))
  const stat = await fs.stat(resolved).catch(() => null)
  if (!stat || (!stat.isDirectory() && !stat.isFile())) {
    const error = new Error('Path does not exist')
    error.statusCode = 400
    throw error
  }
  if (platform === 'win32' && resolved.includes('"')) {
    const error = new Error('Invalid Windows path')
    error.statusCode = 400
    throw error
  }

  let command = 'code'
  let args = [resolved]
  let spawnEnv = createExternalAppEnv(env)
  if (platform === 'darwin') {
    command = 'open'
    args = ['-a', 'Visual Studio Code', resolved]
  } else if (platform === 'win32') {
    const candidates = [
      env?.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe') : undefined,
      env?.PROGRAMFILES ? path.join(env.PROGRAMFILES, 'Microsoft VS Code', 'Code.exe') : undefined,
      env?.['PROGRAMFILES(X86)'] ? path.join(env['PROGRAMFILES(X86)'], 'Microsoft VS Code', 'Code.exe') : undefined,
    ].filter(Boolean)
    const codeExecutable = await findExistingFile(candidates)
      ?? await findWindowsExecutableInPath(
        ['Code.exe', 'code.exe'],
        env,
        [{ shim: 'code.cmd', relativeExes: ['../Code.exe'] }],
      )
    if (codeExecutable) {
      command = codeExecutable
      args = createVSCodeOpenArgs(resolved, platform)
    } else {
      const fallback = createWindowsEditorFallbackLaunch('code', ['--reuse-window'], resolved, env)
      command = fallback.command
      args = fallback.args
      spawnEnv = fallback.env
    }
  }

  await new Promise((resolve, reject) => {
    const child = launch(command, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: shouldHideVSCodeLauncherWindow(command, platform),
      shell: false,
      env: spawnEnv,
    })
    child.once('error', (error) => {
      error.statusCode = 500
      reject(error)
    })
    child.once('spawn', () => {
      child.unref?.()
      resolve()
    })
  })
}

export async function openPathInIDEA(targetPath, { platform = process.platform, launch = spawn, env = process.env } = {}) {
  const resolved = path.resolve(String(targetPath || ''))
  const stat = await fs.stat(resolved).catch(() => null)
  if (!stat || (!stat.isDirectory() && !stat.isFile())) {
    const error = new Error('Path does not exist')
    error.statusCode = 400
    throw error
  }
  if (platform === 'win32' && resolved.includes('"')) {
    const error = new Error('Invalid Windows path')
    error.statusCode = 400
    throw error
  }

  let command = 'idea'
  let args = [resolved]
  let spawnEnv = createExternalAppEnv(env)
  if (platform === 'darwin') {
    command = 'open'
    args = ['-a', 'IntelliJ IDEA', resolved]
  } else if (platform === 'win32') {
    const fixedCandidates = [
      env?.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Programs', 'IntelliJ IDEA', 'bin', 'idea64.exe') : undefined,
      env?.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Programs', 'IntelliJ IDEA', 'bin', 'idea.exe') : undefined,
      env?.PROGRAMFILES ? path.join(env.PROGRAMFILES, 'JetBrains', 'IntelliJ IDEA', 'bin', 'idea64.exe') : undefined,
      env?.PROGRAMFILES ? path.join(env.PROGRAMFILES, 'JetBrains', 'IntelliJ IDEA', 'bin', 'idea.exe') : undefined,
      env?.['PROGRAMFILES(X86)'] ? path.join(env['PROGRAMFILES(X86)'], 'JetBrains', 'IntelliJ IDEA', 'bin', 'idea64.exe') : undefined,
      env?.['PROGRAMFILES(X86)'] ? path.join(env['PROGRAMFILES(X86)'], 'JetBrains', 'IntelliJ IDEA', 'bin', 'idea.exe') : undefined,
    ].filter(Boolean)
    const ideaExecutable = await findExistingFile(fixedCandidates)
      ?? await findIntelliJIdeaExecutable(env)
      ?? await findWindowsExecutableInPath(
        ['idea64.exe', 'idea.exe'],
        env,
        [
          { shim: 'idea.bat', relativeExes: ['idea64.exe', 'idea.exe'] },
          { shim: 'idea.cmd', relativeExes: ['idea64.exe', 'idea.exe'] },
        ],
      )
    if (ideaExecutable) {
      command = ideaExecutable
      args = [resolved]
    } else {
      const fallback = createWindowsEditorFallbackLaunch('idea', [], resolved, env)
      command = fallback.command
      args = fallback.args
      spawnEnv = fallback.env
    }
  }

  await new Promise((resolve, reject) => {
    const child = launch(command, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      shell: false,
      env: spawnEnv,
    })
    child.once('error', (error) => {
      error.statusCode = 500
      reject(error)
    })
    child.once('spawn', () => {
      child.unref?.()
      resolve()
    })
  })
}

export function openBrowser(url) {
  if (process.env.QUICKFORGE_NO_OPEN === '1') return

  const command = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  const args = process.platform === 'win32' ? ['/c', 'start', '""', url] : [url]
  const child = spawn(command, args, {
    detached: process.platform !== 'win32',
    stdio: 'ignore',
    shell: false,
    windowsHide: true,
  })
  child.unref()
}
