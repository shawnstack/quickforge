import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { cacheDir } from '../storage.mjs'
import { sshExec } from './ssh-exec.mjs'
import { shellQuote } from './shell-quote.mjs'

export const RUNTIME_SHA256 = {
  'node-v22.14.0-linux-x64.tar.gz': '9d942932535988091034dc94cc5f42b6dc8784d6366df3a36c4c9ccb3996f0c2',
  'node-v22.14.0-linux-arm64.tar.gz': '8cf30ff7250f9463b53c18f89c6c606dfda70378215b2c905d0a9a8b08bd45e0',
  'node-v22.14.0-darwin-arm64.tar.gz': 'e9404633bc02a5162c5c573b1e2490f5fb44648345d64a958b17e325729a5e42',
  'node-v22.14.0-darwin-x64.tar.gz': '6698587713ab565a94a360e091df9f6d91c8fadda6d00f0cf6526e9b40bed250',
  'node-v22.14.0-linux-x64-glibc-217.tar.gz': '835e9acb99f0a6dd935c084f83e5cb97c073a7e94134fb43b0667050935a2eb2',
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
  const expectedSha256 = RUNTIME_SHA256[archive.filename] || ''
  const baseUrl = (process.env.QUICKFORGE_NODE_RUNTIME_BASE_URL || archive.baseUrl).replace(/\/+$/, '')
  const url = `${baseUrl}/${version}/${archive.filename}`
  await sshExec(conn, `mkdir -p ${shellQuote(runtimeDir)}`, { timeoutMs: 15_000 })

  const hasDownloader = await sshExec(conn, 'command -v curl >/dev/null 2>&1 && echo curl || { command -v wget >/dev/null 2>&1 && echo wget || echo none; }', { timeoutMs: 10_000 })
  const downloader = hasDownloader.stdout.trim()
  if (downloader === 'none') return null

  onProgress?.(`Downloading Node ${version} runtime on the remote host...`)
  const fetchCmd = downloader === 'curl'
    ? `curl -fsSL --connect-timeout 15 --max-time 420 -o ${shellQuote(remoteArchive)} ${shellQuote(url)}`
    : `wget -q -T 15 -t 2 -O ${shellQuote(remoteArchive)} ${shellQuote(url)}`
  const fetched = await sshExec(conn, `${fetchCmd} </dev/null`, { timeoutMs: 450_000 })
  if (fetched.code !== 0) {
    await sshExec(conn, `rm -f ${shellQuote(remoteArchive)}`, { timeoutMs: 10_000 }).catch(() => {})
    onProgress?.('Remote download failed, falling back to local download...')
    return null
  }

  if (expectedSha256) {
    const checksum = await sshExec(
      conn,
      `if command -v sha256sum >/dev/null 2>&1; then sha256sum ${shellQuote(remoteArchive)} | awk '{print $1}'; else echo unsupported; fi`,
      { timeoutMs: 60_000 },
    )
    const actual = checksum.stdout.trim()
    if (actual !== 'unsupported' && actual !== expectedSha256) {
      await sshExec(conn, `rm -f ${shellQuote(remoteArchive)}`, { timeoutMs: 10_000 }).catch(() => {})
      throw new Error(`Remote download of ${archive.filename} failed SHA-256 verification.`)
    }
  }
  return { remoteArchive, source: 'remote' }
}

async function downloadRuntimeToLocalCache(version, archive, onProgress) {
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
  const response = await fetch(url)
  if (!response.ok || !response.body) {
    throw new Error(`Failed to download remote Node runtime from ${url}: HTTP ${response.status}`)
  }
  const tmpFile = `${localArchive}.${process.pid}.${Date.now()}.tmp`
  await pipeline(Readable.fromWeb(response.body), createWriteStream(tmpFile))
  if (expectedSha256) {
    const actualSha256 = await fileSha256(tmpFile)
    if (actualSha256 !== expectedSha256) {
      await fs.rm(tmpFile, { force: true }).catch(() => {})
      throw new Error(`Downloaded Node runtime failed SHA-256 verification for ${archive.filename}.`)
    }
  }
  await fs.rename(tmpFile, localArchive)
  return { localArchive, filename: archive.filename }
}

/** Fetch the runtime archive locally and upload it to the remote host, used when the remote host cannot download it itself. */
export async function uploadRuntimeFromLocalCache(conn, version, archive, runtimeDir, uploadFile, openSftp, onProgress) {
  const { localArchive, filename } = await downloadRuntimeToLocalCache(version, archive, onProgress)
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
