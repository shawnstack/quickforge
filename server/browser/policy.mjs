import { lookup as dnsLookup } from 'node:dns/promises'

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:'])

const CLOUD_METADATA_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata.goog',
])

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

const LOOPBACK_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
])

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

export const NAVIGATION_DENIED_MESSAGE = 'Blocked by the QuickForge browser policy'

export const CDP_FETCH_INTERCEPT_PATTERNS = [
  { urlPattern: 'http://localhost*' },
  { urlPattern: 'https://localhost*' },
  { urlPattern: 'http://*.localhost*' },
  { urlPattern: 'https://*.localhost*' },
  { urlPattern: 'http://127.*' },
  { urlPattern: 'https://127.*' },
  { urlPattern: 'http://0.*' },
  { urlPattern: 'https://0.*' },
  { urlPattern: 'http://[::1]*' },
  { urlPattern: 'https://[::1]*' },
  { urlPattern: 'http://[::ffff:*' },
  { urlPattern: 'https://[::ffff:*' },
  { urlPattern: 'http://10.*' },
  { urlPattern: 'https://10.*' },
  { urlPattern: 'http://100.*' },
  { urlPattern: 'https://100.*' },
  { urlPattern: 'http://169.254.*' },
  { urlPattern: 'https://169.254.*' },
  { urlPattern: 'http://172.*' },
  { urlPattern: 'https://172.*' },
  { urlPattern: 'http://192.168.*' },
  { urlPattern: 'https://192.168.*' },
  { urlPattern: 'http://*.local*' },
  { urlPattern: 'https://*.local*' },
  { urlPattern: 'http://*.internal*' },
  { urlPattern: 'https://*.internal*' },
  { urlPattern: 'http://*.localtest.me*' },
  { urlPattern: 'https://*.localtest.me*' },
  { urlPattern: 'http://*.lvh.me*' },
  { urlPattern: 'https://*.lvh.me*' },
  { urlPattern: 'http://localtest.me*' },
  { urlPattern: 'https://localtest.me*' },
  { urlPattern: 'http://lvh.me*' },
  { urlPattern: 'https://lvh.me*' },
  { urlPattern: 'ws://localhost*' },
  { urlPattern: 'wss://localhost*' },
  { urlPattern: 'ws://127.*' },
  { urlPattern: 'wss://127.*' },
  { urlPattern: 'ws://[::1]*' },
  { urlPattern: 'wss://[::1]*' },
  { urlPattern: 'file://*' },
]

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

function isLoopbackIpv4(host) {
  const value = ipv4ToInt(host)
  if (value === null) return false
  return ((value & 0xff000000) >>> 0) === 0x7f000000 || value === 0
}

function isCloudMetadataIpv4(host) {
  return ipv4ToInt(host) === 0xa9fea9fe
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

function mappedIpv4OfIpv6(groups) {
  const allZeroPrefix = (count) => groups.slice(0, count).every((group) => group === 0)
  const tailIpv4 = intToIpv4(((groups[6] << 16) | groups[7]) >>> 0)
  if (allZeroPrefix(5) && groups[5] === 0xffff) return tailIpv4
  if (allZeroPrefix(6) && (groups[6] !== 0 || groups[7] !== 0)) return tailIpv4
  if (groups[0] === 0x0064 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0)) {
    return tailIpv4
  }
  return null
}

function isLoopbackIpv6(host) {
  const groups = expandIpv6Groups(host)
  if (!groups) return false
  const allZeroPrefix = (count) => groups.slice(0, count).every((group) => group === 0)
  if (allZeroPrefix(7) && (groups[7] === 0 || groups[7] === 1)) return true
  const mapped = mappedIpv4OfIpv6(groups)
  return mapped ? isLoopbackIpv4(mapped) : false
}

