import os from 'node:os'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { sendJson, readJsonBody } from '../utils/response.mjs'
import { pathExists, assertDirectory } from '../utils/workspace.mjs'
import { openFileWithDefaultApp, openPathInFileManager } from '../utils/platform.mjs'

const EXECUTABLE_OR_SCRIPT_EXTENSIONS = new Set([
  '.exe', '.msi', '.msp', '.bat', '.cmd', '.com', '.scr', '.pif',
  '.ps1', '.psm1', '.psd1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh',
  '.hta', '.cpl', '.msc', '.reg', '.lnk', '.url', '.inf', '.jar',
  '.app', '.command', '.tool', '.pkg', '.dmg',
  '.sh', '.bash', '.zsh', '.csh', '.ksh', '.run', '.appimage', '.desktop',
])

const WINDOWS_RESERVED_DEVICE_RE = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i

const __filename = fileURLToPath(import.meta.url)
const projectRoot = path.resolve(path.dirname(__filename), '../..')
let _activeWorkspaceRoot = projectRoot

export function setActiveWorkspaceRootForFilesystem(root) {
  _activeWorkspaceRoot = path.resolve(root)
}

async function getFilesystemRoots() {
  const roots = []
  const addRoot = async (name, rootPath) => {
    if (!rootPath) return
    const resolved = path.resolve(rootPath)
    if (!(await pathExists(resolved))) return
    if (roots.some((entry) => path.resolve(entry.path) === resolved)) return
    roots.push({ name, path: resolved })
  }

  const home = os.homedir()
  await addRoot('Home', home)
  await addRoot('Desktop', path.join(home, 'Desktop'))
  await addRoot('Documents', path.join(home, 'Documents'))
  await addRoot('Current project', _activeWorkspaceRoot)

  if (process.platform === 'win32') {
    for (let code = 65; code <= 90; code += 1) {
      const drive = `${String.fromCharCode(code)}:\\`
      await addRoot(drive, drive)
    }
  } else {
    await addRoot('Filesystem', '/')
    if (process.platform === 'darwin' && (await pathExists('/Volumes'))) {
      const volumes = await fs.readdir('/Volumes', { withFileTypes: true }).catch(() => [])
      for (const volume of volumes) {
        if (volume.isDirectory() || volume.isSymbolicLink()) {
          await addRoot(volume.name, path.join('/Volumes', volume.name))
        }
      }
    }
  }

  return roots
}

export function isPathWithinRoots(resolved, allowedRoots) {
  return allowedRoots.some((root) => {
    const rel = path.relative(root, resolved)
    return rel === '' || (
      rel !== '..'
      && !rel.startsWith(`..${path.sep}`)
      && !rel.startsWith('../')
      && !rel.startsWith('..\\')
      && !path.isAbsolute(rel)
    )
  })
}

async function getAllowedRootPaths() {
  const roots = await getFilesystemRoots()
  const allowedRootPaths = roots.map((r) => path.resolve(r.path))
  allowedRootPaths.push(os.homedir())
  return allowedRootPaths
}

async function listFilesystemDirectories(inputPath, allowedRoots) {
  const requestedPath = String(inputPath || os.homedir())
  const resolved = path.resolve(requestedPath)

  if (!isPathWithinRoots(resolved, allowedRoots)) {
    const error = new Error('Access denied: path is outside allowed roots')
    error.statusCode = 403
    throw error
  }

  await assertDirectory(resolved)

  const entries = await fs.readdir(resolved, { withFileTypes: true }).catch((error) => {
    error.statusCode = error?.code === 'EACCES' || error?.code === 'EPERM' ? 403 : 400
    throw error
  })

  const directories = entries
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => ({ name: entry.name, path: path.join(resolved, entry.name) }))
    .sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }))

  const parsed = path.parse(resolved)
  const parent = resolved === parsed.root ? null : path.dirname(resolved)
  return { path: resolved, parent, directories }
}

async function createFilesystemDirectory(parentPath, name, allowedRoots) {
  const parent = String(parentPath || '').trim()
  if (!parent) {
    const error = new Error('parentPath is required')
    error.statusCode = 400
    throw error
  }

  const trimmed = String(name || '').trim()
  if (
    !trimmed
    || trimmed.includes('/')
    || trimmed.includes('\\')
    || trimmed === '.'
    || trimmed === '..'
    || trimmed.includes('\0')
  ) {
    const error = new Error('Invalid directory name')
    error.statusCode = 400
    throw error
  }

  const resolvedParent = path.resolve(parent)
  if (!isPathWithinRoots(resolvedParent, allowedRoots)) {
    const error = new Error('Access denied: path is outside allowed roots')
    error.statusCode = 403
    throw error
  }

  try {
    await assertDirectory(resolvedParent)
  } catch {
    const error = new Error('Parent directory does not exist')
    error.statusCode = 404
    throw error
  }

  const target = path.join(resolvedParent, trimmed)
  try {
    await fs.mkdir(target, { recursive: false })
  } catch (mkdirError) {
    if (mkdirError?.code === 'EEXIST') {
      const error = new Error('Directory already exists')
      error.statusCode = 409
      throw error
    }
    if (mkdirError?.code === 'EACCES' || mkdirError?.code === 'EPERM') {
      const error = new Error('Access denied: cannot create directory')
      error.statusCode = 403
      throw error
    }
    throw mkdirError
  }

  return { ok: true, path: target }
}

