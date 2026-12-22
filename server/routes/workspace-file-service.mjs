import path from 'node:path'
import { resolveWorkspacePath, assertSafeWorkspacePath, toWorkspaceRelative } from '../utils/workspace.mjs'
import { promises as fs } from 'node:fs'
import { openPathInFileManager, openPathInVSCode, openPathInIDEA, openPresentationFile } from '../utils/platform.mjs'
import { inspectPresentation } from './workspace-presentation-service.mjs'
import {
  statRemoteWorkspaceTextFile,
  readRemoteWorkspaceTextFile,
  readRemoteWorkspacePreview,
} from './workspace-remote-service.mjs'

const MAX_PREVIEW_BYTES = 5 * 1024 * 1024

const MAX_STATIC_PREVIEW_BYTES = 50 * 1024 * 1024

const BINARY_SAMPLE_BYTES = 8192

const PREVIEW_ALLOWED_EXTENSIONS = new Set(['.html', '.htm', '.css', '.js', '.mjs', '.json', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.txt', '.md', '.pdf', '.docx', '.xls', '.xlsx', '.pptx'])

const extensionLanguageMap = new Map([
  ['ts', 'typescript'], ['tsx', 'typescript'], ['mts', 'typescript'], ['cts', 'typescript'],
  ['js', 'javascript'], ['jsx', 'javascript'], ['mjs', 'javascript'], ['cjs', 'javascript'],
  ['json', 'json'], ['jsonc', 'json'], ['json5', 'json'],
  ['css', 'css'], ['scss', 'scss'], ['less', 'less'],
  ['html', 'html'], ['htm', 'html'], ['vue', 'html'], ['svelte', 'html'], ['svg', 'xml'],
  ['md', 'markdown'], ['markdown', 'markdown'], ['mdx', 'mdx'],
  ['py', 'python'], ['rb', 'ruby'], ['go', 'go'], ['rs', 'rust'],
  ['java', 'java'], ['groovy', 'java'], ['gradle', 'java'],
  ['c', 'c'], ['h', 'c'], ['cpp', 'cpp'], ['cc', 'cpp'], ['cxx', 'cpp'], ['hpp', 'cpp'],
  ['cs', 'csharp'], ['php', 'php'], ['swift', 'swift'], ['kt', 'kotlin'], ['kts', 'kotlin'],
  ['sh', 'shell'], ['bash', 'shell'], ['zsh', 'shell'],
  ['bat', 'bat'], ['cmd', 'bat'], ['ps1', 'powershell'],
  ['yml', 'yaml'], ['yaml', 'yaml'], ['xml', 'xml'], ['sql', 'sql'],
  ['toml', 'ini'], ['ini', 'ini'], ['env', 'ini'], ['conf', 'ini'], ['cfg', 'ini'], ['properties', 'ini'],
  ['graphql', 'graphql'], ['gql', 'graphql'], ['proto', 'protobuf'],
  ['lua', 'lua'], ['dart', 'dart'], ['hcl', 'hcl'], ['tf', 'hcl'], ['tfvars', 'hcl'],
  ['r', 'r'], ['scala', 'scala'], ['ex', 'elixir'], ['exs', 'elixir'],
  ['clj', 'clojure'], ['cljs', 'clojure'], ['pl', 'perl'], ['pm', 'perl'],
  ['dockerfile', 'dockerfile'], ['rst', 'restructuredtext'], ['pug', 'pug'],
  ['handlebars', 'handlebars'], ['hbs', 'handlebars'], ['twig', 'twig'], ['liquid', 'liquid'],
  ['sol', 'solidity'], ['wgsl', 'wgsl'], ['bicep', 'bicep'], ['coffee', 'coffee'],
  ['fs', 'fsharp'], ['fsx', 'fsharp'], ['jl', 'julia'], ['pas', 'pascal'], ['scm', 'scheme'],
  ['sv', 'systemverilog'], ['tcl', 'tcl'], ['vb', 'vb'], ['tsp', 'typespec'],
])

const specialFileNameLanguageMap = new Map([
  ['dockerfile', 'dockerfile'],
  ['makefile', 'shell'],
  ['gnumakefile', 'shell'],
  ['.gitignore', 'ini'],
  ['.gitattributes', 'ini'],
  ['.dockerignore', 'ini'],
  ['.editorconfig', 'ini'],
  ['.npmrc', 'ini'],
  ['.env', 'ini'],
])

export function languageFromPath(filePath) {
  const fileName = path.basename(filePath).toLowerCase()
  if (fileName === 'dockerfile' || fileName.endsWith('.dockerfile') || fileName.startsWith('dockerfile.')) return 'dockerfile'
  if (fileName.startsWith('.env.')) return 'ini'
  const specialLanguage = specialFileNameLanguageMap.get(fileName)
  if (specialLanguage) return specialLanguage
  const extension = fileName.includes('.') ? fileName.split('.').pop() : fileName
  return extensionLanguageMap.get(extension) || 'plaintext'
}

/** 通过采样前 8KB 判断缓冲区是否包含 NUL 或高比例控制字节，避免把二进制文件当 UTF-8 文本返回。 */
export function isBinaryBuffer(buffer) {
  const length = Math.min(buffer.length, BINARY_SAMPLE_BYTES)
  if (length === 0) return false
  let suspicious = 0
  for (let i = 0; i < length; i += 1) {
    const byte = buffer[i]
    if (byte === 0) return true
    if (byte < 7 || (byte > 13 && byte < 32 && byte !== 27)) {
      suspicious += 1
    }
  }
  return suspicious / length > 0.1
}

function previewContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  const map = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8',
    '.pdf': 'application/pdf',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  }
  return map[ext] || 'application/octet-stream'
}

