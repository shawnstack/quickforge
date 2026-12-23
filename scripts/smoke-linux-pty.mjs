import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'

assert.equal(process.platform, 'linux')
const require = createRequire(import.meta.url)
const root = path.resolve(process.argv[2] || '.')
const vendor = path.join(root, 'vendor/node-pty')
const pty = require(path.join(vendor, 'lib/index.js'))
const native = path.join(vendor, `prebuilds/linux-${process.arch}/pty.node`)
assert.ok(require.cache[require.resolve(native)], `Expected the bundled binary: ${native}`)

const terminal = pty.spawn('/bin/sh', ['-c', 'test -t 0 && read value && printf "result=%s\\n" "$value" && stty size'], {
  cols: 80, rows: 24, cwd: root, env: { PATH: '/usr/bin:/bin', TERM: 'xterm-256color' },
})
let output = ''
terminal.onData((chunk) => { output += chunk })
const exit = new Promise((resolve) => terminal.onExit(resolve))
const timeout = setTimeout(() => terminal.kill('SIGKILL'), 10000)
try {
  terminal.resize(97, 31)
  terminal.write('quickforge-pty\r')
  const { exitCode, signal } = await exit
  assert.equal(exitCode, 0, `signal=${signal} output=${output}`)
  assert.match(output, /result=quickforge-pty\r?\n31 97\r?\n/)
  console.log(`PTY OK: ${native} (${process.versions.electron ? 'Electron' : 'Node'} ${process.version})`)
} finally {
  clearTimeout(timeout)
}
