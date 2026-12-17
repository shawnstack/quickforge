import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const SOURCE_ORDER = [
  'protocol.mjs',
  'fs-handlers.mjs',
  'search-handlers.mjs',
  'exec-handlers.mjs',
  'pty-handlers.mjs',
  'git-and-discover.mjs',
  'entry.mjs',
]

const NODE_IMPORT_LINE = /^import\s+[\s\S]*?from\s+['"](node:[^'"]+)['"]\s*;?$/gm
const LOCAL_IMPORT_LINE = /^import\s+[\s\S]*?from\s+['"]\.\/[^'"]+['"]\s*;?$/gm

let cachedBundle = null

function mergeNodeImports(sources) {
  const defaultBindings = new Map()
  const namedBindings = new Map()

  for (const src of sources) {
    for (const match of src.matchAll(NODE_IMPORT_LINE)) {
      const line = match[0]
      const mod = match[1]
      const body = line.replace(/^import\s+/, '').replace(/\s+from\s+['"][^'"]+['"]\s*;?$/, '').trim()
      if (body.startsWith('{')) {
        const names = body.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean)
        if (!namedBindings.has(mod)) namedBindings.set(mod, new Set())
        for (const n of names) namedBindings.get(mod).add(n)
      } else if (body.includes('{')) {
        const [defPart, rest] = body.split('{')
        const defName = defPart.replace(',', '').trim()
        if (defName) defaultBindings.set(mod, defName)
        const names = rest.replace('}', '').split(',').map((s) => s.trim()).filter(Boolean)
        if (!namedBindings.has(mod)) namedBindings.set(mod, new Set())
        for (const n of names) namedBindings.get(mod).add(n)
      } else {
        defaultBindings.set(mod, body)
      }
    }
  }

  const allMods = new Set([...defaultBindings.keys(), ...namedBindings.keys()])
  const lines = []
  for (const mod of [...allMods].sort()) {
    const def = defaultBindings.get(mod)
    const named = namedBindings.get(mod) ? [...namedBindings.get(mod)].sort() : []
    if (def && named.length > 0) {
      lines.push(`import ${def}, { ${named.join(', ')} } from '${mod}'`)
    } else if (def) {
      lines.push(`import ${def} from '${mod}'`)
    } else if (named.length > 0) {
      lines.push(`import { ${named.join(', ')} } from '${mod}'`)
    }
  }
  return lines.join('\n')
}

function stripModuleDirectives(source, moduleName) {
  let cleaned = source
    .replace(NODE_IMPORT_LINE, '')
    .replace(LOCAL_IMPORT_LINE, '')
  if (moduleName !== 'entry.mjs') {
    cleaned = cleaned.replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)/gm, '')
  }
  return cleaned.trim()
}

function scopeHelperConflicts(source, moduleName) {
  if (moduleName === 'search-handlers.mjs') {
    return source.replace(/\bfunction isInside\b/g, 'function searchIsInside').replace(/\bisInside\(/g, 'searchIsInside(')
  }
  return source
}

/** Assemble the zero-dependency single-file qf-remote ESM bundle and its content hash. */
export async function getRemoteDaemonBundle(options = {}) {
  if (cachedBundle && !options.forceReload) return cachedBundle

  const rawSources = await Promise.all(
    SOURCE_ORDER.map((file) => fs.readFile(path.join(__dirname, file), 'utf8')),
  )

  const headerImports = mergeNodeImports(rawSources)
  const sections = rawSources.map((src, index) => {
    const name = SOURCE_ORDER[index]
    const stripped = scopeHelperConflicts(stripModuleDirectives(src, name), name)
    return `// --- ${name} ---\n${stripped}`
  })

  const code = `#!/usr/bin/env node\n${headerImports}\n\n${sections.join('\n\n')}\n`
  const buffer = Buffer.from(code, 'utf8')
  const sha256 = createHash('sha256').update(buffer).digest('hex')
  const hash = sha256.slice(0, 12)

  cachedBundle = {
    code,
    buffer,
    sha256,
    hash,
    bytes: buffer.length,
  }
  return cachedBundle
}

/** Clear cached remote daemon bundle (used in tests). */
export function resetRemoteDaemonBundleCache() {
  cachedBundle = null
}
