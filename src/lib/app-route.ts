export const SHARE_ROUTE_PATH_PATTERN = /^\/share\/([^/]+)\/?$/

/**
 * 命中 `/share/<id>` 时返回解码后的分享 id，其余路径返回 undefined（渲染主应用）。
 * 只匹配单段 id：`/share/a/b` 不是分享链接，回落主应用而不是把 `a` 当 id。
 */
export function resolveShareRouteId(pathname: string): string | undefined {
  const rawShareId = pathname.match(SHARE_ROUTE_PATH_PATTERN)?.[1]
  if (!rawShareId) return undefined
  try {
    return decodeURIComponent(rawShareId)
  } catch {
    return undefined
  }
}
