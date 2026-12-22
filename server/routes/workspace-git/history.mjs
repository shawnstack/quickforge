import {
  resolveWorkspacePath,
  assertSafeWorkspacePath,
  toWorkspaceRelative,
} from '../../utils/workspace.mjs'
import { languageFromPath } from '../workspace-file-service.mjs'
import { git, isGitRepository, readGitFile } from './process.mjs'
import { parseGitNumstatZ } from './query.mjs'

const DEFAULT_LOG_LIMIT = 200
const MAX_LOG_LIMIT = 500
const MAX_LOG_SKIP = 100000
const COMMIT_HASH_RE = /^[0-9a-fA-F]{4,64}$/

/** 解析 git log %D 装饰信息（HEAD、本地分支、远端分支、Tag）。 */
export function parseGitDecorations(raw) {
  if (!raw) return []
  return raw.split(', ')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      if (entry === 'HEAD') return { name: 'HEAD', type: 'head' }
      if (entry.startsWith('HEAD -> ')) return { name: entry, type: 'head' }
      if (entry.startsWith('tag: ')) return { name: entry.slice('tag: '.length), type: 'tag' }
      if (entry.includes('/')) return { name: entry, type: 'remote' }
      return { name: entry, type: 'branch' }
    })
}

function clampInteger(value, fallback, min, max) {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function assertValidCommitHash(rawHash) {
  const value = typeof rawHash === 'string' ? rawHash.trim() : ''
  if (!value || !COMMIT_HASH_RE.test(value)) {
    const error = new Error('Invalid commit hash')
    error.statusCode = 400
    throw error
  }
  return value
}

function assertSafeLogRef(rawRef) {
  const value = typeof rawRef === 'string' ? rawRef.trim() : ''
  if (!value || value === 'all') return undefined
  if (value.length > 240 || value.startsWith('-') || /[\0\r\n\s]/.test(value) || value.includes('..') || value.includes('@{')) {
    const error = new Error('Invalid Git ref')
    error.statusCode = 400
    throw error
  }
  return value
}

function parseLogRecords(stdout) {
  return stdout.toString('utf8').split('\x1e')
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [hash = '', shortHash = '', parents = '', author = '', date = '', decorations = '', subject = ''] = record.split('\x1f')
      return {
        hash,
        shortHash,
        parents: parents ? parents.split(' ').filter(Boolean) : [],
        author,
        date,
        subject,
        decorations: parseGitDecorations(decorations),
      }
    })
}

/** 分页并按分支、作者、关键字（含提交说明或 Hash）查询 Git 提交历史。 */
export async function listGitLog(context, options = {}) {
  const signal = options.signal
  if (!(await isGitRepository(context.workspaceRoot, signal))) {
    return { isGitRepository: false, commits: [], hasMore: false }
  }
  const ref = assertSafeLogRef(options.branch)
  const limit = clampInteger(options.limit, DEFAULT_LOG_LIMIT, 1, MAX_LOG_LIMIT)
  const skip = clampInteger(options.skip, 0, 0, MAX_LOG_SKIP)
  const author = typeof options.author === 'string' ? options.author.trim() : ''
  const search = typeof options.search === 'string' ? options.search.trim() : ''

  if (ref) {
    const verify = await git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], context.workspaceRoot, { allowFailure: true, signal })
    if (verify.code !== 0) {
      return { isGitRepository: true, commits: [], hasMore: false }
    }
  }

  const args = ['log']
  if (ref) args.push(ref)
  else args.push('--all')
  args.push('--date=iso-strict', `--skip=${skip}`, `--max-count=${limit + 1}`)
  if (author) args.push(`--author=${author}`)
  if (search) args.push(`--grep=${search}`, '--regexp-ignore-case', '--fixed-strings')
  args.push('--format=%H%x1f%h%x1f%P%x1f%an%x1f%aI%x1f%D%x1f%s%x1e')

  const result = await git(args, context.workspaceRoot, { allowFailure: true, signal })
  if (result.code !== 0) return { isGitRepository: true, commits: [], hasMore: false }

  let parsed = parseLogRecords(result.stdout)
  if (parsed.length === 0 && skip === 0 && search && COMMIT_HASH_RE.test(search) && !author) {
    const rev = await git(['rev-parse', '--verify', '--quiet', `${search}^{commit}`], context.workspaceRoot, { allowFailure: true, signal })
    if (rev.code === 0) {
      const targetHash = rev.stdout.toString('utf8').trim()
      const belongsToRef = !ref || (await git(['merge-base', '--is-ancestor', targetHash, ref], context.workspaceRoot, { allowFailure: true, signal })).code === 0
      if (belongsToRef) {
        const single = await git([
          'show',
          '--no-patch',
          '--date=iso-strict',
          '--format=%H%x1f%h%x1f%P%x1f%an%x1f%aI%x1f%D%x1f%s%x1e',
          targetHash,
        ], context.workspaceRoot, { allowFailure: true, signal })
        if (single.code === 0) {
          parsed = parseLogRecords(single.stdout)
        }
      }
    }
  }

  const hasMore = parsed.length > limit
  const commits = hasMore ? parsed.slice(0, limit) : parsed
  return { isGitRepository: true, commits, hasMore }
}

function classifyDiffTreeStatus(code) {
  const first = (code || '')[0]
  if (first === 'A') return 'added'
  if (first === 'D') return 'deleted'
  if (first === 'R' || first === 'C') return 'renamed'
  return 'modified'
}

