import { describe, expect, it } from 'vitest'
import {
  AUTOSTART_HIDDEN_ARGUMENT,
  buildLoginItemQuery,
  buildLoginItemSettings,
  isAutostartSupported,
  parseAutostartRequest,
  resolveLoginItemPath,
  shouldStartHidden,
} from '../../desktop/autostart-contract.mjs'

describe('desktop autostart IPC contract', () => {
  it('accepts only the two whitelisted requests', () => {
    expect(parseAutostartRequest({ type: 'get-state' })).toEqual({ type: 'get-state' })
    expect(parseAutostartRequest({ type: 'set-enabled', enabled: true })).toEqual({ type: 'set-enabled', enabled: true })
    expect(parseAutostartRequest({ type: 'set-enabled', enabled: false })).toEqual({ type: 'set-enabled', enabled: false })
  })

  it('never lets the renderer choose what gets started at login', () => {
    expect(parseAutostartRequest({ type: 'set-enabled', enabled: true, path: 'C:\\evil.exe' })).toBeNull()
    expect(parseAutostartRequest({ type: 'set-enabled', enabled: true, args: ['--x'] })).toBeNull()
    expect(parseAutostartRequest({ type: 'get-state', path: 'C:\\evil.exe' })).toBeNull()
    expect(parseAutostartRequest({ type: 'set-enabled' })).toBeNull()
    expect(parseAutostartRequest({ type: 'set-enabled', enabled: 'yes' })).toBeNull()
    expect(parseAutostartRequest({ type: 'open', enabled: true })).toBeNull()
    expect(parseAutostartRequest(null)).toBeNull()
    expect(parseAutostartRequest([])).toBeNull()
    expect(parseAutostartRequest('get-state')).toBeNull()
  })
})

describe('desktop autostart login item parameters', () => {
  it('supports only the platforms where Electron can read and write a login item', () => {
    expect(isAutostartSupported('win32')).toBe(true)
    expect(isAutostartSupported('darwin')).toBe(true)
    expect(isAutostartSupported('linux')).toBe(false)
  })

  it('prefers the portable launcher over the throwaway unpacked path', () => {
    expect(resolveLoginItemPath({
      executablePath: 'C:\\Users\\me\\AppData\\Local\\Temp\\2b93\\QuickForge.exe',
      portableExecutableFile: 'D:\\Apps\\QuickForge-Portable.exe',
    })).toBe('D:\\Apps\\QuickForge-Portable.exe')
    expect(resolveLoginItemPath({ executablePath: 'C:\\App\\QuickForge.exe', portableExecutableFile: '' }))
      .toBe('C:\\App\\QuickForge.exe')
    expect(resolveLoginItemPath({})).toBe('')
  })

  it('writes the hidden-launch argument on Windows and reads back with the exact same parameters', () => {
    const executablePath = 'C:\\App\\QuickForge.exe'
    const written = buildLoginItemSettings({ enabled: true, platform: 'win32', executablePath })
    expect(written).toEqual({ openAtLogin: true, path: executablePath, args: [AUTOSTART_HIDDEN_ARGUMENT] })

    const query = buildLoginItemQuery({ platform: 'win32', executablePath })
    expect(query).toEqual({ path: written.path, args: written.args })
  })

  it('keeps path and args when disabling so the same entry is removed', () => {
    const executablePath = 'C:\\App\\QuickForge.exe'
    const removed = buildLoginItemSettings({ enabled: false, platform: 'win32', executablePath })
    expect(removed).toEqual({ openAtLogin: false, path: executablePath, args: [AUTOSTART_HIDDEN_ARGUMENT] })
  })

  it('uses the plain login-item flag on macOS', () => {
    expect(buildLoginItemSettings({ enabled: true, platform: 'darwin', executablePath: '/Applications/QuickForge.app' }))
      .toEqual({ openAtLogin: true })
    expect(buildLoginItemQuery({ platform: 'darwin', executablePath: '/Applications/QuickForge.app' })).toEqual({})
  })
})

describe('desktop autostart startup visibility', () => {
  it('stays in the tray when the login item launched it with the hidden argument', () => {
    expect(shouldStartHidden({ platform: 'win32', argv: ['QuickForge.exe', AUTOSTART_HIDDEN_ARGUMENT] })).toBe(true)
  })

  it('does not trust the Windows login-item flag for visibility', () => {
    expect(shouldStartHidden({
      platform: 'win32',
      argv: ['QuickForge.exe'],
      loginItemSettings: { wasOpenedAtLogin: true },
    })).toBe(false)
  })

  it('reads wasOpenedAtLogin on macOS', () => {
    expect(shouldStartHidden({
      platform: 'darwin',
      argv: ['/Applications/QuickForge.app/Contents/MacOS/QuickForge'],
      loginItemSettings: { wasOpenedAtLogin: true },
    })).toBe(true)
    expect(shouldStartHidden({ platform: 'darwin', argv: [], loginItemSettings: { wasOpenedAtLogin: false } })).toBe(false)
    expect(shouldStartHidden({})).toBe(false)
  })
})
