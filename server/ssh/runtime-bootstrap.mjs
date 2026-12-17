import { getRemoteDaemonBundle } from '../remote-daemon/bundle.mjs'
import { shellQuote } from './shell-quote.mjs'
import { openDaemonStreamViaStdio } from './daemon-stream-bridge.mjs'
import { sshExec } from './ssh-exec.mjs'
import { downloadRuntimeOnRemote, uploadRuntimeFromLocalCache } from './runtime-downloader.mjs'

export const MANAGED_NODE_VERSION = 'v22.14.0'
const MIN_NODE_MAJOR = 18
const OFFICIAL_RUNTIME_BASE_URL = 'https://nodejs.org/dist'
const LEGACY_RUNTIME_BASE_URL = 'https://unofficial-builds.nodejs.org/download/release'
const OFFICIAL_MIN_GLIBC = [2, 28]
const LEGACY_MIN_GLIBC = [2, 17]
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
    'GLIBC_VER="$(getconf GNU_LIBC_VERSION 2>/dev/null | awk \'{print $2}\')"',
    'NODE_BIN=""',
    'NODE_VER=""',
    'FALLBACK_NODE_BIN=""',
    'FALLBACK_NODE_VER=""',
    `MANAGED="$BASE/runtime/node-${MANAGED_NODE_VERSION}/bin/node"`,
    'for cand in "$MANAGED" "$(command -v node 2>/dev/null)" /usr/local/bin/node /opt/homebrew/bin/node "$HOME/.nvm/current/bin/node"; do',
    '  if [ -n "$cand" ] && [ -x "$cand" ]; then',
    '    ver=$("$cand" -v 2>/dev/null || true)',
    '    if [ -n "$ver" ]; then',
    '      major=${ver#v}',
    '      major=${major%%.*}',
    '      case "$major" in \'\'|*[!0-9]*) major=0 ;; esac',
    `      if [ "$major" -ge ${MIN_NODE_MAJOR} ]; then`,
    '        NODE_BIN="$cand"; NODE_VER="$ver"; break',
    '      elif [ -z "$FALLBACK_NODE_BIN" ]; then',
    '        FALLBACK_NODE_BIN="$cand"; FALLBACK_NODE_VER="$ver"',
    '      fi',
    '    fi',
    '  fi',
    'done',
    'if [ -z "$NODE_BIN" ] && [ -n "$FALLBACK_NODE_BIN" ]; then',
    '  NODE_BIN="$FALLBACK_NODE_BIN"; NODE_VER="$FALLBACK_NODE_VER"',
    'fi',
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
    'printf "HOME=%s\\nUNAME_S=%s\\nUNAME_M=%s\\nGLIBC_VER=%s\\nNODE_BIN=%s\\nNODE_VER=%s\\nRUNNING=%s\\nPID=%s\\nPORT=%s\\nHAS_SOCK=%s\\nHAS_TOKEN=%s\\nHAS_BUNDLE=%s\\n" "$HOME" "$UNAME_S" "$UNAME_M" "$GLIBC_VER" "$NODE_BIN" "$NODE_VER" "$RUNNING" "$PID_VAL" "$PORT_VAL" "$HAS_SOCK" "$HAS_TOKEN" "$HAS_BUNDLE"',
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
    glibcVersion: fields.GLIBC_VER || '',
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

function parseGlibcVersion(text) {
  const match = String(text || '').match(/(\d+)\.(\d+)/)
  if (!match) return null
  return [Number.parseInt(match[1], 10), Number.parseInt(match[2], 10)]
}

function compareVersionPair(a, b) {
  if (a[0] !== b[0]) return a[0] - b[0]
  return a[1] - b[1]
}

