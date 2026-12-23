import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const root = path.join(import.meta.dirname, '..')
const sourceDir = path.join(root, 'node_modules', 'node-pty')
const vendorDir = path.join(root, 'vendor', 'node-pty')

if (!fs.existsSync(path.join(sourceDir, 'package.json'))) {
  console.error('node_modules/node-pty not found. Run `npm install` first (node-pty is a devDependency used as the sync source).')
  process.exit(1)
}

const { version } = JSON.parse(fs.readFileSync(path.join(sourceDir, 'package.json'), 'utf8'))
const prebuildsDir = path.join(sourceDir, 'prebuilds')
const platforms = fs.readdirSync(prebuildsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && /^(?:win32|darwin|linux|freebsd)-.+$/.test(entry.name))
  .map((entry) => entry.name)
  .sort()

if (platforms.length === 0) {
  console.error(`No prebuilt platforms found under ${prebuildsDir}.`)
  process.exit(1)
}

function copyTree(from, to, keep) {
  let files = 0
  let bytes = 0
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (!keep(entry)) continue
    const source = path.join(from, entry.name)
    const target = path.join(to, entry.name)
    if (entry.isDirectory()) {
      const nested = copyTree(source, target, keep)
      files += nested.files
      bytes += nested.bytes
    } else {
      fs.copyFileSync(source, target)
      files += 1
      bytes += fs.statSync(source).size
    }
  }
  return { files, bytes }
}

const linuxTargets = { 'linux-arm64': ['aarch64', 183], 'linux-x64': ['x86_64', 62] }
const rebuildLinux = process.argv.includes('--build-linux')
const previous = JSON.parse(fs.readFileSync(path.join(vendorDir, 'VENDOR.json'), 'utf8'))
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')).packages
if (version !== lock['node_modules/node-pty'].version) throw new Error('node-pty differs from package-lock.json')

function buildLinux(target, output) {
  const zig = process.env.ZIG || 'zig'
  const headers = path.resolve(path.dirname(process.execPath), '../include/node')
  const addon = path.join(root, 'node_modules', 'node-addon-api')
  if (execFileSync(zig, ['version'], { encoding: 'utf8' }).trim() !== '0.14.1') throw new Error('Use Zig 0.14.1')
  if (!fs.existsSync(path.join(headers, 'node_api.h'))) throw new Error(`Missing Node headers in ${headers}`)
  if (JSON.parse(fs.readFileSync(path.join(addon, 'package.json'), 'utf8')).version !== lock['node_modules/node-addon-api'].version) {
    throw new Error('node-addon-api differs from package-lock.json')
  }
  execFileSync(zig, [
    'c++', '-target', `${target}-linux-gnu.2.28`, '-std=c++17', '-O2', '-s', '-fPIC', '-shared',
    '-fvisibility=hidden', '-DNAPI_VERSION=8', '-DNODE_GYP_MODULE_NAME=pty', '-D_FORTIFY_SOURCE=2',
    `-I${headers}`, `-I${addon}`, path.join(sourceDir, 'src/unix/pty.cc'), '-lutil', '-pthread', '-o', output,
  ], { stdio: 'inherit' })
}

function prepareLinux() {
  const binaries = new Map()
  const stage = rebuildLinux ? fs.mkdtempSync(path.join(root, '.tmp-pty-build-')) : null
  try {
    for (const [platform, [target, machine]] of Object.entries(linuxTargets)) {
      const file = stage ? path.join(stage, `${platform}.node`) : path.join(vendorDir, 'prebuilds', platform, 'pty.node')
      if (stage) buildLinux(target, file)
      const data = fs.readFileSync(file)
      const sha256 = createHash('sha256').update(data).digest('hex')
      if (data.readUInt32BE(0) !== 0x7f454c46 || data.readUInt16LE(4) !== 0x0102 || data.readUInt16LE(16) !== 3 || data.readUInt16LE(18) !== machine) {
        throw new Error(`Invalid Linux shared object: ${platform}`)
      }
      if (!stage && (previous.version !== version || previous.linuxSha256?.[platform] !== sha256)) {
        throw new Error(`Stale or modified ${platform} prebuild. Run vendor-node-pty.mjs --build-linux`)
      }
      binaries.set(platform, { data, sha256 })
    }
    return binaries
  } finally {
    if (stage) fs.rmSync(stage, { recursive: true, force: true })
  }
}

const linux = prepareLinux()
for (const dir of ['lib', 'prebuilds']) {
  fs.rmSync(path.join(vendorDir, dir), { recursive: true, force: true })
}

const lib = copyTree(path.join(sourceDir, 'lib'), path.join(vendorDir, 'lib'), (entry) =>
  !entry.name.endsWith('.test.js') && !entry.name.endsWith('.map'))
const prebuilds = copyTree(prebuildsDir, path.join(vendorDir, 'prebuilds'), (entry) =>
  !entry.name.endsWith('.pdb') && !linux.has(entry.name))
for (const [platform, { data }] of linux) {
  const dir = path.join(vendorDir, 'prebuilds', platform)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'pty.node'), data)
  if (!platforms.includes(platform)) platforms.push(platform)
  prebuilds.files++
  prebuilds.bytes += data.length
}
platforms.sort()

for (const platform of platforms) {
  if (!platform.startsWith('darwin-')) continue
  const helper = path.join(vendorDir, 'prebuilds', platform, 'spawn-helper')
  if (fs.existsSync(helper)) {
    try {
      fs.chmodSync(helper, 0o755)
    } catch { /* best-effort */ }
  }
}
fs.copyFileSync(path.join(sourceDir, 'LICENSE'), path.join(vendorDir, 'LICENSE'))

fs.writeFileSync(path.join(vendorDir, 'package.json'), JSON.stringify({
  type: 'commonjs',
  private: true,
  description: 'Vendored node-pty runtime, see README.md. Generated by scripts/vendor-node-pty.mjs.',
}, null, 2) + '\n')

fs.writeFileSync(path.join(vendorDir, 'VENDOR.json'), JSON.stringify({
  source: 'node-pty',
  version,
  platforms,
  linuxSha256: Object.fromEntries(Array.from(linux, ([platform, { sha256 }]) => [platform, sha256])),
  generatedAt: new Date().toISOString(),
}, null, 2) + '\n')

const mb = (bytes) => (bytes / 1048576).toFixed(2) + ' MB'
console.log(`Vendored node-pty@${version}: lib ${lib.files} files (${mb(lib.bytes)}), ` +
  `prebuilds ${platforms.join(', ')} (${prebuilds.files} files, ${mb(prebuilds.bytes)}).`)
