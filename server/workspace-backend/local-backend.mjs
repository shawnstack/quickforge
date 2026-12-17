import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import {
  resolveWorkspacePath,
  toWorkspaceRelative,
  assertSafeWorkspacePath,
} from '../utils/workspace.mjs'
import { getPathOps } from './path-ops.mjs'

function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

/** Create a LocalWorkspaceBackend wrapping host filesystem primitives. */
export function createLocalWorkspaceBackend(workspaceRoot) {
  const pathStyle = process.platform === 'win32' ? 'win32' : 'posix'
  const pathOps = getPathOps(pathStyle)
  const ctx = { workspaceRoot, pathStyle }

  return {
    kind: 'local',
    isRemote: false,
    workspaceRoot,
    pathStyle,
    pathOps,
    readOnly: false,
    disallowYolo: false,

    async assertSafePath(inputPath, options = {}) {
      const full = resolveWorkspacePath(inputPath, ctx)
      const realPath = await assertSafeWorkspacePath(full, ctx, options)
      return {
        path: full,
        realPath: realPath || full,
        relativePath: toWorkspaceRelative(full, ctx),
      }
    },

    async stat(inputPath, options = {}) {
      const checked = await this.assertSafePath(inputPath, options)
      const st = await fs.stat(checked.path)
      return {
        isFile: st.isFile(),
        isDirectory: st.isDirectory(),
        isSymbolicLink: st.isSymbolicLink(),
        size: st.size,
        mtimeMs: st.mtimeMs,
        ctimeMs: st.ctimeMs,
        mode: st.mode,
        nlink: st.nlink,
        dev: st.dev,
        ino: st.ino,
        path: checked.path,
        relativePath: checked.relativePath,
      }
    },

    async lstat(inputPath, options = {}) {
      const checked = await this.assertSafePath(inputPath, { ...options, ignoreMissing: true })
      const st = await fs.lstat(checked.path)
      return {
        isFile: st.isFile(),
        isDirectory: st.isDirectory(),
        isSymbolicLink: st.isSymbolicLink(),
        size: st.size,
        mtimeMs: st.mtimeMs,
        ctimeMs: st.ctimeMs,
        mode: st.mode,
        nlink: st.nlink,
        dev: st.dev,
        ino: st.ino,
        path: checked.path,
        relativePath: checked.relativePath,
      }
    },

    async realpath(inputPath, options = {}) {
      const checked = await this.assertSafePath(inputPath, options)
      return checked.realPath
    },

    async readFile(inputPath, options = {}) {
      const checked = await this.assertSafePath(inputPath, options)
      const buf = await fs.readFile(checked.path)
      const encoding = options.encoding === 'base64' ? 'base64' : 'utf8'
      return {
        path: checked.path,
        relativePath: checked.relativePath,
        encoding,
        content: buf.toString(encoding),
        buffer: buf,
        bytes: buf.length,
        sha256: sha256Buffer(buf),
      }
    },

    async writeFile(inputPath, content, options = {}) {
      const checked = await this.assertSafePath(inputPath, { ...options, forWrite: true })
      const encoding = options.encoding === 'base64' ? 'base64' : 'utf8'
      const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content ?? ''), encoding)
      await fs.mkdir(path.dirname(checked.path), { recursive: true })
      await fs.writeFile(checked.path, buf)
      return {
        path: checked.path,
        relativePath: checked.relativePath,
        bytes: buf.length,
        sha256: sha256Buffer(buf),
      }
    },

    async mkdir(inputPath, options = {}) {
      const checked = await this.assertSafePath(inputPath, { ...options, forWrite: true })
      await fs.mkdir(checked.path, { recursive: options.recursive !== false })
      return { path: checked.path, created: true }
    },

    async rm(inputPath, options = {}) {
      const checked = await this.assertSafePath(inputPath, { ...options, ignoreMissing: options.force === true })
      await fs.rm(checked.path, { recursive: options.recursive === true, force: options.force === true })
      return { path: checked.path, removed: true }
    },
  }
}
