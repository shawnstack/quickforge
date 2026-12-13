import { lookup as dnsLookup } from 'node:dns/promises'

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:'])

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'localtest.me',
  'lvh.me',
  'metadata.google.internal',
])

const BLOCKED_HOSTNAME_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.localtest.me',
  '.lvh.me',
]

const PRIVATE_IPV4_RANGES = [
  [0x00000000, 8],
  [0x0a000000, 8],
  [0x64400000, 10],
  [0x7f000000, 8],
  [0xa9fe0000, 16],
  [0xac100000, 12],
  [0xc0000000, 24],
  [0xc0a80000, 16],
  [0xc6120000, 15],
  [0xe0000000, 4],
  [0xf0000000, 4],
]

const INTERNAL_SCHEMES = new Set([
  'data:',
  'blob:',
  'about:',
  'javascript:',
  'chrome-extension:',
  'devtools:',
  'filesystem:',
])

const SUBRESOURCE_HOST_SCHEMES = new Set(['http:', 'https:', 'ws:', 'wss:', 'ftp:'])

export const BROWSER_SESSION_PARTITION = 'persist:quickforge-agent-browser'

export const NAVIGATION_DENIED_MESSAGE = 'Blocked by the desktop browser policy'

function ipv4ToInt(host) {
  const parts = host.split('.')
  if (parts.length !== 4) return null
  let value = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const octet = Number(part)
    if (octet > 255) return null
    value = (value * 256) + octet
  }
  return value >>> 0
}

function intToIpv4(value) {
  return [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ].join('.')
}

function isPrivateIpv4(host) {
  const value = ipv4ToInt(host)
  if (value === null) return false
  return PRIVATE_IPV4_RANGES.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
    return (value & mask) >>> 0 === (base & mask) >>> 0
  })
}

function expandIpv6Groups(host) {
  const normalized = host.toLowerCase().split('%')[0]
  if (!normalized.includes(':')) return null
  const halves = normalized.split('::')
  if (halves.length > 2) return null

  const parsePart = (segment) => {
    if (!segment) return []
    const tokens = segment.split(':')
    const result = []
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index]
      if (token.includes('.')) {
        if (index !== tokens.length - 1) return null
        const ipv4 = ipv4ToInt(token)
        if (ipv4 === null) return null
        result.push((ipv4 >>> 16) & 0xffff, ipv4 & 0xffff)
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null
        result.push(Number.parseInt(token, 16))
      }
    }
    return result
  }

  const head = parsePart(halves[0])
  const tail = halves.length === 2 ? parsePart(halves[1]) : []
  if (!head || !tail) return null

  if (halves.length === 1) {
    return head.length === 8 ? head : null
  }
  const missing = 8 - head.length - tail.length
  if (missing < 1) return null
  return [...head, ...Array(missing).fill(0), ...tail]
}

function isPrivateIpv6(host) {
  const groups = expandIpv6Groups(host)
  if (!groups) return false
  const allZeroPrefix = (count) => groups.slice(0, count).every((group) => group === 0)
  if (allZeroPrefix(7) && (groups[7] === 0 || groups[7] === 1)) return true

  const tailIpv4 = intToIpv4(((groups[6] << 16) | groups[7]) >>> 0)
  if (allZeroPrefix(5) && groups[5] === 0xffff) return isPrivateIpv4(tailIpv4)
  if (allZeroPrefix(6) && (groups[6] !== 0 || groups[7] !== 0)) return isPrivateIpv4(tailIpv4)
  if (groups[0] === 0x0064 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0)) {
    return isPrivateIpv4(tailIpv4)
  }

  const first = groups[0]
  if (first >= 0xfe80 && first <= 0xfebf) return true
  if (first >= 0xfec0 && first <= 0xfeff) return true
  if (first >= 0xfc00 && first <= 0xfdff) return true
  if (first >= 0xff00 && first <= 0xffff) return true
  return false
}

function isIpLiteral(host) {
  return ipv4ToInt(host) !== null || expandIpv6Groups(host) !== null
}

function denied(reason, message) {
  return { ok: false, reason, message }
}

/** 规范 host：去 IPv6 方括号、转小写、去尾点（`localhost.` 与 `localhost` 同判）。 */
function normalizeHostname(hostname) {
  return String(hostname).replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
}