const WORKSPACE_FILE_FAILURES = [
  { codes: ['ENOENT', 'ENOTDIR'], statusCode: 404, errorCode: 'WORKSPACE_FILE_NOT_FOUND', message: 'File not found' },
  { codes: ['EACCES', 'EPERM'], statusCode: 403, errorCode: 'WORKSPACE_FILE_PERMISSION_DENIED', message: 'Permission denied' },
]

export function workspaceFileIssueFromError(error) {
  const failure = WORKSPACE_FILE_FAILURES.find((entry) => entry.codes.includes(error?.code))
  if (!failure) return error
  const mapped = new Error(failure.message)
  mapped.statusCode = failure.statusCode
  mapped.errorCode = failure.errorCode
  mapped.code = error.code
  return mapped
}

async function statWorkspaceFileChecked(file, context) {
  try {
    await assertSafeWorkspacePath(file, context, { allowSensitive: true })
    return await fs.stat(file)
  } catch (error) {
    throw workspaceFileIssueFromError(error)
  }
}

// 安全校验 + stat（不读内容）：普通读取与 meta 轻量探测共用，保证两条路径
// 的 400/403/404/413 错误语义完全一致。
export async function statWorkspaceTextFile(context, relativePath) {
  if (context?.backend?.isRemote) {
    return statRemoteWorkspaceTextFile(context, relativePath)
  }
  const file = resolveWorkspacePath(relativePath, context)
  const stat = await statWorkspaceFileChecked(file, context)
  if (!stat.isFile()) {
    const error = new Error('Path is not a file')
    error.statusCode = 400
    throw error
  }
  if (stat.size > MAX_PREVIEW_BYTES) {
    const error = new Error('File is too large to preview')
    error.statusCode = 413
    throw error
  }
  return { file, size: stat.size, mtimeMs: stat.mtimeMs, path: toWorkspaceRelative(file, context) }
}

export async function readWorkspaceTextFile(context, relativePath) {
  if (context?.backend?.isRemote) {
    return readRemoteWorkspaceTextFile(context, relativePath)
  }
  const info = await statWorkspaceTextFile(context, relativePath)
  let buffer
  try {
    buffer = await fs.readFile(info.file)
  } catch (error) {
    throw workspaceFileIssueFromError(error)
  }
  if (isBinaryBuffer(buffer)) {
    return { content: '', size: info.size, mtimeMs: info.mtimeMs, path: info.path, binary: true }
  }
  return { content: buffer.toString('utf8'), size: info.size, mtimeMs: info.mtimeMs, path: info.path }
}

export function createWorkspacePreviewError(message, statusCode, previewCode) {
  const error = new Error(message)
  error.statusCode = statusCode
  error.previewCode = previewCode
  return error
}

