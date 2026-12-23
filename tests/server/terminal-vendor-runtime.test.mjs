import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const vendorDir = path.join(root, 'vendor', 'node-pty')

function listVendorFiles() {
  const files = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else files.push(path.relative(vendorDir, full).replaceAll(path.sep, '/'))
    }
  }
  for (const name of ['lib', 'prebuilds']) walk(path.join(vendorDir, name))
  return files
}

describe('vendored node-pty runtime layout', () => {
  it('ships lib entry, commonjs marker, manifest and all platform prebuilds', () => {
    expect(fs.existsSync(path.join(vendorDir, 'lib', 'index.js'))).toBe(true)
    expect(fs.existsSync(path.join(vendorDir, 'lib', 'shared', 'conout.js'))).toBe(true)
    expect(fs.existsSync(path.join(vendorDir, 'lib', 'worker', 'conoutSocketWorker.js'))).toBe(true)

    expect(JSON.parse(fs.readFileSync(path.join(vendorDir, 'package.json'), 'utf8')).type).toBe('commonjs')

    const manifest = JSON.parse(fs.readFileSync(path.join(vendorDir, 'VENDOR.json'), 'utf8'))
    expect(manifest.source).toBe('node-pty')
    expect(manifest.platforms).toEqual(['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-arm64', 'win32-x64'])
    const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'))
    expect(manifest.version).toBe(lock.packages['node_modules/node-pty'].version)
    for (const [platform, machine] of [['linux-arm64', 183], ['linux-x64', 62]]) {
      const data = fs.readFileSync(path.join(vendorDir, 'prebuilds', platform, 'pty.node'))
      expect(data.subarray(0, 6).toString('hex')).toBe('7f454c460201')
      expect(data.readUInt16LE(16)).toBe(3)
      expect(data.readUInt16LE(18)).toBe(machine)
      expect(createHash('sha256').update(data).digest('hex')).toBe(manifest.linuxSha256[platform])
    }
    for (const platform of manifest.platforms) {
      const dir = path.join(vendorDir, 'prebuilds', platform)
      expect(fs.existsSync(path.join(dir, 'pty.node'))).toBe(true)
      if (platform.startsWith('darwin-')) {
        expect(fs.existsSync(path.join(dir, 'spawn-helper'))).toBe(true)
      }
    }
  })

  it('preserves both Linux binaries on resync and refuses stale binaries before replacing any files', () => {
    const fixture = fs.mkdtempSync(path.join(root, '.tmp-pty-sync-'))
    try {
      const script = path.join(fixture, 'scripts/vendor-node-pty.mjs')
      const vendor = path.join(fixture, 'vendor/node-pty')
      const source = path.join(fixture, 'node_modules/node-pty')
      fs.mkdirSync(path.dirname(script))
      fs.copyFileSync(path.join(root, 'scripts/vendor-node-pty.mjs'), script)
      fs.copyFileSync(path.join(root, 'package-lock.json'), path.join(fixture, 'package-lock.json'))
      fs.cpSync(vendorDir, vendor, { recursive: true })
      fs.mkdirSync(path.join(source, 'prebuilds/win32-x64'), { recursive: true })
      fs.mkdirSync(path.join(source, 'lib'))
      for (const name of ['package.json', 'LICENSE']) fs.copyFileSync(path.join(root, 'node_modules/node-pty', name), path.join(source, name))
      const sync = () => spawnSync(process.execPath, [script], { cwd: fixture, encoding: 'utf8' })
      const result = sync()
      expect(result.status, result.stderr).toBe(0)
      for (const platform of ['linux-x64', 'linux-arm64']) {
        const file = path.join('prebuilds', platform, 'pty.node')
        expect(fs.readFileSync(path.join(vendor, file)).equals(fs.readFileSync(path.join(vendorDir, file)))).toBe(true)
      }
      fs.appendFileSync(path.join(vendor, 'prebuilds/linux-x64/pty.node'), 'changed')
      fs.writeFileSync(path.join(vendor, 'lib/index.js'), 'previous')
      const failed = sync()
      expect(failed.status).not.toBe(0)
      expect(failed.stderr).toContain('Stale or modified linux-x64')
      expect(fs.readFileSync(path.join(vendor, 'lib/index.js'), 'utf8')).toBe('previous')
    } finally {
      fs.rmSync(fixture, { recursive: true, force: true })
    }
  })

  it('keeps license texts for upstream and bundled third-party binaries', () => {
    expect(fs.existsSync(path.join(vendorDir, 'LICENSE'))).toBe(true)
    for (const name of ['README.md', 'winpty-LICENSE.txt', 'conpty-LICENSE.txt', 'linux-runtime-LICENSE.txt']) {
      expect(fs.existsSync(path.join(vendorDir, 'licenses', name))).toBe(true)
    }
  })

  it('excludes debug symbols, tests and sourcemaps', () => {
    const files = listVendorFiles()
    expect(files.length).toBeGreaterThan(0)
    expect(files.some((f) => f.endsWith('.pdb'))).toBe(false)
    expect(files.some((f) => f.endsWith('.test.js') || f.endsWith('.map'))).toBe(false)
  })
})

const hasVendoredPrebuild = ['x64', 'arm64'].includes(process.arch)
  && (['win32', 'darwin'].includes(process.platform)
    || (process.platform === 'linux' && Boolean(process.report.getReport().header.glibcVersionRuntime)))

describe('terminal reconnect grace parsing', () => {
  it('falls back to 30 minutes for missing, invalid, or non-positive values and clamps short values', async () => {
    const { resolveTerminalReconnectGraceMs } = await import('../../server/terminal/terminal-manager.mjs')
    expect(resolveTerminalReconnectGraceMs(undefined)).toBe(30 * 60 * 1000)
    expect(resolveTerminalReconnectGraceMs('')).toBe(30 * 60 * 1000)
    expect(resolveTerminalReconnectGraceMs('not-a-number')).toBe(30 * 60 * 1000)
    expect(resolveTerminalReconnectGraceMs('0')).toBe(30 * 60 * 1000)
    expect(resolveTerminalReconnectGraceMs('-5000')).toBe(30 * 60 * 1000)
    expect(resolveTerminalReconnectGraceMs('250')).toBe(1000)
    expect(resolveTerminalReconnectGraceMs('120000')).toBe(120000)
  })
})

describe.skipIf(!hasVendoredPrebuild)('terminal-manager vendored pty loading', () => {
  it('resolves the vendor entry path inside the package', async () => {
    const { vendoredPtyEntryPath } = await import('../../server/terminal/terminal-manager.mjs')
    const entry = vendoredPtyEntryPath()
    expect(entry).toBe(path.join(vendorDir, 'lib', 'index.js'))
  })

  it('enables the terminal via the vendored runtime, not a node_modules copy', async () => {
    const { terminalCapabilities, vendoredPtyEntryPath } = await import('../../server/terminal/terminal-manager.mjs')
    const capabilities = await terminalCapabilities()
    expect(capabilities.enabled).toBe(true)
    expect(require.cache[vendoredPtyEntryPath()]).toBeTruthy()
  })
})
