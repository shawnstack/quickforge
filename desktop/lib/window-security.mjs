const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

/** 仅允许安全外部协议交给操作系统外壳打开，阻断 file:/smb:/ms-msdt: 等高危协议。 */
export function isAllowedExternalUrl(targetUrl) {
  if (typeof targetUrl !== 'string' || !targetUrl.trim()) return false
  try {
    const parsed = new URL(targetUrl.trim())
    return ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol)
  } catch {
    return false
  }
}

/** 校验目标地址与本地 QuickForge 服务是否严格同源。 */
export function isSameOriginUrl(targetUrl, serviceUrl) {
  if (typeof targetUrl !== 'string' || typeof serviceUrl !== 'string') return false
  try {
    const target = new URL(targetUrl)
    const service = new URL(serviceUrl)
    return target.origin !== 'null' && target.origin === service.origin
  } catch {
    return false
  }
}
