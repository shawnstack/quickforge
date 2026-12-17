import { promises as fs, createWriteStream } from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { cacheDir } from '../storage.mjs'
import { sshExec } from './ssh-exec.mjs'
import { shellQuote } from './shell-quote.mjs'

const LOCAL_DOWNLOAD_TIMEOUT_MS = 300_000

export const RUNTIME_SHA256 = {
  'node-v22.14.0-linux-x64.tar.gz': '9d942932535988091034dc94cc5f42b6dc8784d6366df3a36c4c9ccb3996f0c2',
  'node-v22.14.0-linux-arm64.tar.gz': '8cf30ff7250f9463b53c18f89c6c606dfda70378215b2c905d0a9a8b08bd45e0',
  'node-v22.14.0-darwin-arm64.tar.gz': 'e9404633bc02a5162c5c573b1e2490f5fb44648345d64a958b17e325729a5e42',
  'node-v22.14.0-darwin-x64.tar.gz': '6698587713ab565a94a360e091df9f6d91c8fadda6d00f0cf6526e9b40bed250',
  'node-v22.14.0-linux-x64-glibc-217.tar.gz': '835e9acb99f0a6dd935c084f83e5cb97c073a7e94134fb43b0667050935a2eb2',
}

function extractSha256Hex(rawOutput) {
  const match = String(rawOutput || '').match(/\b([0-9a-f]{64})\b/i)
  return match ? match[1].toLowerCase() : ''
}

function buildDownloadSignal(options = {}) {
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : LOCAL_DOWNLOAD_TIMEOUT_MS
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  if (options.signal && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([options.signal, timeoutSignal])
  }
  return options.signal || timeoutSignal
}

async function fileSha256(filePath) {
  const hash = createHash('sha256')
  const handle = await fs.open(filePath, 'r')
  try {
    const buffer = Buffer.alloc(1024 * 1024)
    let position = 0
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position)
      if (bytesRead === 0) break
      hash.update(buffer.subarray(0, bytesRead))
      position += bytesRead
    }
  } finally {
    await handle.close()
  }
  return hash.digest('hex')
}

/** Download the runtime archive on the remote host itself, which is usually far faster than relaying through the local machine. */
export async function downloadRuntimeOnRemote(conn, version, archive, runtimeDir, onProgress) {
  const remoteArchive = `${runtimeDir}/${archive.filename}`
  const remoteTempArchive = `${remoteArchive}.${Date.now()}.${randomBytes(6).toString('hex')}.tmp`
  const expectedSha256 = (RUNTIME_SHA256[archive.filename] || '').toLowerCase()
  const baseUrl = (process.env.QUICKFORGE_NODE_RUNTIME_BASE_URL || archive.baseUrl).replace(/\/+$/, '')
  const url = `${baseUrl}/${version}/${archive.filename}`
  await sshExec(conn, `mkdir -p ${shellQuote(runtimeDir)}`, { timeoutMs: 15_000 })

  const hasDownloader = await sshExec(conn, 'command -v curl >/dev/null 2>&1 && echo curl || { command -v wget >/dev/null 2>&1 && echo wget || echo none; }', { timeoutMs: 10_000 })
  const downloader = hasDownloader.stdout.trim()
  if (downloader === 'none') return null

  const removeRemoteTemp = () => sshExec(conn, `rm -f ${shellQuote(remoteTempArchive)}`, { timeoutMs: 10_000 }).catch(() => {})

  onProgress?.(`Downloading Node ${version} runtime on the remote host...`)
  const fetchCmd = downloader === 'curl'
    ? `curl -fsSL --connect-timeout 15 --max-time 420 -o ${shellQuote(remoteTempArchive)} ${shellQuote(url)}`
    : `wget -q -T 15 -t 2 -O ${shellQuote(remoteTempArchive)} ${shellQuote(url)}`

  let fetched
  try {
    fetched = await sshExec(conn, `${fetchCmd} </dev/null`, { timeoutMs: 450_000 })
  } catch {
    await removeRemoteTemp()
    onProgress?.('Remote download failed, falling back to local download...')
    return null
  }
  if (fetched.code !== 0) {
    await removeRemoteTemp()
    onProgress?.('Remote download failed, falling back to local download...')
    return null
  }

  if (expectedSha256) {
    const quotedTemp = shellQuote(remoteTempArchive)
    const checksumCmd = [
      `if command -v sha256sum >/dev/null 2>&1; then sha256sum ${quotedTemp} | awk '{print $1}'`,
      `elif command -v shasum >/dev/null 2>&1; then shasum -a 256 ${quotedTemp} | awk '{print $1}'`,
      `elif command -v openssl >/dev/null 2>&1; then openssl dgst -sha256 ${quotedTemp} | awk '{print $NF}'`,
      'else echo unsupported; fi',
    ].join('; ')
    let checksum
    try {
      checksum = await sshExec(conn, checksumCmd, { timeoutMs: 60_000 })
    } catch (error) {
      await removeRemoteTemp()
      throw error
    }
    const rawOutput = checksum.stdout.trim()
    if (rawOutput === 'unsupported' || (checksum.code !== 0 && !rawOutput)) {
      await removeRemoteTemp()
      onProgress?.('Remote host lacks SHA-256 verification tools, falling back to local download...')
      return null
    }
    const actual = extractSha256Hex(rawOutput)
    if (actual !== expectedSha256) {
      await removeRemoteTemp()
      throw new Error(`Remote download of ${archive.filename} failed SHA-256 verification.`)
    }
  }

  let moved
  try {
    moved = await sshExec(
      conn,
      `mv -f ${shellQuote(remoteTempArchive)} ${shellQuote(remoteArchive)}`,
      { timeoutMs: 15_000 },
    )
  } catch {
    await removeRemoteTemp()
    onProgress?.('Failed to finalize remote runtime archive, falling back to local download...')
    return null
  }
  if (moved.code !== 0) {
    await removeRemoteTemp()
    onProgress?.('Failed to finalize remote runtime archive, falling back to local download...')
    return null
  }

  return { remoteArchive, source: 'remote' }
}

