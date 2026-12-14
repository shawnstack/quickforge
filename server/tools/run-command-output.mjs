import { createWriteStream, promises as fs } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { StringDecoder } from 'node:string_decoder'
import { logsDir } from '../storage.mjs'

export const COMMAND_PREVIEW_LINES = 200
export const COMMAND_PREVIEW_TOTAL_CHARS = 10000
export const COMMAND_LOG_MAX_BYTES = 8 * 1024 * 1024

export function formatDurationMs(durationMs = 0) {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes > 0) return `${minutes}m ${seconds}s (${durationMs}ms)`
  return `${seconds}s (${durationMs}ms)`
}

function tailChars(text, maxChars) {
  if (text.length <= maxChars) return { text, truncated: false }
  return { text: text.slice(text.length - maxChars), truncated: true }
}

function hasHighBytes(buffer) {
  for (let i = 0; i < buffer.length; i += 1) {
    if (buffer[i] >= 0x80) return true
  }
  return false
}

function trailingIncompleteUtf8Length(buffer) {
  const len = buffer.length
  if (len === 0) return 0
  const floor = Math.max(0, len - 4)
  for (let i = len - 1; i >= floor; i -= 1) {
    const byte = buffer[i]
    if ((byte & 0xC0) === 0x80) continue
    const remaining = len - i
    if ((byte & 0x80) === 0) return 0
    if ((byte & 0xE0) === 0xC0 && byte >= 0xC2) return remaining < 2 ? remaining : 0
    if ((byte & 0xF0) === 0xE0) return remaining < 3 ? remaining : 0
    if ((byte & 0xF8) === 0xF0 && byte <= 0xF4) return remaining < 4 ? remaining : 0
    return 0
  }
  return 0
}

function createGb18030Decoder() {
  try {
    return new TextDecoder('gb18030')
  } catch {
    return null
  }
}

/**
 * 命令输出流解码器：非 Windows 用 UTF-8 StringDecoder 防止多字节字符跨分片撕裂；
 * Windows 优先按 UTF-8 校验并缓存未完结尾字节，遇到非法 UTF-8 字节流时回退 GB18030。
 */
export function createCommandStreamDecoder(platform = process.platform) {
  if (platform !== 'win32') {
    const decoder = new StringDecoder('utf8')
    return {
      write(chunk) {
        return decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      },
      end() {
        return decoder.end()
      },
    }
  }

  const utf8Fatal = new TextDecoder('utf-8', { fatal: true })
  const utf8Lossy = new TextDecoder('utf-8')
  const gbDecoder = createGb18030Decoder()
  let gbActive = false
  let pendingUtf8 = Buffer.alloc(0)

  const flushGb = () => {
    if (!gbActive || !gbDecoder) return ''
    gbActive = false
    return gbDecoder.decode()
  }

  const decodeFallback = (buffer, stream) => {
    if (gbDecoder) {
      gbActive = stream
      return gbDecoder.decode(buffer, { stream })
    }
    return utf8Lossy.decode(buffer, { stream })
  }

  return {
    write(chunk) {
      const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      if (incoming.length === 0) return ''
      const combined = pendingUtf8.length > 0 ? Buffer.concat([pendingUtf8, incoming]) : incoming
      pendingUtf8 = Buffer.alloc(0)
      if (!hasHighBytes(combined)) {
        return flushGb() + combined.toString('utf8')
      }
      const incomplete = trailingIncompleteUtf8Length(combined)
      const ready = incomplete > 0 ? combined.subarray(0, combined.length - incomplete) : combined
      const tail = incomplete > 0 ? Buffer.from(combined.subarray(combined.length - incomplete)) : Buffer.alloc(0)
      if (ready.length === 0 && gbActive) {
        return decodeFallback(combined, true)
      }
      try {
        const decoded = ready.length > 0 ? utf8Fatal.decode(ready) : ''
        pendingUtf8 = tail
        return flushGb() + decoded
      } catch {
        return decodeFallback(combined, true)
      }
    },
    end() {
      if (pendingUtf8.length > 0) {
        const leftover = pendingUtf8
        pendingUtf8 = Buffer.alloc(0)
        try {
          return flushGb() + utf8Fatal.decode(leftover)
        } catch {
          return decodeFallback(leftover, false)
        }
      }
      return flushGb()
    },
  }
}

