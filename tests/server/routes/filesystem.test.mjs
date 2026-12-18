import { Readable } from 'node:stream'
import os from 'node:os'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  handleFilesystemApi,
  isExecutableOrScriptPath,
  isPathWithinRoots,
  openLocalFilesystemPath,
} from '../../../server/routes/filesystem.mjs'

const cleanupPaths = []

function request(method, body) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = method
  req.headers = body === undefined ? {} : { 'content-type': 'application/json' }
  return req
}

function createResponse() {
  const captured = { status: 0, body: '' }
  const res = {
    writeHead(status) {
      captured.status = status
    },
    end(chunk) {
      captured.body = String(chunk || '')
    },
  }
  return { res, captured }
}

function getJson(captured) {
  return JSON.parse(captured.body)
}

function mkdirUrl() {
  return new URL('http://localhost/api/filesystem/mkdir')
}

async function makeBaseDir() {
  const baseDir = path.join(
    os.homedir(),
    `.quickforge-mkdir-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  )
  await fs.mkdir(baseDir, { recursive: true })
  cleanupPaths.push(baseDir)
  return baseDir
}

afterEach(async () => {
  while (cleanupPaths.length > 0) {
    const target = cleanupPaths.pop()
    await fs.rm(target, { recursive: true, force: true }).catch(() => {})
  }
})

describe('filesystem routes', () => {
  it('lists roots without the QuickForge install directory', async () => {
    const { res, captured } = createResponse()
    await handleFilesystemApi(request('GET'), res, new URL('http://localhost/api/filesystem/roots'))
    expect(captured.status).toBe(200)
    const payload = getJson(captured)
    expect(payload.roots.some((root) => root.name === 'QuickForge')).toBe(false)
    const home = payload.roots.find((root) => root.name === 'Home')
    expect(home).toMatchObject({ path: path.resolve(os.homedir()) })
  })

  it('reports the parent path when browsing the home directory', async () => {
    const { res, captured } = createResponse()
    const home = path.resolve(os.homedir())
    const url = new URL(`http://localhost/api/filesystem/directories?path=${encodeURIComponent(home)}`)
    await handleFilesystemApi(request('GET'), res, url)
    expect(captured.status).toBe(200)
    const payload = getJson(captured)
    expect(payload.path).toBe(home)
    expect(payload.parent).toBe(path.dirname(home))
  })

  it('creates a directory under an allowed parent', async () => {
    const baseDir = await makeBaseDir()
    const { res, captured } = createResponse()
    await handleFilesystemApi(request('POST', { parentPath: baseDir, name: 'child' }), res, mkdirUrl())
    expect(captured.status).toBe(200)
    const payload = getJson(captured)
    expect(payload.ok).toBe(true)
    expect(payload.path).toBe(path.join(baseDir, 'child'))
    const stat = await fs.stat(payload.path)
    expect(stat.isDirectory()).toBe(true)
  })

  it('rejects duplicate directory names with 409', async () => {
    const baseDir = await makeBaseDir()
    await handleFilesystemApi(request('POST', { parentPath: baseDir, name: 'dup' }), createResponse().res, mkdirUrl())
    await expect(
      handleFilesystemApi(request('POST', { parentPath: baseDir, name: 'dup' }), createResponse().res, mkdirUrl()),
    ).rejects.toMatchObject({ statusCode: 409 })
  })

  for (const name of ['a/b', 'a\\b', '..', '.', '   ']) {
    it(`rejects invalid directory name ${JSON.stringify(name)} with 400`, async () => {
      const baseDir = await makeBaseDir()
      await expect(
        handleFilesystemApi(request('POST', { parentPath: baseDir, name }), createResponse().res, mkdirUrl()),
      ).rejects.toMatchObject({ statusCode: 400 })
    })
  }

  it('rejects a missing parentPath with 400', async () => {
    await expect(
      handleFilesystemApi(request('POST', { name: 'child' }), createResponse().res, mkdirUrl()),
    ).rejects.toMatchObject({ statusCode: 400 })
  })

  it('rejects a non-existent parentPath with 404 without leaking the host path', async () => {
    const missingParent = path.join(os.homedir(), `.quickforge-mkdir-test-missing-${Date.now()}`)
    try {
      await handleFilesystemApi(request('POST', { parentPath: missingParent, name: 'child' }), createResponse().res, mkdirUrl())
      throw new Error('Expected request to fail')
    } catch (error) {
      expect(error.statusCode).toBe(404)
      expect(error.message).not.toContain(missingParent)
    }
  })

  it('allows creating and listing directories with ..foo names under an allowed root', async () => {
    const baseDir = await makeBaseDir()
    const { res, captured } = createResponse()
    await handleFilesystemApi(request('POST', { parentPath: baseDir, name: '..foo' }), res, mkdirUrl())
    expect(captured.status).toBe(200)
    const dotdotDir = path.join(baseDir, '..foo')
    const list = createResponse()
    await handleFilesystemApi(
      request('GET'),
      list.res,
      new URL(`http://localhost/api/filesystem/directories?path=${encodeURIComponent(dotdotDir)}`),
    )
    expect(list.captured.status).toBe(200)
    expect(isPathWithinRoots(path.join(baseDir, '..foo'), [baseDir])).toBe(true)
    expect(isPathWithinRoots(path.join(baseDir, '..', 'outside'), [baseDir])).toBe(false)
  })

  it('rejects a parentPath outside allowed roots with 403 when constructible', async () => {
    let outsideRoot = null
    if (process.platform === 'win32') {
      for (const letter of ['Q', 'X', 'Y', 'Z', 'I', 'J']) {
        const drive = `${letter}:\\`
        const exists = await fs.stat(drive).then(
          () => true,
          () => false,
        )
        if (!exists) {
          outsideRoot = path.join(drive, '__nope')
          break
        }
      }
    }
    if (!outsideRoot) return
    await expect(
      handleFilesystemApi(request('POST', { parentPath: outsideRoot, name: 'child' }), createResponse().res, mkdirUrl()),
    ).rejects.toMatchObject({ statusCode: 403 })
  })

  it('rejects /api/filesystem/open-local for non-local requests with 403', async () => {
    const openLocalUrl = new URL('http://localhost/api/filesystem/open-local')
    await expect(
      handleFilesystemApi(request('POST', { path: os.homedir() }), createResponse().res, openLocalUrl, { isLocalRequest: false }),
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'LOCAL_OPEN_FORBIDDEN' })
    await expect(
      handleFilesystemApi(request('POST', { path: os.homedir() }), createResponse().res, openLocalUrl),
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'LOCAL_OPEN_FORBIDDEN' })
  })

  it('rejects relative, UNC, control-char, and reserved device paths on open-local', async () => {
    const openLocalUrl = new URL('http://localhost/api/filesystem/open-local')
    for (const invalidPath of ['', 'relative/file.xlsx', '\\\\server\\share\\file.xlsx', '//server/share/file.xlsx', 'C:\\Users\\demo\\a\0b.xlsx', 'C:\\Users\\demo\\CON.xlsx']) {
      await expect(
        handleFilesystemApi(request('POST', { path: invalidPath }), createResponse().res, openLocalUrl, { isLocalRequest: true }),
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'LOCAL_FILE_INVALID_PATH' })
    }
  })

  it('maps missing local paths to 404 without leaking the host path', async () => {
    const missing = path.join(os.homedir(), `.quickforge-missing-open-local-${Date.now()}.xlsx`)
    try {
      await handleFilesystemApi(
        request('POST', { path: missing }),
        createResponse().res,
        new URL('http://localhost/api/filesystem/open-local'),
        { isLocalRequest: true },
      )
      throw new Error('Expected open-local to fail')
    } catch (error) {
      expect(error).toMatchObject({ statusCode: 404, errorCode: 'LOCAL_FILE_NOT_FOUND' })
      expect(error.message).not.toContain(missing)
    }
  })

  it('opens documents via default app, falls back to file manager on failure, and never executes scripts', async () => {
    const baseDir = await makeBaseDir()
    const xlsxFile = path.join(baseDir, '搜索词意图与搜索人数汇总分析.xlsx')
    const batFile = path.join(baseDir, 'danger.bat')
    await fs.writeFile(xlsxFile, 'fake-xlsx')
    await fs.writeFile(batFile, '@echo off\n')

    const openDefaultApp = vi.fn().mockResolvedValue(undefined)
    const openFileManager = vi.fn().mockResolvedValue(undefined)

    const docResult = await openLocalFilesystemPath(xlsxFile, { openDefaultApp, openFileManager })
    expect(docResult).toEqual({ ok: true, opened: 'file', mode: 'default-app' })
    expect(openDefaultApp).toHaveBeenCalledWith(path.resolve(xlsxFile))
    expect(openFileManager).not.toHaveBeenCalled()

    openDefaultApp.mockReset()
    openFileManager.mockReset()
    openDefaultApp.mockRejectedValueOnce(new Error('no association'))
    const fallbackResult = await openLocalFilesystemPath(xlsxFile, { openDefaultApp, openFileManager })
    expect(fallbackResult).toEqual({ ok: true, opened: 'file', mode: 'file-manager' })
    expect(openFileManager).toHaveBeenCalledWith(path.resolve(xlsxFile))

    openDefaultApp.mockReset()
    openFileManager.mockReset()
    expect(isExecutableOrScriptPath(batFile)).toBe(true)
    expect(isExecutableOrScriptPath(xlsxFile)).toBe(false)
    const scriptResult = await openLocalFilesystemPath(batFile, { openDefaultApp, openFileManager })
    expect(scriptResult).toEqual({ ok: true, opened: 'file', mode: 'file-manager' })
    expect(openDefaultApp).not.toHaveBeenCalled()
    expect(openFileManager).toHaveBeenCalledWith(path.resolve(batFile))

    openDefaultApp.mockReset()
    openFileManager.mockReset()
    const dirResult = await openLocalFilesystemPath(baseDir, { openDefaultApp, openFileManager })
    expect(dirResult).toEqual({ ok: true, opened: 'directory', mode: 'file-manager' })
    expect(openDefaultApp).not.toHaveBeenCalled()
    expect(openFileManager).toHaveBeenCalledWith(path.resolve(baseDir))
  })
})
