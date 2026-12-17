import { shellQuote } from './shell-quote.mjs'

/** Bridge the remote daemon socket over an exec channel's stdio, used when the server forbids SSH port forwarding. */
export function openDaemonStreamViaStdio(conn, daemonInfo) {
  return new Promise((resolve, reject) => {
    const nodeBin = daemonInfo.nodeBin
    const socketPath = daemonInfo.socketPath
    if (!nodeBin || !socketPath) {
      reject(new Error('Remote daemon stdio bridge is unavailable (missing node runtime or socket path)'))
      return
    }
    const bridge = [
      'const net=require("net");',
      'const sock=net.connect(process.argv[1]);',
      'process.stdin.pipe(sock);',
      'sock.pipe(process.stdout);',
      'sock.on("error",e=>{process.stderr.write("bridge:"+e.message+"\\n");process.exit(1)});',
      'process.stdin.on("end",()=>sock.end());',
      'sock.on("end",()=>process.exit(0));',
    ].join('')
    const command = `${shellQuote(nodeBin)} -e ${shellQuote(bridge)} ${shellQuote(socketPath)}`
    conn.exec(command, (err, stream) => {
      if (err) {
        reject(err)
        return
      }
      resolve(stream)
    })
  })
}
