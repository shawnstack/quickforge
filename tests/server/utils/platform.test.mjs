import { EventEmitter } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  createExternalAppEnv,
  createFileManagerOpenArgs,
  createVSCodeOpenArgs,
  openFileWithDefaultApp,
  openPathInFileManager,
  shouldHideVSCodeLauncherWindow,
} from '../../../server/utils/platform.mjs'

describe('file manager open arguments', () => {
  it('opens directories directly on every platform', () => {
    expect(createFileManagerOpenArgs('C:\\cache\\global\\tmp\\conversations\\s1', true, 'win32'))
      .toEqual(['"C:\\cache\\global\\tmp\\conversations\\s1"'])
    expect(createFileManagerOpenArgs('/tmp/conversations/s1', true, 'darwin'))
      .toEqual(['/tmp/conversations/s1'])
    expect(createFileManagerOpenArgs('/tmp/conversations/s1', true, 'linux'))
      .toEqual(['/tmp/conversations/s1'])
  })

  it('reveals files at their location and keeps Windows /select, outside quotes', () => {
    expect(createFileManagerOpenArgs('C:\\cache\\global\\tmp\\conversations\\s1\\pasted-content.txt', false, 'win32'))
      .toEqual(['/select,"C:\\cache\\global\\tmp\\conversations\\s1\\pasted-content.txt"'])
    expect(createFileManagerOpenArgs('C:\\Users\\demo\\.quickforge\\memory\\notes\\构建要 9 秒, 别漏.md', false, 'win32'))
      .toEqual(['/select,"C:\\Users\\demo\\.quickforge\\memory\\notes\\构建要 9 秒, 别漏.md"'])
    expect(createFileManagerOpenArgs('/tmp/conversations/s1/pasted-content.txt', false, 'darwin'))
      .toEqual(['-R', '/tmp/conversations/s1/pasted-content.txt'])
    expect(createFileManagerOpenArgs('/tmp/conversations/s1/pasted-content.txt', false, 'linux'))
      .toEqual(['/tmp/conversations/s1'])
  })
})

describe('openPathInFileManager', () => {
  const tempDirs = []

  afterEach(async () => {
    while (tempDirs.length > 0) {
      await rm(tempDirs.pop(), { recursive: true, force: true })
    }
  })

  async function makeTempNote(fileName) {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'qf-platform-open-'))
    tempDirs.push(dir)
    const file = path.join(dir, fileName)
    await writeFile(file, '# test\n', 'utf8')
    return { dir, file }
  }

  it('uses Win32 Shell reveal via hidden STA PowerShell on Windows for files with spaces and commas', async () => {
    const { file } = await makeTempNote('构建要 9 秒, 别漏.md')
    const calls = []
    const launch = (command, args, options) => {
      calls.push({ command, args, options })
      const child = new EventEmitter()
      queueMicrotask(() => child.emit('close', 0))
      return child
    }

    await openPathInFileManager(file, { platform: 'win32', launch })

    expect(calls).toHaveLength(1)
    expect(calls[0].command.toLowerCase()).toContain('powershell.exe')
    expect(calls[0].args).toContain('-STA')
    expect(calls[0].args).toContain('-EncodedCommand')
    expect(calls[0].options.windowsHide).toBe(true)
    expect(calls[0].options.shell).toBe(false)
    expect(calls[0].options.env.QUICKFORGE_FILE_MANAGER_TARGET).toBe(path.resolve(file))
    expect(calls[0].options.env.QUICKFORGE_FILE_MANAGER_IS_DIR).toBe('0')
  })

  it('marks directories with QUICKFORGE_FILE_MANAGER_IS_DIR=1 on Windows', async () => {
    const { dir } = await makeTempNote('note.md')
    const calls = []
    const launch = (command, args, options) => {
      calls.push({ command, args, options })
      const child = new EventEmitter()
      queueMicrotask(() => child.emit('close', 0))
      return child
    }

    await openPathInFileManager(dir, { platform: 'win32', launch })

    expect(calls).toHaveLength(1)
    expect(calls[0].options.env.QUICKFORGE_FILE_MANAGER_TARGET).toBe(path.resolve(dir))
    expect(calls[0].options.env.QUICKFORGE_FILE_MANAGER_IS_DIR).toBe('1')
  })

  it('falls back to explorer.exe with windowsVerbatimArguments when PowerShell reveal fails', async () => {
    const { file } = await makeTempNote('带空格 的笔记.md')
    const calls = []
    const launch = (command, args, options) => {
      calls.push({ command, args, options })
      const child = new EventEmitter()
      child.unref = () => {}
      if (calls.length === 1) {
        queueMicrotask(() => child.emit('close', 1))
      } else {
        queueMicrotask(() => child.emit('spawn'))
      }
      return child
    }

    await openPathInFileManager(file, { platform: 'win32', launch })

    expect(calls).toHaveLength(2)
    expect(calls[1].command).toBe('explorer.exe')
    expect(calls[1].args).toEqual([`/select,"${path.resolve(file)}"`])
    expect(calls[1].options.windowsVerbatimArguments).toBe(true)
    expect(calls[1].options.shell).toBe(false)
  })

  it('spawns open -R on macOS and xdg-open parent dir on Linux', async () => {
    const { dir, file } = await makeTempNote('space note.md')
    const calls = []
    const launch = (command, args, options) => {
      calls.push({ command, args, options })
      const child = new EventEmitter()
      child.unref = () => {}
      queueMicrotask(() => child.emit('spawn'))
      return child
    }

    await openPathInFileManager(file, { platform: 'darwin', launch })
    await openPathInFileManager(file, { platform: 'linux', launch })

    expect(calls[0].command).toBe('open')
    expect(calls[0].args).toEqual(['-R', path.resolve(file)])
    expect(calls[0].options.windowsVerbatimArguments).toBeUndefined()
    expect(calls[1].command).toBe('xdg-open')
    expect(calls[1].args).toEqual([path.resolve(dir)])
  })
})