/** Return true when launching the file via OS ShellExecute could execute code or scripts directly. */
export function isExecutableOrScriptPath(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase()
  return EXECUTABLE_OR_SCRIPT_EXTENSIONS.has(ext)
}

function validateLocalOpenPath(inputPath) {
  if (typeof inputPath !== 'string' || !inputPath.trim()) {
    throw Object.assign(new Error('path is required'), { statusCode: 400, errorCode: 'LOCAL_FILE_INVALID_PATH' })
  }
  const trimmed = inputPath.trim()
  if (trimmed.includes('\0') || Array.from(trimmed).some((ch) => ch.charCodeAt(0) < 32)) {
    throw Object.assign(new Error('Invalid file path'), { statusCode: 400, errorCode: 'LOCAL_FILE_INVALID_PATH' })
  }
  if (/^[\\/]{2}/.test(trimmed)) {
    throw Object.assign(new Error('Network UNC paths are not allowed'), { statusCode: 400, errorCode: 'LOCAL_FILE_INVALID_PATH' })
  }
  const isWinDrive = /^[A-Za-z]:[\\/]/.test(trimmed)
  if (!isWinDrive && !path.isAbsolute(trimmed)) {
    throw Object.assign(new Error('Absolute path is required'), { statusCode: 400, errorCode: 'LOCAL_FILE_INVALID_PATH' })
  }
  if (process.platform === 'win32' || isWinDrive) {
    const tail = trimmed.replace(/^[A-Za-z]:(?=[\\/])/, '')
    if (tail.includes(':') || tail.split(/[\\/]/).some((part) => WINDOWS_RESERVED_DEVICE_RE.test(part))) {
      throw Object.assign(new Error('Invalid file path'), { statusCode: 400, errorCode: 'LOCAL_FILE_INVALID_PATH' })
    }
  }
  return trimmed
}

/** Open an arbitrary local file or directory on this machine; executables and scripts reveal in file manager instead of running. */
export async function openLocalFilesystemPath(inputPath, openers = {}) {
  const validated = validateLocalOpenPath(inputPath)
  const resolved = path.resolve(validated)
  let stat
  try {
    stat = await fs.stat(resolved)
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      throw Object.assign(new Error('File not found'), { statusCode: 404, errorCode: 'LOCAL_FILE_NOT_FOUND' })
    }
    if (error?.code === 'EACCES' || error?.code === 'EPERM') {
      throw Object.assign(new Error('Permission denied'), { statusCode: 403, errorCode: 'LOCAL_FILE_PERMISSION_DENIED' })
    }
    throw error
  }

  const openFileManager = openers.openFileManager ?? openPathInFileManager
  const openDefaultApp = openers.openDefaultApp ?? openFileWithDefaultApp

  if (stat.isDirectory()) {
    await openFileManager(resolved)
    return { ok: true, opened: 'directory', mode: 'file-manager' }
  }
  if (!stat.isFile()) {
    throw Object.assign(new Error('Path is not a file or directory'), { statusCode: 400, errorCode: 'LOCAL_FILE_INVALID_PATH' })
  }
  if (isExecutableOrScriptPath(resolved)) {
    await openFileManager(resolved)
    return { ok: true, opened: 'file', mode: 'file-manager' }
  }
  try {
    await openDefaultApp(resolved)
    return { ok: true, opened: 'file', mode: 'default-app' }
  } catch {
    await openFileManager(resolved)
    return { ok: true, opened: 'file', mode: 'file-manager' }
  }
}

export async function handleFilesystemApi(req, res, url, requestContext = {}) {
  if (req.method === 'GET' && url.pathname === '/api/filesystem/roots') {
    sendJson(res, 200, { roots: await getFilesystemRoots() })
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/filesystem/directories') {
    sendJson(res, 200, await listFilesystemDirectories(url.searchParams.get('path'), await getAllowedRootPaths()))
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/filesystem/mkdir') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await createFilesystemDirectory(body?.parentPath, body?.name, await getAllowedRootPaths()))
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/filesystem/open-local') {
    if (requestContext.isLocalRequest !== true) {
      throw Object.assign(
        new Error('Opening local files is only allowed from this computer'),
        { statusCode: 403, errorCode: 'LOCAL_OPEN_FORBIDDEN' },
      )
    }
    const body = await readJsonBody(req, 16 * 1024)
    sendJson(res, 200, await openLocalFilesystemPath(body?.path))
    return
  }

  const error = new Error('Not found')
  error.statusCode = 404
  throw error
}
