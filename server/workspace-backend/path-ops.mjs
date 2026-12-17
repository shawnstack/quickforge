import path from 'node:path'

function buildPathOps(pathImpl, style) {
  const isInside = (parent, child) => {
    const relative = pathImpl.relative(parent, child)
    return relative === '' || (
      relative !== '..'
      && !relative.startsWith(`..${pathImpl.sep}`)
      && !relative.startsWith('../')
      && !relative.startsWith('..\\')
      && !pathImpl.isAbsolute(relative)
    )
  }

  return {
    style,
    sep: pathImpl.sep,
    resolve: (...segments) => pathImpl.resolve(...segments),
    relative: (from, to) => pathImpl.relative(from, to),
    join: (...segments) => pathImpl.join(...segments),
    dirname: (p) => pathImpl.dirname(p),
    basename: (p, ext) => pathImpl.basename(p, ext),
    extname: (p) => pathImpl.extname(p),
    isAbsolute: (p) => pathImpl.isAbsolute(p),
    normalize: (p) => pathImpl.normalize(p),
    isInside,
    toPosixRelative(root, target) {
      return pathImpl.relative(root, target).replace(/\\/g, '/') || '.'
    },
  }
}

const POSIX_OPS = buildPathOps(path.posix, 'posix')
const WIN32_OPS = buildPathOps(path.win32, 'win32')
const HOST_DEFAULT_OPS = process.platform === 'win32' ? WIN32_OPS : POSIX_OPS

/** Return path operations matching the workspace target OS (`posix` for SSH Linux/macOS targets). */
export function getPathOps(style) {
  if (style === 'posix') return POSIX_OPS
  if (style === 'win32') return WIN32_OPS
  return HOST_DEFAULT_OPS
}

/** Normalize a remote path string cleanly, preserving POSIX roots and Windows drive paths. */
export function normalizePosixPath(inputPath) {
  const raw = String(inputPath || '').trim().replace(/\\/g, '/')
  if (!raw) return '/'
  if (raw === '~' || raw.startsWith('~/')) return raw
  if (/^[A-Za-z]:\//.test(raw)) return path.posix.normalize(raw)
  return path.posix.normalize(raw.startsWith('/') ? raw : `/${raw}`)
}
