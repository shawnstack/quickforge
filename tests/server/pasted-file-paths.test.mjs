import { Readable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import {
  PASTED_FILE_PATHS_MAX_OUTPUT_BYTES,
  PASTED_FILE_PATHS_TIMEOUT_MS,
  POWERSHELL_FILE_DROP_COMMAND,
  assertPastedFilePathsRequest,
  matchPastedFilePaths,
  readPastedFilePaths,
  resolvePastedFilePaths,
} from '../../server/pasted-file-paths.mjs'
import { handleSystemApi } from '../../server/routes/system.mjs'

function request(body, headers = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = 'POST'
  req.headers = headers
  req.socket = { remoteAddress: '127.0.0.1' }
  return req
}

function response() {
  return {
    status: undefined,
    body: '',
    writeHead(status) { this.status = status },
    end(body = '') { this.body += body },
  }
}

const browserHeaders = {
  host: '127.0.0.1:5176',
  origin: 'http://127.0.0.1:5176',
  referer: 'http://127.0.0.1:5176/',
  'x-quickforge-action': 'paste-file-paths',
}
const requestContext = { port: 5176, vitePort: 5176 }

function execResult(stdout) {
  return vi.fn(async (_file, _args, options) => ({ stdout, stderr: '' , options }))
}

describe('pasted file path server contract', () => {
  it('returns exact ordered whole-batch paths only when every basename matches', () => {
    expect(matchPastedFilePaths(['a.txt', 'two words.txt'], [
      'C:\\tmp\\a.txt',
      'D:\\drop\\two words.txt',
    ])).toEqual({ paths: ['C:\\tmp\\a.txt', 'D:\\drop\\two words.txt'] })
    expect(matchPastedFilePaths(['a.txt', 'b.txt'], ['C:\\tmp\\a.txt', 'D:\\drop\\wrong.txt'])).toEqual({ paths: [] })
    expect(matchPastedFilePaths(['a.txt', 'b.txt'], ['C:\\tmp\\a.txt'])).toEqual({ paths: [] })
    expect(matchPastedFilePaths(['a.txt', 'a.txt'], ['C:\\tmp\\a.txt', 'D:\\drop\\a.txt'])).toEqual({ paths: ['C:\\tmp\\a.txt', 'D:\\drop\\a.txt'] })
  })

  it('rejects non-basename names and does not invoke clipboard access for invalid batches', async () => {
    const readFilePaths = vi.fn()
    await expect(resolvePastedFilePaths(['..\\secret.txt'], { readFilePaths })).resolves.toEqual({ paths: [] })
    await expect(resolvePastedFilePaths(['C:\\secret.txt'], { readFilePaths })).resolves.toEqual({ paths: [] })
    await expect(resolvePastedFilePaths([], { readFilePaths })).resolves.toEqual({ paths: [] })
    expect(readFilePaths).not.toHaveBeenCalled()
  })

  it('uses only the fixed absolute Windows PowerShell file-drop command with bounds', async () => {
    const execFileImpl = execResult('["C:\\\\drop\\\\a.txt"]')
    const paths = await readPastedFilePaths({
      platform: 'win32',
      env: { SystemRoot: 'C:\\Windows' },
      execFileImpl,
    })
    expect(paths).toEqual(['C:\\drop\\a.txt'])
    const [file, args, options] = execFileImpl.mock.calls[0]
    expect(file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(args).toEqual([
      '-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-Command',
      POWERSHELL_FILE_DROP_COMMAND,
    ])
    expect(POWERSHELL_FILE_DROP_COMMAND).toContain('DataFormats]::FileDrop')
    expect(POWERSHELL_FILE_DROP_COMMAND).not.toContain('$args')
    expect(options).toMatchObject({ shell: false, windowsHide: true, timeout: PASTED_FILE_PATHS_TIMEOUT_MS, maxBuffer: PASTED_FILE_PATHS_MAX_OUTPUT_BYTES })
  })

  it('returns empty on unsupported platform, malformed output, timeout, and concurrent reads', async () => {
    const execFileImpl = vi.fn()
    await expect(readPastedFilePaths({ platform: 'linux', execFileImpl })).resolves.toEqual([])
    await expect(readPastedFilePaths({ platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, execFileImpl: execResult('not-json') })).resolves.toEqual([])
    await expect(readPastedFilePaths({ platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, execFileImpl: vi.fn(async () => { throw new Error('path must not appear in logs') }) })).resolves.toEqual([])

    let release
    const pending = new Promise((resolve) => { release = resolve })
    const concurrentExec = vi.fn(() => pending)
    const first = readPastedFilePaths({ platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, execFileImpl: concurrentExec })
    await expect(readPastedFilePaths({ platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, execFileImpl: concurrentExec })).resolves.toEqual([])
    release({ stdout: '[]' })
    await expect(first).resolves.toEqual([])
    expect(concurrentExec).toHaveBeenCalledOnce()
  })

  it('requires a loopback socket, exact loopback Host, same-origin browser headers, and action header', () => {
    const valid = request(undefined, browserHeaders)
    expect(() => assertPastedFilePathsRequest(valid, requestContext)).not.toThrow()

    for (const mutation of [
      { ...browserHeaders, host: 'evil.example:5176' },
      { ...browserHeaders, origin: 'https://127.0.0.1:5176' },
      { ...browserHeaders, origin: 'http://127.0.0.1:32176' },
      { ...browserHeaders, referer: 'http://localhost:5176/' },
      { ...browserHeaders, referer: 'http://127.0.0.1:5176/share/example' },
      { ...browserHeaders, 'sec-fetch-site': 'cross-site' },
      { ...browserHeaders, origin: 'http://localhost:5176', referer: 'http://localhost:5176/' },
      { ...browserHeaders, 'x-forwarded-for': '127.0.0.1' },
      { ...browserHeaders, 'x-quickforge-action': 'other' },
    ]) {
      expect(() => assertPastedFilePathsRequest(request(undefined, mutation), requestContext)).toThrow()
    }

    const remote = request(undefined, browserHeaders)
    remote.socket.remoteAddress = '192.168.1.2'
    expect(() => assertPastedFilePathsRequest(remote, requestContext)).toThrowError(/same-origin/)
  })

  it('serves POST /api/system/pasted-file-paths and never exposes reader errors', async () => {
    const res = response()
    const readFilePaths = vi.fn(async () => ['C:\\tmp\\a.txt', 'C:\\tmp\\b.txt'])
    await handleSystemApi(
      request({ names: ['a.txt', 'b.txt'] }, browserHeaders),
      res,
      new URL('http://127.0.0.1:5176/api/system/pasted-file-paths'),
      { ...requestContext, readFilePaths },
    )
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ paths: ['C:\\tmp\\a.txt', 'C:\\tmp\\b.txt'] })
    expect(readFilePaths).toHaveBeenCalledOnce()

    const mismatchRes = response()
    await handleSystemApi(
      request({ names: ['a.txt', 'wrong.txt'] }, browserHeaders),
      mismatchRes,
      new URL('http://127.0.0.1:5176/api/system/pasted-file-paths'),
      { ...requestContext, readFilePaths },
    )
    expect(JSON.parse(mismatchRes.body)).toEqual({ paths: [] })

    const errorRes = response()
    const errorPath = 'C:\\private\\do-not-leak.txt'
    await handleSystemApi(
      request({ names: ['do-not-leak.txt'] }, browserHeaders),
      errorRes,
      new URL('http://127.0.0.1:5176/api/system/pasted-file-paths'),
      { ...requestContext, readFilePaths: vi.fn(async () => { throw new Error(`clipboard failure: ${errorPath}`) }) },
    )
    expect(errorRes.status).toBe(200)
    expect(JSON.parse(errorRes.body)).toEqual({ paths: [] })
    expect(errorRes.body).not.toContain(errorPath)
  })
})