/** Resolve which Node runtime archive a remote Linux/macOS host can run, falling back to the glibc 2.17 build on old systems. */
export function resolveNodeRuntimeArchive(unameS, unameM, glibcVersion) {
  const osName = String(unameS || '').trim().toLowerCase()
  if (osName === 'darwin') {
    const platformId = resolveNodeRuntimePlatform(unameS, unameM)
    if (!platformId) return { error: `Remote host platform (${unameS} ${unameM}) is not supported for automatic Node.js runtime installation.` }
    return {
      filename: `node-${MANAGED_NODE_VERSION}-${platformId}.tar.gz`,
      baseUrl: OFFICIAL_RUNTIME_BASE_URL,
    }
  }
  if (osName !== 'linux') {
    return { error: `Remote host platform (${unameS} ${unameM}) is not supported for automatic Node.js runtime installation.` }
  }

  const archName = String(unameM || '').trim().toLowerCase()
  const isX64 = archName === 'x86_64' || archName === 'amd64'
  const isArm64 = archName === 'aarch64' || archName === 'arm64'
  if (!isX64 && !isArm64) {
    return { error: `Remote Linux architecture (${unameM}) is not supported for automatic Node.js runtime installation.` }
  }

  const glibc = parseGlibcVersion(glibcVersion)
  if (!glibc) {
    return { error: `Could not determine the glibc version on the remote host (${unameS} ${unameM}). Please install Node.js >= ${MIN_NODE_MAJOR} manually.` }
  }
  if (compareVersionPair(glibc, OFFICIAL_MIN_GLIBC) >= 0) {
    return {
      filename: `node-${MANAGED_NODE_VERSION}-${isX64 ? 'linux-x64' : 'linux-arm64'}.tar.gz`,
      baseUrl: OFFICIAL_RUNTIME_BASE_URL,
    }
  }
  if (compareVersionPair(glibc, LEGACY_MIN_GLIBC) >= 0) {
    if (!isX64) {
      return { error: `Remote host glibc ${glibc.join('.')} is too old for the official Node.js build, and no compatible build exists for ${unameM}. Please install Node.js >= ${MIN_NODE_MAJOR} manually or upgrade the OS.` }
    }
    return {
      filename: `node-${MANAGED_NODE_VERSION}-linux-x64-glibc-217.tar.gz`,
      baseUrl: LEGACY_RUNTIME_BASE_URL,
    }
  }
  return { error: `Remote host glibc ${glibc.join('.')} is too old. Node.js ${MANAGED_NODE_VERSION} requires glibc >= ${LEGACY_MIN_GLIBC.join('.')}. Please upgrade the OS or install Node.js manually.` }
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

  const archive = resolveNodeRuntimeArchive(probe.unameS, probe.unameM, probe.glibcVersion)
  if (archive.error) {
    const err = new Error(archive.error)
    err.code = 'SSH_RUNTIME_UNSUPPORTED'
    err.statusCode = 400
    throw err
  }

  const remoteBase = `${probe.home.replace(/\/+$/, '')}/.quickforge-server`
  const runtimeDir = `${remoteBase}/runtime`
  const targetDir = `${runtimeDir}/node-${MANAGED_NODE_VERSION}`

  const remoteDownload = await downloadRuntimeOnRemote(conn, MANAGED_NODE_VERSION, archive, runtimeDir, onProgress)
  const remoteArchive = remoteDownload
    ? remoteDownload.remoteArchive
    : await uploadRuntimeFromLocalCache(conn, MANAGED_NODE_VERSION, archive, runtimeDir, sftpUploadFile, openSftp, onProgress)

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
    const detail = (res.stderr || res.stdout || '').trim()
    const isRuntimeFailure = /GLIBC|GLIBCXX|CXXABI|not found|No such file/i.test(detail)
    const err = new Error(isRuntimeFailure
      ? `The Node.js runtime was extracted but cannot run on the remote host (${archive.filename}). `
        + `This usually means the system libraries are older than this build supports. Detail: ${detail}`
      : `Failed to extract Node runtime on remote host: ${detail}`)
    err.code = isRuntimeFailure ? 'SSH_RUNTIME_INCOMPATIBLE' : 'SSH_RUNTIME_EXTRACT_FAILED'
    err.statusCode = 500
    throw err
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
        const probeWithRuntime = { ...probe, nodeBin: probe.nodeBin, nodeVersion: probe.nodeVersion }
        const quotedProbeNodeBin = shellQuote(probe.nodeBin || '')
        const runtimeForReuse = (probe.nodeBin && probe.nodeMajor >= MIN_NODE_MAJOR)
          ? { nodeBin: probe.nodeBin }
          : await sshExec(
            conn,
            `BASE="$HOME/.quickforge-server"; MANAGED="$BASE/runtime/node-${MANAGED_NODE_VERSION}/bin/node"; if [ -x "$MANAGED" ]; then echo "$MANAGED"; elif [ -n ${quotedProbeNodeBin} ] && [ -x ${quotedProbeNodeBin} ]; then echo ${quotedProbeNodeBin}; fi`,
            { timeoutMs: 10_000 },
          ).then((r) => ({ nodeBin: r.stdout.trim() })).catch(() => ({ nodeBin: '' }))
        return {
          reused: true,
          hash,
          pid: probe.pid,
          transport: probe.hasSock ? 'uds' : 'tcp',
          socketPath: probe.hasSock ? socketPath : null,
          port: probe.port || null,
          token,
          nodeBin: runtimeForReuse.nodeBin || '',
          remoteBase,
          probe: probeWithRuntime,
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
    'TOKEN=""',
    'PID=""',
    'PORT=""',
    'i=0',
    'while [ "$i" -lt 60 ]; do',
    `  TOKEN=$(cat ${shellQuote(tokenFile)} 2>/dev/null || true)`,
    `  PID=$(cat ${shellQuote(pidFile)} 2>/dev/null || true)`,
    `  PORT=$(cat ${shellQuote(portFile)} 2>/dev/null || true)`,
    `  if [ -n "$TOKEN" ] && [ -n "$PID" ] && { [ -S ${shellQuote(socketPath)} ] || [ -n "$PORT" ]; }; then`,
    '    break',
    '  fi',
    '  sleep 0.1',
    '  i=$((i + 1))',
    'done',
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
    nodeBin: runtime.nodeBin,
    remoteBase,
    probe,
  }
}

/** Open an SSH forwarded stream to the remote daemon's UDS socket or loopback TCP port. */
export function openDaemonStream(conn, daemonInfo) {
  return new Promise((resolve, reject) => {
    const openStdioBridge = (reason) => {
      if (!daemonInfo.nodeBin || (!daemonInfo.socketPath && !daemonInfo.port)) {
        reject(reason || new Error('Failed to open a stream to the remote daemon'))
        return
      }
      openDaemonStreamViaStdio(conn, daemonInfo).then(resolve, reject)
    }

    const openTcp = () => {
      if (!daemonInfo.port) {
        openStdioBridge(new Error('Remote daemon TCP port is unavailable'))
        return
      }
      conn.forwardOut('127.0.0.1', 0, '127.0.0.1', daemonInfo.port, (err, stream) => {
        if (err) openStdioBridge(err)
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
        openStdioBridge(err || new Error('Failed to forward Unix domain socket to remote daemon'))
      })
      return
    }

    openTcp()
  })
}