async function downloadRuntimeToLocalCache(version, archive, onProgress, options = {}) {
  const runtimeCacheDir = path.join(cacheDir, 'ssh-runtimes')
  await fs.mkdir(runtimeCacheDir, { recursive: true })
  const localArchive = path.join(runtimeCacheDir, archive.filename)
  const expectedSha256 = RUNTIME_SHA256[archive.filename] || ''
  const existing = await fs.stat(localArchive).catch(() => null)
  if (existing && existing.size > 1_000_000 && (!expectedSha256 || await fileSha256(localArchive) === expectedSha256)) {
    onProgress?.(`Using cached Node ${version} runtime (${archive.filename})`)
    return { localArchive, filename: archive.filename }
  }

  const baseUrl = (process.env.QUICKFORGE_NODE_RUNTIME_BASE_URL || archive.baseUrl).replace(/\/+$/, '')
  const url = `${baseUrl}/${version}/${archive.filename}`
  onProgress?.(`Downloading Node ${version} runtime (${archive.filename}) locally...`)
  const signal = buildDownloadSignal(options)
  const response = await fetch(url, { signal })
  if (!response.ok || !response.body) {
    throw new Error(`Failed to download remote Node runtime from ${url}: HTTP ${response.status}`)
  }
  const tmpFile = `${localArchive}.${process.pid}.${Date.now()}.${randomBytes(6).toString('hex')}.tmp`
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(tmpFile), { signal })
    if (expectedSha256) {
      const actualSha256 = await fileSha256(tmpFile)
      if (actualSha256 !== expectedSha256) {
        throw new Error(`Downloaded Node runtime failed SHA-256 verification for ${archive.filename}.`)
      }
    }
    await fs.rename(tmpFile, localArchive)
  } catch (error) {
    await fs.rm(tmpFile, { force: true }).catch(() => {})
    throw error
  }
  return { localArchive, filename: archive.filename }
}

/** Fetch the runtime archive locally and upload it to the remote host, used when the remote host cannot download it itself. */
export async function uploadRuntimeFromLocalCache(conn, version, archive, runtimeDir, uploadFile, openSftp, onProgress, options = {}) {
  const { localArchive, filename } = await downloadRuntimeToLocalCache(version, archive, onProgress, options)
  const remoteArchive = `${runtimeDir}/${filename}`
  onProgress?.(`Uploading Node ${version} runtime to remote host...`)
  await sshExec(conn, `mkdir -p ${shellQuote(runtimeDir)}`, { timeoutMs: 15_000 })
  const sftp = await openSftp(conn)
  try {
    await uploadFile(sftp, localArchive, remoteArchive)
  } finally {
    sftp.end()
  }
  return remoteArchive
}
