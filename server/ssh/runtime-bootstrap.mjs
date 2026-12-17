import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { cacheDir } from '../storage.mjs'
import { getRemoteDaemonBundle } from '../remote-daemon/bundle.mjs'

export const MANAGED_NODE_VERSION = 'v22.14.0'
const MIN_NODE_MAJOR = 18
const DEFAULT_RUNTIME_BASE_URL = 'https://nodejs.org/dist'

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`
}

/** Run a single remote command over an established ssh2 client connection. */
export function sshExec(conn, command, options = {}) {
  const timeoutMs = Number(options.timeoutMs) || 30_000
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      const err = new Error(`SSH exec timed out after ${timeoutMs}ms`)
      err.code = 'SSH_EXEC_TIMEOUT'
      reject(err)
    }, timeoutMs)
    timer.unref?.()

    conn.exec(command, (err, stream) => {
      if (err) {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          reject(err)
        }
        return
      }
      const stdout = []
      const stderr = []
      stream.on('data', (chunk) => stdout.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
      stream.stderr?.on('data', (chunk) => stderr.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
      stream.once('close', (code) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({
          code: code ?? 0,
          stdout: Buffer.concat(stdout).toString('utf8'),
          stderr: Buffer.concat(stderr).toString('utf8'),
        })
      })
      stream.once('error', (streamErr) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(streamErr)
      })
    })
  })
}

function openSftp(conn) {
  return new Promise((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) reject(err)
      else resolve(sftp)
    })
  })
}

function sftpWriteBuffer(sftp, remotePath, buffer) {
  return new Promise((resolve, reject) => {
    const stream = sftp.createWriteStream(remotePath, { mode: 0o600 })
    stream.once('error', reject)
    stream.once('close', resolve)
    stream.end(buffer)
  })
}

function sftpUploadFile(sftp, localPath, remotePath) {
  return new Promise((resolve, reject) => {
    sftp.fastPut(localPath, remotePath, (err) => {
      if (err) reject(err)
      else resolve()
    })
  })
}

function sftpReadText(sftp, remotePath) {
  return new Promise((resolve, reject) => {
    sftp.readFile(remotePath, 'utf8', (err, data) => {
      if (err) reject(err)
      else resolve(typeof data === 'string' ? data : Buffer.from(data).toString('utf8'))
    })
  })
}

function sftpRename(sftp, fromPath, toPath) {
  return new Promise((resolve, reject) => {
    sftp.rename(fromPath, toPath, (err) => {
      if (err) reject(err)
      else resolve()
    })
  })
}

function parseNodeMajor(versionText) {
  const match = String(versionText || '').trim().match(/^v?(\d+)\./)
  return match ? Number.parseInt(match[1], 10) : 0
}

/** Map `uname -s` and `uname -m` to Node.js official binary distribution platform identifier. */
export function resolveNodeRuntimePlatform(unameS, unameM) {
  const osName = String(unameS || '').trim().toLowerCase()
  const archName = String(unameM || '').trim().toLowerCase()
  if (osName === 'linux') {
    if (archName === 'x86_64' || archName === 'amd64') return 'linux-x64'
    if (archName === 'aarch64' || archName === 'arm64') return 'linux-arm64'
  }
  if (osName === 'darwin') {
    if (archName === 'arm64' || archName === 'aarch64') return 'darwin-arm64'
    if (archName === 'x86_64' || archName === 'amd64') return 'darwin-x64'
  }
  return null
}

/** Probe remote OS, architecture, home dir, available Node binary, and running daemon state. */
export async function probeRemoteHost(conn, hash) {
  const probeScript = [
    `HASH=${shellQuote(hash)}`,
    'BASE="$HOME/.quickforge-server"',
    'UNAME_S=$(uname -s 2>/dev/null || echo unknown)',
    'UNAME_M=$(uname -m 2>/dev/null || echo unknown)',
    'NODE_BIN=""',
    'NODE_VER=""',
    `MANAGED="$BASE/runtime/node-${MANAGED_NODE_VERSION}/bin/node"`,
    'for cand in "$MANAGED" "$(command -v node 2>/dev/null)" /usr/local/bin/node /opt/homebrew/bin/node "$HOME/.nvm/current/bin/node"; do',
    '  if [ -n "$cand" ] && [ -x "$cand" ]; then',
    '    ver=$("$cand" -v 2>/dev/null || true)',
    '    if [ -n "$ver" ]; then NODE_BIN="$cand"; NODE_VER="$ver"; break; fi',
    '  fi',
    'done',
    'PID_FILE="$BASE/run/qf-remote-$HASH.pid"',
    'SOCK_FILE="$BASE/run/qf-remote-$HASH.sock"',
    'PORT_FILE="$BASE/run/qf-remote-$HASH.port"',
    'TOKEN_FILE="$BASE/run/qf-remote-$HASH.token"',
    'RUNNING=0',
    'PID_VAL=""',
    'PORT_VAL=""',
    'if [ -f "$PID_FILE" ]; then PID_VAL=$(cat "$PID_FILE" 2>/dev/null || true); fi',
    'if [ -n "$PID_VAL" ] && kill -0 "$PID_VAL" 2>/dev/null; then RUNNING=1; fi',
    'if [ -f "$PORT_FILE" ]; then PORT_VAL=$(cat "$PORT_FILE" 2>/dev/null || true); fi',
    'HAS_SOCK=0; if [ -S "$SOCK_FILE" ]; then HAS_SOCK=1; fi',
    'HAS_TOKEN=0; if [ -f "$TOKEN_FILE" ]; then HAS_TOKEN=1; fi',
    'HAS_BUNDLE=0; if [ -f "$BASE/bin/$HASH/qf-remote.mjs" ]; then HAS_BUNDLE=1; fi',
    'printf "HOME=%s\\nUNAME_S=%s\\nUNAME_M=%s\\nNODE_BIN=%s\\nNODE_VER=%s\\nRUNNING=%s\\nPID=%s\\nPORT=%s\\nHAS_SOCK=%s\\nHAS_TOKEN=%s\\nHAS_BUNDLE=%s\\n" "$HOME" "$UNAME_S" "$UNAME_M" "$NODE_BIN" "$NODE_VER" "$RUNNING" "$PID_VAL" "$PORT_VAL" "$HAS_SOCK" "$HAS_TOKEN" "$HAS_BUNDLE"',
  ].join('\n')

  const result = await sshExec(conn, probeScript, { timeoutMs: 20_000 })
  const fields = {}
  for (const line of result.stdout.split(/\r?\n/)) {
    const eq = line.indexOf('=')
    if (eq > 0) {
      fields[line.slice(0, eq).trim()] = line.slice(eq + 1).trim()
    }
  }
  return {
    home: fields.HOME || '',
    unameS: fields.UNAME_S || 'unknown',
    unameM: fields.UNAME_M || 'unknown',
    nodeBin: fields.NODE_BIN || '',
    nodeVersion: fields.NODE_VER || '',
    nodeMajor: parseNodeMajor(fields.NODE_VER),
    running: fields.RUNNING === '1',
    pid: fields.PID ? Number.parseInt(fields.PID, 10) : null,
    port: fields.PORT ? Number.parseInt(fields.PORT, 10) : null,
    hasSock: fields.HAS_SOCK === '1',
    hasToken: fields.HAS_TOKEN === '1',
    hasBundle: fields.HAS_BUNDLE === '1',
    rawStdout: result.stdout,
    rawStderr: result.stderr,
  }
}

async function downloadRuntimeToLocalCache(platformId, onProgress) {
  const runtimeCacheDir = path.join(cacheDir, 'ssh-runtimes')
  await fs.mkdir(runtimeCacheDir, { recursive: true })
  const filename = `node-${MANAGED_NODE_VERSION}-${platformId}.tar.gz`
  const localArchive = path.join(runtimeCacheDir, filename)
  const existing = await fs.stat(localArchive).catch(() => null)
  if (existing && existing.size > 1_000_000) {
    onProgress?.(`Using cached Node ${MANAGED_NODE_VERSION} runtime (${platformId})`)
    return { localArchive, filename }
  }

  const baseUrl = (process.env.QUICKFORGE_NODE_RUNTIME_BASE_URL || DEFAULT_RUNTIME_BASE_URL).replace(/\/+$/, '')
  const url = `${baseUrl}/${MANAGED_NODE_VERSION}/${filename}`
  onProgress?.(`Downloading Node ${MANAGED_NODE_VERSION} runtime (${platformId}) locally...`)
  const response = await fetch(url)
  if (!response.ok || !response.body) {
    throw new Error(`Failed to download remote Node runtime from ${url}: HTTP ${response.status}`)
  }
  const tmpFile = `${localArchive}.${process.pid}.${Date.now()}.tmp`
  await pipeline(Readable.fromWeb(response.body), createWriteStream(tmpFile))
  await fs.rename(tmpFile, localArchive)
  return { localArchive, filename }
}

/** Ensure a Node.js >= 18 runtime is available on the remote machine, auto-installing when enabled. */
export async function ensureRemoteNodeRuntime(conn, probe, hostProfile, onProgress) {
  if (probe.nodeBin && probe.nodeMajor >= MIN_NODE_MAJOR) {
    return { nodeBin: probe.nodeBin, nodeVersion: probe.nodeVersion, installed: false }
  }

  if (hostProfile?.autoInstallRuntime === false) {
    throw new Error(
      `Remote host requires Node.js >= ${MIN_NODE_MAJOR} (found: ${probe.nodeVersion || 'none'}). `
      + 'Enable autoInstallRuntime or install Node.js on the remote host.',
    )
  }

  const platformId = resolveNodeRuntimePlatform(probe.unameS, probe.unameM)
  if (!platformId) {
    throw new Error(
      `Remote host platform (${probe.unameS} ${probe.unameM}) is not supported for automatic Node.js runtime installation. `
      + `Please install Node.js >= ${MIN_NODE_MAJOR} manually.`,
    )
  }

  const { localArchive, filename } = await downloadRuntimeToLocalCache(platformId, onProgress)
  const remoteBase = `${probe.home.replace(/\/+$/, '')}/.quickforge-server`
  const runtimeDir = `${remoteBase}/runtime`
  const remoteArchive = `${runtimeDir}/${filename}`
  const targetDir = `${runtimeDir}/node-${MANAGED_NODE_VERSION}`

  onProgress?.(`Uploading Node ${MANAGED_NODE_VERSION} runtime to remote host...`)
  await sshExec(conn, `mkdir -p ${shellQuote(runtimeDir)}`, { timeoutMs: 15_000 })
  const sftp = await openSftp(conn)
  try {
    await sftpUploadFile(sftp, localArchive, remoteArchive)
  } finally {
    sftp.end()
  }

  onProgress?.(`Extracting Node ${MANAGED_NODE_VERSION} runtime on remote host...`)
  const extractCmd = [
    `rm -rf ${shellQuote(targetDir)}`,
    `mkdir -p ${shellQuote(targetDir)}`,
    `tar -xzf ${shellQuote(remoteArchive)} -C ${shellQuote(targetDir)} --strip-components=1`,
    `rm -f ${shellQuote(remoteArchive)}`,
    `${shellQuote(`${targetDir}/bin/node`)} -v`,
  ].join(' && ')
  const res = await sshExec(conn, extractCmd, { timeoutMs: 120_000 })
  if (res.code !== 0) {
    throw new Error(`Failed to extract Node runtime on remote host: ${res.stderr || res.stdout}`)
  }

  return {
    nodeBin: `${targetDir}/bin/node`,
    nodeVersion: res.stdout.trim() || MANAGED_NODE_VERSION,
    installed: true,
  }
}

/** Deploy the qf-remote bundle if needed and ensure the daemon is running on the remote host. */
export async function deployAndStartRemoteDaemon(conn, hostProfile, options = {}) {
  const onProgress = options.onProgress || (() => {})
  const bundle = options.bundle || await getRemoteDaemonBundle()
  const hash = bundle.hash

  onProgress(`Probing remote host (protocol hash ${hash})...`)
  const probe = await probeRemoteHost(conn, hash)
  if (!probe.home) {
    throw new Error(`Failed to resolve remote $HOME directory: ${probe.rawStderr || 'empty probe output'}`)
  }

  const remoteBase = `${probe.home.replace(/\/+$/, '')}/.quickforge-server`
  const runDir = `${remoteBase}/run`
  const binDir = `${remoteBase}/bin/${hash}`
  const logsDir = `${remoteBase}/logs`
  const bundlePath = `${binDir}/qf-remote.mjs`
  const socketPath = `${runDir}/qf-remote-${hash}.sock`
  const tokenFile = `${runDir}/qf-remote-${hash}.token`
  const pidFile = `${runDir}/qf-remote-${hash}.pid`
  const portFile = `${runDir}/qf-remote-${hash}.port`
  const daemonLogFile = `${logsDir}/daemon-${hash}.log`

  if (probe.running && probe.hasToken && (probe.hasSock || probe.port)) {
    onProgress(`Reusing running remote daemon (pid ${probe.pid})...`)
    const sftp = await openSftp(conn)
    try {
      const token = (await sftpReadText(sftp, tokenFile)).trim()
      if (token) {
        return {
          reused: true,
          hash,
          pid: probe.pid,
          transport: probe.hasSock ? 'uds' : 'tcp',
          socketPath: probe.hasSock ? socketPath : null,
          port: probe.port || null,
          token,
          remoteBase,
          probe,
        }
      }
    } catch {
      onProgress('Existing daemon token unreadable, restarting daemon...')
    } finally {
      sftp.end()
    }
  }

  const runtime = await ensureRemoteNodeRuntime(conn, probe, hostProfile, onProgress)

  await sshExec(
    conn,
    `mkdir -p ${shellQuote(binDir)} ${shellQuote(runDir)} ${shellQuote(logsDir)}`,
    { timeoutMs: 15_000 },
  )

  if (!probe.hasBundle || options.forceUpload) {
    onProgress(`Uploading qf-remote daemon (${Math.round(bundle.bytes / 1024)} KB)...`)
    const sftp = await openSftp(conn)
    const tmpBundle = `${bundlePath}.${Date.now()}.tmp`
    try {
      await sftpWriteBuffer(sftp, tmpBundle, bundle.buffer)
      await sftpRename(sftp, tmpBundle, bundlePath)
    } finally {
      sftp.end()
    }
  }

  const preferredTransport = options.transport || (probe.unameS.toLowerCase().includes('mingw') || probe.unameS.toLowerCase().includes('msys') ? 'tcp' : 'uds')
  onProgress(`Starting qf-remote daemon (${preferredTransport})...`)

  const startScript = [
    `rm -f ${shellQuote(socketPath)} ${shellQuote(portFile)} ${shellQuote(tokenFile)} ${shellQuote(pidFile)}`,
    `nohup ${shellQuote(runtime.nodeBin)} ${shellQuote(bundlePath)} --base-dir ${shellQuote(remoteBase)} --hash ${shellQuote(hash)} --transport ${shellQuote(preferredTransport)} --socket ${shellQuote(socketPath)} --token-file ${shellQuote(tokenFile)} --pid-file ${shellQuote(pidFile)} --port-file ${shellQuote(portFile)} </dev/null >>${shellQuote(daemonLogFile)} 2>&1 &`,
    'i=0',
    'while [ "$i" -lt 60 ]; do',
    `  if [ -f ${shellQuote(tokenFile)} ] && { [ -S ${shellQuote(socketPath)} ] || [ -f ${shellQuote(portFile)} ]; }; then`,
    '    break',
    '  fi',
    '  sleep 0.1',
    '  i=$((i + 1))',
    'done',
    `TOKEN=$(cat ${shellQuote(tokenFile)} 2>/dev/null || true)`,
    `PID=$(cat ${shellQuote(pidFile)} 2>/dev/null || true)`,
    `PORT=$(cat ${shellQuote(portFile)} 2>/dev/null || true)`,
    `HAS_SOCK=0; if [ -S ${shellQuote(socketPath)} ]; then HAS_SOCK=1; fi`,
    'printf "TOKEN=%s\\nPID=%s\\nPORT=%s\\nHAS_SOCK=%s\\n" "$TOKEN" "$PID" "$PORT" "$HAS_SOCK"',
  ].join('\n')

  const launchRes = await sshExec(conn, startScript, { timeoutMs: 25_000 })
  const info = {}
  for (const line of launchRes.stdout.split(/\r?\n/)) {
    const eq = line.indexOf('=')
    if (eq > 0) info[line.slice(0, eq).trim()] = line.slice(eq + 1).trim()
  }

  if (!info.TOKEN || (info.HAS_SOCK !== '1' && !info.PORT)) {
    const tailLog = await sshExec(conn, `tail -n 30 ${shellQuote(daemonLogFile)} 2>/dev/null || true`, { timeoutMs: 5_000 })
      .then((r) => r.stdout.trim())
      .catch(() => '')
    throw new Error(`Remote daemon failed to start.${tailLog ? ` Log: ${tailLog}` : ''}`)
  }

  return {
    reused: false,
    hash,
    pid: info.PID ? Number.parseInt(info.PID, 10) : null,
    transport: info.HAS_SOCK === '1' ? 'uds' : 'tcp',
    socketPath: info.HAS_SOCK === '1' ? socketPath : null,
    port: info.PORT ? Number.parseInt(info.PORT, 10) : null,
    token: info.TOKEN,
    remoteBase,
    probe,
  }
}

/** Open an SSH forwarded stream to the remote daemon's UDS socket or loopback TCP port. */
export function openDaemonStream(conn, daemonInfo) {
  return new Promise((resolve, reject) => {
    const openTcp = () => {
      if (!daemonInfo.port) {
        reject(new Error('Remote daemon TCP port is unavailable'))
        return
      }
      conn.forwardOut('127.0.0.1', 0, '127.0.0.1', daemonInfo.port, (err, stream) => {
        if (err) reject(err)
        else resolve(stream)
      })
    }

    if (daemonInfo.transport === 'uds' && daemonInfo.socketPath && typeof conn.openssh_forwardOutStreamLocal === 'function') {
      conn.openssh_forwardOutStreamLocal(daemonInfo.socketPath, (err, stream) => {
        if (!err && stream) {
          resolve(stream)
          return
        }
        if (daemonInfo.port) {
          openTcp()
          return
        }
        reject(err || new Error('Failed to forward Unix domain socket to remote daemon'))
      })
      return
    }

    openTcp()
  })
}
