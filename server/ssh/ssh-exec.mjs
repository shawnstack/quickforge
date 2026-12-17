function terminateStream(stream) {
  if (!stream) return
  if (typeof stream.on === 'function' && typeof stream.listenerCount === 'function' && stream.listenerCount('error') === 0) {
    stream.on('error', () => {})
  }
  if (typeof stream.close === 'function') {
    try {
      stream.close()
    } catch {
      void 0
    }
  }
  if (typeof stream.destroy === 'function') {
    try {
      stream.destroy()
    } catch {
      void 0
    }
  }
}

/** Run a single remote command over an established ssh2 client connection. */
export function sshExec(conn, command, options = {}) {
  const timeoutMs = Number(options.timeoutMs) || 30_000
  return new Promise((resolve, reject) => {
    let settled = false
    let activeStream = null
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      terminateStream(activeStream)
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
      if (settled) {
        terminateStream(stream)
        return
      }
      activeStream = stream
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