export function workspacePreviewIssueFromError(error, requestedPath = '') {
  let status = error?.statusCode || 500
  let code = error?.previewCode || 'PREVIEW_SERVICE_FAILED'

  if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
    status = 404
    code = 'PREVIEW_FILE_NOT_FOUND'
  } else if (error?.name === 'URIError') {
    status = 400
    code = 'PREVIEW_INVALID_PATH'
  } else if (error?.code === 'EACCES' || error?.code === 'EPERM') {
    status = 403
    code = 'PREVIEW_PERMISSION_DENIED'
  } else if (status === 403 && !error?.previewCode) {
    code = 'PREVIEW_PERMISSION_DENIED'
  } else if (status === 400 && !error?.previewCode) {
    code = 'PREVIEW_INVALID_PATH'
  }

  return {
    status,
    payload: {
      error: error?.message || 'Internal server error',
      code,
      path: requestedPath,
    },
  }
}

export async function inspectWorkspacePreviewFile(context, relativePath) {
  if (context?.backend?.isRemote) {
    return readRemoteWorkspacePreview(context, relativePath, previewContentType, PREVIEW_ALLOWED_EXTENSIONS)
  }
  const file = resolveWorkspacePath(relativePath, context)
  await assertSafeWorkspacePath(file, context)
  const extension = path.extname(file).toLowerCase()
  if (!PREVIEW_ALLOWED_EXTENSIONS.has(extension)) {
    throw createWorkspacePreviewError('Unsupported preview file type', 415, 'PREVIEW_UNSUPPORTED_TYPE')
  }

  const stat = await fs.stat(file)
  if (!stat.isFile()) {
    throw createWorkspacePreviewError('Path is not a file', 400, 'PREVIEW_INVALID_PATH')
  }
  if (stat.size > MAX_STATIC_PREVIEW_BYTES) {
    throw createWorkspacePreviewError('File is too large to preview', 413, 'PREVIEW_FILE_TOO_LARGE')
  }

  return {
    file,
    stat,
    contentType: previewContentType(file),
  }
}

// ETag 源=stat（零额外 IO）：mtimeMs+size 足以标识本地文件版本
export function buildPreviewEtag(stat) {
  return `"${stat.mtimeMs}-${stat.size}"`
}

// If-None-Match 支持精确值、`*` 与逗号分隔列表（每项 trim 后比较）
export function ifNoneMatchSatisfied(headerValue, etag) {
  return String(headerValue)
    .split(',')
    .some((candidate) => {
      const value = candidate.trim()
      return value === etag || value === '*'
    })
}

export async function openWorkspaceExternalPath(context, inputPath, target, openers = {}) {
  if (context?.backend?.isRemote) {
    throw Object.assign(new Error('Opening remote SSH files in local desktop applications is not supported'), {
      statusCode: 400,
      errorCode: 'REMOTE_PROJECT_LOCAL_OPEN_UNSUPPORTED',
    })
  }
  if (target === 'presentation') {
    const { file } = await inspectPresentation(context, inputPath)
    await (openers.presentation ?? openPresentationFile)(file)
    return { ok: true, opened: 'file', target }
  }
  const relativePath = typeof inputPath === 'string' ? inputPath.trim() : ''
  if (!relativePath) {
    const error = new Error('path is required')
    error.statusCode = 400
    throw error
  }
  if (target !== 'explorer' && target !== 'vscode' && target !== 'idea') {
    const error = new Error('target must be explorer, vscode, or idea')
    error.statusCode = 400
    throw error
  }

  const fullPath = resolveWorkspacePath(relativePath, context)
  try {
    await assertSafeWorkspacePath(fullPath, context, {
      allowSensitive: true,
      ignoreMissing: true,
    })
  } catch (error) {
    throw workspaceFileIssueFromError(error)
  }
  const stat = await fs.stat(fullPath).catch(() => null)

  if (target === 'explorer') {
    const directory = stat?.isDirectory() ? fullPath : path.dirname(fullPath)
    try {
      await assertSafeWorkspacePath(directory, context, { allowSensitive: true })
    } catch (error) {
      throw workspaceFileIssueFromError(error)
    }
    await (openers.explorer ?? openPathInFileManager)(directory)
    return { ok: true, opened: 'directory', target }
  }

  if (!stat?.isFile()) {
    const error = new Error(`File does not exist: ${toWorkspaceRelative(fullPath, context)}`)
    error.statusCode = 400
    throw error
  }
  const opener = target === 'vscode'
    ? (openers.vscode ?? openPathInVSCode)
    : (openers.idea ?? openPathInIDEA)
  await opener(fullPath)
  return { ok: true, opened: 'file', target }
}
