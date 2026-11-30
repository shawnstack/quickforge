import { constants, promises as fs } from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { assertSafeWorkspacePath, resolveWorkspacePath } from '../utils/workspace.mjs'

const types = new Map([
  ['.ppt', 'application/vnd.ms-powerpoint'],
  ['.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
])

function reject(message, statusCode) {
  throw Object.assign(new Error(message), { statusCode })
}

function presentationExtension(input) {
  if (typeof input !== 'string' || !input) reject('path is required', 400)
  // Only an absolute Windows drive prefix may contain a colon. Reject ADS,
  // device namespaces and DOS device names before any filesystem operation.
  const tail = process.platform === 'win32' ? input.replace(/^[a-z]:(?=[\\/])/i, '') : input
  if (/^[\\/]{2}/.test(input) || tail.includes(':') || Array.from(input).some(c => c.charCodeAt(0) < 32)
    || tail.split(/[\\/]/).some(part => /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(part))) {
    reject('Invalid presentation path', 400)
  }
  const extension = path.extname(input).toLowerCase()
  if (!types.has(extension)) reject('Expected a .ppt or .pptx file', 415)
  return extension
}

export async function inspectPresentation(context, input) {
  presentationExtension(input)
  try {
    const file = await assertSafeWorkspacePath(resolveWorkspacePath(input, context), context)
    const extension = presentationExtension(file)
    const stat = await fs.lstat(file, { bigint: true })
    if (!stat.isFile()) reject('Path is not a regular file', 400)
    return { file, extension, stat }
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) reject('Presentation not found', 404)
    if (['EACCES', 'EPERM'].includes(error.code)) reject('Permission denied', 403)
    throw error
  }
}

export async function sendPresentationAttachment(res, context, input) {
  const { file, extension, stat } = await inspectPresentation(context, input)
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const opened = await handle.stat({ bigint: true })
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino) reject('File changed during download', 409)
    const name = encodeURIComponent(path.basename(file)).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16)}`)
    res.writeHead(200, {
      'content-type': types.get(extension),
      'content-disposition': `attachment; filename="presentation${extension}"; filename*=UTF-8''${name}`,
      'content-length': String(opened.size),
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    })
    await pipeline(handle.createReadStream(), res)
  } finally {
    await handle.close()
  }
}