/**
 * 增量有界预览缓冲：维持最后 maxLines 行与 maxChars 字符上限，并按终端 `\r`
 * 回车语义折叠同行进度条覆盖输出，避免高频刷屏重复全量拆分拼接。
 */
export function createPreviewBuffer(maxLines = COMMAND_PREVIEW_LINES, maxChars = COMMAND_PREVIEW_TOTAL_CHARS) {
  const lines = ['']
  let totalChars = 0
  let truncated = false
  let pendingCr = false

  const trimLines = () => {
    if (lines.length <= maxLines) return
    const dropCount = lines.length - maxLines
    let removedChars = dropCount
    for (let i = 0; i < dropCount; i += 1) {
      removedChars += lines[i].length
    }
    lines.splice(0, dropCount)
    totalChars -= removedChars
    truncated = true
  }

  const trimChars = () => {
    if (totalChars <= maxChars) return
    truncated = true
    while (lines.length > 1 && totalChars - maxChars >= lines[0].length + 1) {
      totalChars -= lines[0].length + 1
      lines.shift()
    }
    if (totalChars > maxChars) {
      const excess = totalChars - maxChars
      lines[0] = lines[0].slice(excess)
      totalChars -= excess
    }
  }

  const pushSegment = (segment) => {
    if (!segment) return
    if (pendingCr) {
      pendingCr = false
      totalChars -= lines[lines.length - 1].length
      lines[lines.length - 1] = ''
    }
    lines[lines.length - 1] += segment
    totalChars += segment.length
    if (lines[lines.length - 1].length > maxChars) {
      trimChars()
    }
  }

  const pushNewline = () => {
    pendingCr = false
    lines.push('')
    totalChars += 1
    trimLines()
  }

  return {
    get truncated() {
      return truncated
    },
    append(chunk) {
      if (!chunk) return
      let start = 0
      for (let i = 0; i < chunk.length; i += 1) {
        const code = chunk.charCodeAt(i)
        if (code !== 10 && code !== 13) continue
        if (i > start) pushSegment(chunk.slice(start, i))
        if (code === 13) {
          if (pendingCr) {
            totalChars -= lines[lines.length - 1].length
            lines[lines.length - 1] = ''
          }
          pendingCr = true
        } else {
          pushNewline()
        }
        start = i + 1
      }
      if (start < chunk.length) pushSegment(chunk.slice(start))
      trimLines()
      trimChars()
    },
    text() {
      return lines.join('\n')
    },
  }
}

export function balanceCommandPreviews(stdout, stderr, maxChars = COMMAND_PREVIEW_TOTAL_CHARS) {
  if (stdout.length + stderr.length <= maxChars) {
    return { stdout, stderr, stdoutTruncated: false, stderrTruncated: false }
  }

  const half = Math.floor(maxChars / 2)
  let stdoutBudget = Math.min(stdout.length, half)
  let stderrBudget = Math.min(stderr.length, half)
  const remaining = maxChars - stdoutBudget - stderrBudget

  if (remaining > 0) {
    const stdoutNeed = Math.max(0, stdout.length - stdoutBudget)
    const stderrNeed = Math.max(0, stderr.length - stderrBudget)
    if (stderrNeed >= stdoutNeed) stderrBudget += Math.min(remaining, stderrNeed)
    else stdoutBudget += Math.min(remaining, stdoutNeed)
  }

  const nextStdout = tailChars(stdout, stdoutBudget)
  const nextStderr = tailChars(stderr, stderrBudget)
  return {
    stdout: nextStdout.text,
    stderr: nextStderr.text,
    stdoutTruncated: nextStdout.truncated,
    stderrTruncated: nextStderr.truncated,
  }
}

function tailLabel(name, truncated) {
  return truncated ? `${name} preview (last ${COMMAND_PREVIEW_LINES} lines, shared ${COMMAND_PREVIEW_TOTAL_CHARS} chars):` : `${name} preview:`
}

function commandStatus(meta = {}) {
  if (meta.background) return 'Status: running in background'
  if (meta.running) return 'Status: running'
  const timeoutLabel = meta.timedOut
    ? (meta.timeoutReason === 'idle' ? 'timed out: no output' : 'timed out')
    : null
  const flags = [
    timeoutLabel,
    meta.aborted ? 'aborted' : null,
  ].filter(Boolean)
  const suffix = flags.length ? ` (${flags.join(', ')})` : ''
  return `Exit code: ${meta.code ?? 'unknown'}${meta.signal ? `, signal: ${meta.signal}` : ''}${suffix}`
}