describe('openFileWithDefaultApp', () => {
  it('opens local files on Windows via ShellExecute env var without shell interpolation', async () => {
    const calls = []
    const launch = (command, args, options) => {
      calls.push({ command, args, options })
      const child = new EventEmitter()
      queueMicrotask(() => child.emit('close', 0))
      return child
    }
    const target = 'C:\\Users\\xiaohao\\Desktop\\搜索词意图与搜索人数汇总分析.xlsx'

    await openFileWithDefaultApp(target, { platform: 'win32', launch })

    expect(calls).toHaveLength(1)
    expect(calls[0].command.toLowerCase()).toContain('powershell.exe')
    expect(calls[0].options.shell).toBe(false)
    expect(calls[0].options.windowsHide).toBe(true)
    expect(calls[0].options.env.QUICKFORGE_OPEN_FILE).toBe(path.resolve(target))
  })

  it('opens on macOS via /usr/bin/open and falls back from gio to xdg-open on Linux when gio is missing', async () => {
    const calls = []
    const launch = (command, args, options) => {
      calls.push({ command, args, options })
      const child = new EventEmitter()
      if (command === 'gio') {
        const err = Object.assign(new Error('spawn gio ENOENT'), { code: 'ENOENT' })
        queueMicrotask(() => child.emit('error', err))
      } else {
        queueMicrotask(() => child.emit('close', 0))
      }
      return child
    }

    await openFileWithDefaultApp('/tmp/report.xlsx', { platform: 'darwin', launch })
    await openFileWithDefaultApp('/tmp/report.xlsx', { platform: 'linux', launch })

    expect(calls[0].command).toBe('/usr/bin/open')
    expect(calls[0].args).toEqual([path.resolve('/tmp/report.xlsx')])
    expect(calls[1].command).toBe('gio')
    expect(calls[1].args).toEqual(['open', path.resolve('/tmp/report.xlsx')])
    expect(calls[2].command).toBe('xdg-open')
    expect(calls[2].args).toEqual([path.resolve('/tmp/report.xlsx')])
  })
})

describe('external application environment', () => {
  it('removes Electron runtime flags before launching VS Code', () => {
    const source = {
      ELECTRON_RUN_AS_NODE: '1',
      ELECTRON_NO_ATTACH_CONSOLE: '1',
      ATOM_SHELL_INTERNAL_RUN_AS_NODE: '1',
      PATH: 'example-path',
      QUICKFORGE_PORT: '5176',
    }

    expect(createExternalAppEnv(source)).toEqual({
      PATH: 'example-path',
      QUICKFORGE_PORT: '5176',
    })
    expect(source.ELECTRON_RUN_AS_NODE).toBe('1')
  })

  it('reuses the existing VS Code window on Windows', () => {
    expect(createVSCodeOpenArgs('D:\\quickforge', 'win32')).toEqual(['--reuse-window', 'D:\\quickforge'])
    expect(createVSCodeOpenArgs('/workspace', 'linux')).toEqual(['/workspace'])
  })

  it('only hides the Windows command fallback launcher', () => {
    expect(shouldHideVSCodeLauncherWindow('cmd.exe', 'win32')).toBe(true)
    expect(shouldHideVSCodeLauncherWindow('C:\\Windows\\System32\\cmd.exe', 'win32')).toBe(true)
    expect(shouldHideVSCodeLauncherWindow('C:\\Users\\example\\Code.exe', 'win32')).toBe(false)
    expect(shouldHideVSCodeLauncherWindow('code', 'linux')).toBe(false)
  })
})