/**
 * host 级判定（**唯一一份**）：blocked 名单 / 保留本地后缀 / 私网 / 链路本地 / CGNAT。
 * 导航（normalizeNavigableUrl）、DNS 解析复核（resolveAndVerifyPublicHost）与
 * 页面内请求（shouldBlockSubresource）共用它。
 */
function hostVerdict(hostname) {
  const host = normalizeHostname(hostname)
  if (BLOCKED_HOSTNAMES.has(host) || BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return { blocked: true, message: `${NAVIGATION_DENIED_MESSAGE}: local host ${host} is not reachable from the agent browser` }
  }
  if (isPrivateIpv4(host) || isPrivateIpv6(host)) {
    return { blocked: true, message: `${NAVIGATION_DENIED_MESSAGE}: private address ${host} is not reachable from the agent browser` }
  }
  return null
}

/**
 * 把用户/模型的输入规范成可导航的 URL，并给出策略结论。
 *
 * @param {unknown} input
 * @returns {{ ok: true, url: string, origin: string, hostname: string }
 *   | { ok: false, reason: 'empty' | 'protocol' | 'invalid' | 'blocked-host', message: string }}
 */
export function normalizeNavigableUrl(input) {
  if (typeof input !== 'string' || !input.trim()) {
    return denied('empty', 'URL is required')
  }
  const raw = input.trim()
  if (/\s/.test(raw)) return denied('invalid', 'URL must not contain whitespace')

  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw)
  const candidate = hasScheme ? raw : `https://${raw}`

  let parsed
  try {
    parsed = new URL(candidate)
  } catch {
    return denied('invalid', `Not a valid URL: ${raw}`)
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return denied('protocol', `Only http and https URLs can be opened in the agent browser (got ${parsed.protocol})`)
  }

  const hostname = normalizeHostname(parsed.hostname)
  if (!hostname) return denied('invalid', 'URL has no host')
  const verdict = hostVerdict(hostname)
  if (verdict) return denied('blocked-host', verdict.message)

  return { ok: true, url: parsed.toString(), origin: parsed.origin, hostname }
}

/**
 * 对非字面量 IP 的域名做 DNS 解析复核，拦截解析落到本地回环/私网地址的域名绕过。
 * DNS 解析失败（如离线或走外部代理）时不误杀，交由浏览器网络栈决定。
 */
export async function resolveAndVerifyPublicHost(hostname, { lookup = dnsLookup } = {}) {
  const host = normalizeHostname(hostname)
  if (!host || isIpLiteral(host)) return { ok: true }
  let records
  try {
    records = await lookup(host, { all: true, verbatim: true })
  } catch {
    return { ok: true }
  }
  for (const record of Array.isArray(records) ? records : []) {
    const address = typeof record === 'string' ? record : record?.address
    if (!address) continue
    const verdict = hostVerdict(address)
    if (verdict) {
      return denied(
        'blocked-host',
        `${NAVIGATION_DENIED_MESSAGE}: host ${host} resolves to private address ${address}`,
      )
    }
  }
  return { ok: true }
}

/**
 * 判定内嵌浏览器「页面内请求」是否必须拦下（默认拒绝未知 scheme）。
 *
 * @param {unknown} input
 * @returns {{ block: boolean, reason?: 'blocked-host' | 'invalid' | 'protocol', message?: string }}
 */
export function shouldBlockSubresource(input) {
  if (typeof input !== 'string' || !input.trim()) return { block: false }
  const raw = input.trim()
  const scheme = raw.match(/^[a-z][a-z0-9+.-]*:/i)?.[0]?.toLowerCase()
  if (!scheme) return { block: false }
  if (INTERNAL_SCHEMES.has(scheme)) return { block: false }
  if (!SUBRESOURCE_HOST_SCHEMES.has(scheme)) {
    return {
      block: true,
      reason: 'protocol',
      message: `${NAVIGATION_DENIED_MESSAGE}: protocol ${scheme} is not allowed in the agent browser`,
    }
  }

  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    return { block: true, reason: 'invalid' }
  }
  const verdict = hostVerdict(parsed.hostname)
  if (verdict) return { block: true, reason: 'blocked-host', message: verdict.message }
  return { block: false }
}

/** 仅做规范化（不套用策略），用于展示当前地址等场景。 */
export function safeOriginOf(value) {
  try {
    return new URL(String(value || '')).origin
  } catch {
    return ''
  }
}