/** 解析 `git diff-tree --name-status -r --root -M -m --first-parent -z` 输出。 */
export function parseGitDiffTreeNameStatusZ(buffer) {
  const tokens = buffer.toString('utf8').split('\0')
  const files = []
  for (let index = 0; index < tokens.length; index += 1) {
    const code = tokens[index]
    if (!code) continue
    const status = classifyDiffTreeStatus(code)
    if (code[0] === 'R' || code[0] === 'C') {
      const oldPath = tokens[index + 1]
      const newPath = tokens[index + 2]
      index += 2
      if (!newPath) continue
      files.push({
        path: newPath.replace(/\\/g, '/'),
        oldPath: oldPath ? oldPath.replace(/\\/g, '/') : undefined,
        status,
      })
      continue
    }
    const filePath = tokens[index + 1]
    index += 1
    if (!filePath) continue
    files.push({
      path: filePath.replace(/\\/g, '/'),
      status,
    })
  }
  return files
}

async function resolveVerifiedCommitHash(workspaceRoot, rawHash, signal) {
  const hash = assertValidCommitHash(rawHash)
  const verified = await git(['rev-parse', '--verify', '--quiet', `${hash}^{commit}`], workspaceRoot, { allowFailure: true, signal })
  if (verified.code !== 0) {
    const error = new Error('Commit not found')
    error.statusCode = 404
    throw error
  }
  return verified.stdout.toString('utf8').trim()
}

/** 读取单次提交的完整元信息及相对第一父提交的改动文件列表与增删统计。 */
export async function getGitCommitDetail(context, rawHash, options = {}) {
  const signal = options.signal
  if (!(await isGitRepository(context.workspaceRoot, signal))) {
    const error = new Error('This project is not a Git repository')
    error.statusCode = 400
    throw error
  }
  const fullHash = await resolveVerifiedCommitHash(context.workspaceRoot, rawHash, signal)

  const metaResult = await git([
    'show',
    '--no-patch',
    '--date=iso-strict',
    '--format=%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%D%x1f%s%x1f%b',
    fullHash,
  ], context.workspaceRoot, { signal })

  const rawMeta = metaResult.stdout.toString('utf8')
  const [hash = fullHash, shortHash = fullHash.slice(0, 7), parentsRaw = '', author = '', email = '', date = '', decorations = '', subject = '', body = ''] = rawMeta.split('\x1f')
  const parents = parentsRaw.trim() ? parentsRaw.trim().split(' ').filter(Boolean) : []
  const firstParent = parents[0]

  const nameStatusArgs = firstParent
    ? ['diff', '--name-status', '-M', '-z', firstParent, fullHash]
    : ['diff-tree', '--no-commit-id', '--name-status', '-r', '--root', '-M', '-z', fullHash]
  const numstatArgs = firstParent
    ? ['diff', '--numstat', '-M', '-z', firstParent, fullHash]
    : ['diff-tree', '--no-commit-id', '--numstat', '-r', '--root', '-M', '-z', fullHash]

  const [nameStatusResult, numstatResult] = await Promise.all([
    git(nameStatusArgs, context.workspaceRoot, { allowFailure: true, signal }),
    git(numstatArgs, context.workspaceRoot, { allowFailure: true, signal }),
  ])

  const numstatMap = numstatResult.code === 0 ? parseGitNumstatZ(numstatResult.stdout) : new Map()
  const parsedFiles = nameStatusResult.code === 0 ? parseGitDiffTreeNameStatusZ(nameStatusResult.stdout) : []
  const files = parsedFiles
    .map((file) => {
      const stats = numstatMap.get(file.path)
      return stats
        ? { ...file, additions: stats.additions, deletions: stats.deletions }
        : file
    })
    .sort((left, right) => left.path.localeCompare(right.path, undefined, { sensitivity: 'base' }))

  return {
    hash: hash.trim(),
    shortHash: shortHash.trim(),
    parents,
    author,
    email,
    date,
    decorations: parseGitDecorations(decorations),
    subject,
    body: body.trim(),
    files,
  }
}

async function normalizeHistoryPath(context, rawPath) {
  const value = typeof rawPath === 'string' ? rawPath.trim().replace(/\\/g, '/') : ''
  if (!value || value === '.') {
    const error = new Error('path is required')
    error.statusCode = 400
    throw error
  }
  const fullPath = resolveWorkspacePath(value, context)
  await assertSafeWorkspacePath(fullPath, context, { allowSensitive: true, ignoreMissing: true })
  return toWorkspaceRelative(fullPath, context)
}

/** 读取历史提交中单个文件与其第一父提交的旧/新文本内容。 */
export async function getGitCommitFileDiff(context, rawHash, rawPath, options = {}) {
  const signal = options.signal
  if (!(await isGitRepository(context.workspaceRoot, signal))) {
    const error = new Error('This project is not a Git repository')
    error.statusCode = 400
    throw error
  }
  const relativePath = await normalizeHistoryPath(context, rawPath)
  const detail = await getGitCommitDetail(context, rawHash, { signal })
  const changed = detail.files.find((item) => item.path === relativePath)
  if (!changed) {
    const error = new Error('File was not changed in this commit')
    error.statusCode = 404
    throw error
  }

  const parentHash = detail.parents[0]
  const oldPath = changed.oldPath || changed.path
  let oldContent = ''
  let newContent = ''

  if (parentHash && changed.status !== 'added') {
    oldContent = await readGitFile(context.workspaceRoot, parentHash, oldPath, signal)
  }
  if (changed.status !== 'deleted') {
    newContent = await readGitFile(context.workspaceRoot, detail.hash, changed.path, signal)
  }

  return {
    hash: detail.hash,
    shortHash: detail.shortHash,
    parentHash,
    path: changed.path,
    oldPath: changed.oldPath,
    status: changed.status,
    oldContent,
    newContent,
    language: languageFromPath(changed.path),
  }
}