function isPrivateIpv6(host) {
  const groups = expandIpv6Groups(host)
  if (!groups) return false
  const allZeroPrefix = (count) => groups.slice(0, count).every((group) => group === 0)
  if (allZeroPrefix(7) && (groups[7] === 0 || groups[7] === 1)) return true

  const mapped = mappedIpv4OfIpv6(groups)
  if (mapped) return isPrivateIpv4(mapped)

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
export function normalizeHostname(hostname) {
  return String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
}

/** 判断主机名是否显式指向本机回环地址。 */
export function isLoopbackHostname(hostname) {
  const host = normalizeHostname(hostname)
  if (!host) return false
  if (LOOPBACK_HOSTNAMES.has(host) || host.endsWith('.localhost')) return true
  return isLoopbackIpv4(host) || isLoopbackIpv6(host)
}

/** 判断主机名是否为云实例元数据地址（无论是否放行本机开发地址都必须拦截）。 */
export function isCloudMetadataHost(hostname) {
  const host = normalizeHostname(hostname)
  if (!host) return false
  if (CLOUD_METADATA_HOSTNAMES.has(host)) return true
  if (isCloudMetadataIpv4(host)) return true
  const groups = expandIpv6Groups(host)
  if (!groups) return false
  const mapped = mappedIpv4OfIpv6(groups)
  return mapped ? isCloudMetadataIpv4(mapped) : false
}

function effectivePort(parsed) {
  if (parsed.port) return Number(parsed.port)
  if (parsed.protocol === 'https:' || parsed.protocol === 'wss:') return 443
  if (parsed.protocol === 'http:' || parsed.protocol === 'ws:') return 80
  return 0
}

/** 判断 URL 是否命中 QuickForge 自身本地服务端口（防页面 JS SSRF 攻击本地控制面）。 */
export function isBlockedSelfPort(parsed, blockedPorts = []) {
  if (!parsed || !Array.isArray(blockedPorts) || blockedPorts.length === 0) return false
  const host = normalizeHostname(parsed.hostname)
  if (!isLoopbackHostname(host)) return false
  const port = effectivePort(parsed)
  return blockedPorts.some((blocked) => Number(blocked) > 0 && Number(blocked) === port)
}

/**
 * host 级判定（**唯一一份**）：blocked 名单 / 保留本地后缀 / 私网 / 链路本地 / CGNAT。
 * 导航（normalizeNavigableUrl）、DNS 解析复核（resolveAndVerifyHost）与
 * 页面内请求（shouldBlockSubresource）共用它。
 */
function hostVerdict(hostname) {
  const host = normalizeHostname(hostname)
  if (BLOCKED_HOSTNAMES.has(host) || BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return { blocked: true, message: `${NAVIGATION_DENIED_MESSAGE}: local host ${host} is not reachable from the embedded browser` }
  }
  if (isPrivateIpv4(host) || isPrivateIpv6(host)) {
    return { blocked: true, message: `${NAVIGATION_DENIED_MESSAGE}: private address ${host} is not reachable from the embedded browser` }
  }
  return null
}

function defaultSchemeForInput(raw) {
  const head = raw.split('/')[0] || raw
  const hostCandidate = head.startsWith('[')
    ? head.slice(0, head.indexOf(']') + 1)
    : head.split(':')[0]
  return isLoopbackHostname(hostCandidate) ? 'http://' : 'https://'
}

/**
 * 把用户/模型的输入规范成可导航的 URL，并给出策略结论。
 *
 * `allowLocalhost` 默认为 true：放行显式本机开发地址（如 localhost:3000 / 127.0.0.1:5173），
 * 但始终硬阻断 QuickForge 自身端口、云元数据地址以及非本机私网/保留地址。
 */
export function normalizeNavigableUrl(input, { allowLocalhost = true, blockedPorts = [] } = {}) {
  if (typeof input !== 'string' || !input.trim()) {
    return denied('empty', 'URL is required')
  }
  const raw = input.trim()
  if (/\s/.test(raw)) return denied('invalid', 'URL must not contain whitespace')

  const isHostPort = /^[a-z0-9.-]+:\d+(\/|\?|#|$)/i.test(raw)
  const hasScheme = !isHostPort && /^[a-z][a-z0-9+.-]*:/i.test(raw)
  const candidate = hasScheme ? raw : `${defaultSchemeForInput(raw)}${raw}`

  let parsed
  try {
    parsed = new URL(candidate)
  } catch {
    return denied('invalid', `Not a valid URL: ${raw}`)
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return denied('protocol', `Only http and https URLs can be opened in the browser (got ${parsed.protocol})`)
  }

  const hostname = normalizeHostname(parsed.hostname)
  if (!hostname) return denied('invalid', 'URL has no host')

  if (isBlockedSelfPort(parsed, blockedPorts)) {
    return denied('blocked-self-port', `${NAVIGATION_DENIED_MESSAGE}: QuickForge's own local service port (${effectivePort(parsed)}) cannot be opened in the embedded browser`)
  }

  if (isCloudMetadataHost(hostname)) {
    return denied('blocked-host', `${NAVIGATION_DENIED_MESSAGE}: cloud metadata host ${hostname} is not reachable`)
  }

  if (allowLocalhost && isLoopbackHostname(hostname)) {
    return { ok: true, url: parsed.toString(), origin: parsed.origin, hostname, isLocalhost: true }
  }

  const verdict = hostVerdict(hostname)
  if (verdict) return denied('blocked-host', verdict.message)

  return { ok: true, url: parsed.toString(), origin: parsed.origin, hostname, isLocalhost: false }
}

/**
 * 对非本机字面量的域名做 DNS 解析复核，拦截公网域名解析落到回环/私网地址的 DNS Rebinding 绕过。
 * 即使允许本机开发地址，公网域名仍不得解析到本机/私网。
 */
export async function resolveAndVerifyPublicHost(hostname, { allowLocalhost = true, lookup = dnsLookup } = {}) {
  const host = normalizeHostname(hostname)
  if (!host || isIpLiteral(host)) return { ok: true }
  if (allowLocalhost && isLoopbackHostname(host)) return { ok: true }
  let records
  try {
    records = await lookup(host, { all: true, verbatim: true })
  } catch {
    return { ok: true }
  }
  for (const record of Array.isArray(records) ? records : []) {
    const address = typeof record === 'string' ? record : record?.address
    if (!address) continue
    if (isCloudMetadataHost(address)) {
      return denied('blocked-host', `${NAVIGATION_DENIED_MESSAGE}: host ${host} resolves to cloud metadata address ${address}`)
    }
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

function isTopLevelLocalhost(topLevelUrl) {
  if (typeof topLevelUrl !== 'string' || !topLevelUrl.trim()) return false
  try {
    const parsed = new URL(topLevelUrl)
    return ALLOWED_PROTOCOLS.has(parsed.protocol) && isLoopbackHostname(parsed.hostname)
  } catch {
    return false
  }
}

/**
 * 判定内嵌浏览器「页面内请求」是否必须拦下（默认拒绝未知 scheme）。
 *
 * 分源规则：
 * 1. QuickForge 自身端口与云元数据地址永远阻断（即便顶层是 localhost）。
 * 2. 顶层是本机开发页（localhost / 127.0.0.1 / ::1）时，允许访问非自端口的本机回环地址以支持本地联调。
 * 3. 顶层是公网页面时，一切指向本机/私网的子资源与重定向一律拦截。
 */
export function shouldBlockSubresource(input, { topLevelUrl = '', blockedPorts = [], allowLocalhost = true } = {}) {
  if (typeof input !== 'string' || !input.trim()) return { block: false }
  const raw = input.trim()
  const scheme = raw.match(/^[a-z][a-z0-9+.-]*:/i)?.[0]?.toLowerCase()
  if (!scheme) return { block: false }
  if (INTERNAL_SCHEMES.has(scheme)) return { block: false }
  if (!SUBRESOURCE_HOST_SCHEMES.has(scheme)) {
    return {
      block: true,
      reason: 'protocol',
      message: `${NAVIGATION_DENIED_MESSAGE}: protocol ${scheme} is not allowed in the embedded browser`,
    }
  }
  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    return { block: true, reason: 'invalid', message: `${NAVIGATION_DENIED_MESSAGE}: invalid request URL` }
  }

  if (isBlockedSelfPort(parsed, blockedPorts)) {
    return {
      block: true,
      reason: 'blocked-self-port',
      message: `${NAVIGATION_DENIED_MESSAGE}: QuickForge's own local service port (${effectivePort(parsed)}) cannot be accessed`,
    }
  }

  const hostname = normalizeHostname(parsed.hostname)
  if (isCloudMetadataHost(hostname)) {
    return {
      block: true,
      reason: 'blocked-host',
      message: `${NAVIGATION_DENIED_MESSAGE}: cloud metadata host ${hostname} is not reachable`,
    }
  }

  if (allowLocalhost && isLoopbackHostname(hostname) && isTopLevelLocalhost(topLevelUrl)) {
    return { block: false }
  }

  const verdict = hostVerdict(hostname)
  if (verdict) return { block: true, reason: 'blocked-host', message: verdict.message }
  return { block: false }
}
