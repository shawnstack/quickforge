import { shellQuote } from './shell-quote.mjs'

const MAX_BRIDGE_STDERR_BYTES = 4096

/** Bridge the remote daemon socket or loopback TCP port over an exec channel's stdio when SSH port forwarding is unavailable. */
export function openDaemonStreamViaStdio(conn, daemonInfo) {
  return new Promise((resolve, reject) => {
    const nodeBin = daemonInfo?.nodeBin
    const socketPath = daemonInfo?.socketPath ? String(daemonInfo.socketPath) : ''
    const port = Number.isInteger(Number(daemonInfo?.port)) && Number(daemonInfo?.port) > 0
      ? Number(daemonInfo.port)
      : null
    if (!nodeBin || (!socketPath && !port)) {
      reject(new Error('Remote daemon stdio bridge is unavailable (missing node runtime or daemon endpoint)'))
      return
    }
    const useUds = Boolean(socketPath)
    const connectExpr = useUds
      ? 'net.connect(process.argv[1])'
      : 'net.connect(Number(process.argv[1]),"127.0.0.1")'
    const targetArg = useUds ? socketPath : String(port)
    const bridge = [
      'const net=require("net");',
      `const sock=${connectExpr};`,
      'process.stdin.pipe(sock);',
      'sock.pipe(process.stdout);',
      'sock.on("error",e=>{process.stderr.write("bridge:"+e.message+"\\n");process.exit(1)});',
      'process.stdin.on("end",()=>sock.end());',
      'sock.on("end",()=>process.exit(0));',
    ].join('')
    const command = `${shellQuote(nodeBin)} -e ${shellQuote(bridge)} ${shellQuote(targetArg)}`
    conn.exec(command, (err, stream) => {
      if (err) {
        reject(err)
        return
      }
      const stderrChunks = []
      let stderrBytes = 0
      let exitCode = null
      let diagnosticsReported = false

      const getBridgeDiagnostics = () => Buffer.concat(stderrChunks).toString('utf8').trim()

      const reportBridgeFailure = () => {
        if (diagnosticsReported) return
        const diag = getBridgeDiagnostics()
        if (!diag) return
        if (exitCode !== null && exitCode === 0) return
        diagnosticsReported = true
        stream.bridgeDiagnostics = diag
        const bridgeError = new Error(diag)
        bridgeError.code = 'SSH_STDIO_BRIDGE_ERROR'
        bridgeError.bridgeDiagnostics = diag
        stream.bridgeError = bridgeError
        if (stream.listenerCount('error') > 0) {
          stream.emit('error', bridgeError)
        }
      }

      stream.getBridgeDiagnostics = getBridgeDiagnostics
      if (stream.stderr && typeof stream.stderr.on === 'function') {
        stream.stderr.on('data', (chunk) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          if (stderrBytes < MAX_BRIDGE_STDERR_BYTES) {
            const remaining = MAX_BRIDGE_STDERR_BYTES - stderrBytes
            stderrChunks.push(buf.length > remaining ? buf.subarray(0, remaining) : buf)
            stderrBytes += Math.min(buf.length, remaining)
          }
          stream.bridgeDiagnostics = getBridgeDiagnostics()
        })
        stream.stderr.on('error', () => {})
      }

      stream.on('exit', (code) => {
        exitCode = code
        if (code && code !== 0) {
          reportBridgeFailure()
        }
      })
      stream.on('close', () => {
        reportBridgeFailure()
      })

      resolve(stream)
    })
  })
}