export function formatCommandOutput(command, stdout, stderr, meta = {}) {
  const lines = [
    `Command: ${command}`,
  ]
  if (meta.description) lines.push(`Description: ${meta.description}`)
  lines.push(commandStatus(meta))
  if (typeof meta.durationMs === 'number') lines.push(`Duration: ${formatDurationMs(meta.durationMs)}`)
  if (typeof meta.timeoutMs === 'number') lines.push(`Timeout: ${formatDurationMs(meta.timeoutMs)}`)
  if (typeof meta.idleTimeoutMs === 'number') lines.push(`Idle timeout: ${formatDurationMs(meta.idleTimeoutMs)}`)
  if (meta.cwd) lines.push(`CWD: ${meta.cwd}`)
  if (meta.outputFile) lines.push(`Full output: ${meta.outputFile}`)
  if (meta.background && meta.taskId) lines.push(`Background task: ${meta.taskId}`)
  if (meta.truncated) lines.push(`Output mode: showing stdout/stderr previews; each stream is limited to the last ${COMMAND_PREVIEW_LINES} lines and both streams share ${COMMAND_PREVIEW_TOTAL_CHARS} characters. Full output is saved to the log file.`)
  if (meta.logError) lines.push(`Log warning: ${meta.logError}`)
  lines.push('', tailLabel('STDOUT', meta.stdoutTruncated), stdout || '(empty)', '', tailLabel('STDERR', meta.stderrTruncated), stderr || '(empty)')
  return lines.join('\n')
}

function safeLogFilePart(value, fallback) {
  const text = String(value || '').replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 80)
  return text || fallback
}

/**
 * 有字节上限的命令日志写入器：超过 COMMAND_LOG_MAX_BYTES 后静默丢弃后续输出，
 * close() 时先追加截断标记再写收尾 footer；底层流报错或已销毁时立即结束回调，防止命令结果挂死。
 */
export function createBoundedCommandLog(stream, maxBytes = COMMAND_LOG_MAX_BYTES) {
  let written = 0
  let truncated = false
  let errored = false
  return {
    get truncated() {
      return truncated
    },
    get errored() {
      return errored
    },
    markErrored() {
      errored = true
    },
    write(chunk) {
      if (truncated || errored || stream.destroyed || stream.writableEnded) return
      const text = String(chunk)
      const size = Buffer.byteLength(text, 'utf8')
      if (written + size > maxBytes) {
        truncated = true
        return
      }
      written += size
      stream.write(text)
    },
    close(afterClose, footer) {
      let done = false
      const settle = () => {
        if (done) return
        done = true
        afterClose()
      }
      if (errored || stream.destroyed || stream.writableEnded) {
        settle()
        return
      }
      stream.once?.('error', settle)
      stream.once?.('close', settle)
      const finish = () => {
        if (footer) stream.write(footer)
        stream.end(settle)
      }
      if (!truncated) {
        finish()
        return
      }
      stream.write('\n[quickforge] Log truncated: output capped at ' + maxBytes + ' bytes, further output discarded.\n')
      finish()
    },
  }
}

/** 创建带唯一随机后缀的命令日志写入流，并通过 onError 回传异步写盘故障。 */
export async function createCommandLogStream(command, { cwd, description, toolCallId, onError } = {}) {
  const dir = path.join(logsDir, 'commands')
  await fs.mkdir(dir, { recursive: true })
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const suffix = randomUUID().slice(0, 8)
  const fileName = `${timestamp}_${safeLogFilePart(toolCallId, 'command')}_${suffix}.log`
  const outputFile = path.join(dir, fileName)
  const rawStream = createWriteStream(outputFile, { flags: 'wx' })
  const stream = createBoundedCommandLog(rawStream)
  rawStream.on('error', (error) => {
    stream.markErrored()
    onError?.(error)
  })
  stream.write([
    `Command: ${command}`,
    description ? `Description: ${description}` : null,
    `CWD: ${cwd}`,
    `Started at: ${new Date().toISOString()}`,
    '',
  ].filter(Boolean).join('\n'))
  return { stream, outputFile }
}

export function writeCommandLog(stream, source, chunk) {
  stream.write(`\n[${source} ${new Date().toISOString()}]\n`)
  stream.write(chunk)
}
