import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'

function expandHome(inputPath) {
  if (!inputPath || typeof inputPath !== 'string') return ''
  if (inputPath === '~') return os.homedir()
  if (inputPath.startsWith('~/') || inputPath.startsWith('~\\')) {
    return path.join(os.homedir(), inputPath.slice(2))
  }
  return inputPath
}

function unquote(value) {
  const trimmed = String(value || '').trim()
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function splitDirective(line) {
  const cleaned = line.replace(/#.*$/, '').trim()
  if (!cleaned) return null
  const eqIndex = cleaned.indexOf('=')
  const spaceMatch = cleaned.match(/^(\S+)\s+(.+)$/)
  if (spaceMatch && (eqIndex === -1 || spaceMatch[1].length < eqIndex)) {
    return { key: spaceMatch[1].toLowerCase(), value: unquote(spaceMatch[2]) }
  }
  if (eqIndex > 0) {
    return {
      key: cleaned.slice(0, eqIndex).trim().toLowerCase(),
      value: unquote(cleaned.slice(eqIndex + 1)),
    }
  }
  return null
}

function isWildcardPattern(pattern) {
  return pattern.includes('*') || pattern.includes('?') || pattern.startsWith('!')
}

/** Parse OpenSSH config text into normalized host candidate records. */
export function parseSshConfigText(content) {
  const sections = []
  let current = null

  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const directive = splitDirective(rawLine)
    if (!directive) continue
    if (directive.key === 'host') {
      const patterns = directive.value.split(/\s+/).filter(Boolean)
      current = { patterns, options: {} }
      sections.push(current)
      continue
    }
    if (!current) continue
    if (directive.key === 'identityfile') {
      if (!current.options.identityFile) {
        current.options.identityFile = expandHome(directive.value)
      }
      continue
    }
    if (!(directive.key in current.options)) {
      current.options[directive.key] = directive.value
    }
  }

  const wildcardDefaults = {}
  for (const section of sections) {
    if (section.patterns.includes('*')) {
      for (const [k, v] of Object.entries(section.options)) {
        if (!(k in wildcardDefaults)) wildcardDefaults[k] = v
      }
    }
  }

  const byAlias = new Map()
  for (const section of sections) {
    for (const pattern of section.patterns) {
      if (isWildcardPattern(pattern)) continue
      const existing = byAlias.get(pattern) || { alias: pattern, options: {} }
      for (const [k, v] of Object.entries(section.options)) {
        if (!(k in existing.options)) existing.options[k] = v
      }
      byAlias.set(pattern, existing)
    }
  }

  const hosts = []
  for (const entry of byAlias.values()) {
    const merged = { ...wildcardDefaults, ...entry.options }
    const host = merged.hostname || entry.alias
    const portNum = Number.parseInt(merged.port || '22', 10)
    const port = Number.isFinite(portNum) && portNum > 0 && portNum <= 65535 ? portNum : 22
    const username = merged.user || os.userInfo?.().username || process.env.USER || process.env.USERNAME || 'root'
    const privateKeyPath = merged.identityFile || ''
    const authType = privateKeyPath ? 'key' : 'agent'
    hosts.push({
      alias: entry.alias,
      name: entry.alias,
      host,
      port,
      username,
      authType,
      privateKeyPath: privateKeyPath || undefined,
      proxyJumpAlias: merged.proxyjump && merged.proxyjump.toLowerCase() !== 'none' ? merged.proxyjump : undefined,
    })
  }

  return hosts
}

/** Read and parse the user's local ~/.ssh/config file if it exists. */
export async function readLocalSshConfig(configPath = path.join(os.homedir(), '.ssh', 'config')) {
  try {
    const text = await fs.readFile(configPath, 'utf8')
    return {
      path: configPath,
      exists: true,
      hosts: parseSshConfigText(text),
    }
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { path: configPath, exists: false, hosts: [] }
    }
    throw error
  }
}
