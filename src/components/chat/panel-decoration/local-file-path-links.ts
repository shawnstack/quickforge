export const LOCAL_FILE_PATH_REGEX =
  /(?<![\w./\\:-])(?:[A-Za-z]:[\\/][^\s"'<>`]+|(?:\/Users|\/home|\/workspace|\/mnt|\/Volumes)\/[^\s"'<>`]+|[A-Za-z0-9_-]+(?:[\\/][A-Za-z0-9_.-]+)*[\\/][A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,8}(?:(?::\d+(?::\d+)?)|(?:#[Ll]\d+(?:-[Ll]?\d+)?))?(?![A-Za-z0-9]))/g

const TRAILING_PATH_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?', ')', ']', '}', '>', '。', '，', '；', '：', '！', '？', '）', '】', '》'])
const CJK_TEXT_REGEX = /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]/
const PATH_EXTENSION_TAIL_REGEX = /\.[A-Za-z0-9]{1,8}(?:(?::\d+(?::\d+)?)|(?:#[Ll]\d+(?:-[Ll]?\d+)?))?$/
const HASH_LINE_SUFFIX_REGEX = /^(.*)#L(\d+)(?:-L?\d+)?$/i
const COLON_LINE_COL_SUFFIX_REGEX = /^(.*):(\d+):\d+$/
const COLON_LINE_SUFFIX_REGEX = /^(.*):(\d+)$/

function trimTrailingPathPunctuation(value: string) {
  let end = value.length
  while (end > 0 && TRAILING_PATH_PUNCTUATION.has(value[end - 1])) end -= 1
  return { path: value.slice(0, end), suffix: value.slice(end) }
}

function splitCandidateLineSuffix(candidate: string): { path: string; line?: number } {
  const hashMatch = HASH_LINE_SUFFIX_REGEX.exec(candidate)
  if (hashMatch && hashMatch[1]) {
    const line = Number.parseInt(hashMatch[2], 10)
    if (Number.isFinite(line) && line > 0) return { path: hashMatch[1], line }
  }
  const colonLineColMatch = COLON_LINE_COL_SUFFIX_REGEX.exec(candidate)
  if (colonLineColMatch && colonLineColMatch[1] && !/^[A-Za-z]$/.test(colonLineColMatch[1])) {
    const line = Number.parseInt(colonLineColMatch[2], 10)
    if (Number.isFinite(line) && line > 0) return { path: colonLineColMatch[1], line }
  }
  const colonLineMatch = COLON_LINE_SUFFIX_REGEX.exec(candidate)
  if (colonLineMatch && colonLineMatch[1] && !/^[A-Za-z]$/.test(colonLineMatch[1])) {
    const line = Number.parseInt(colonLineMatch[2], 10)
    if (Number.isFinite(line) && line > 0) return { path: colonLineMatch[1], line }
  }
  return { path: candidate }
}

/**
 * 正则只负责召回，真正要链接的路径终点由这里解析（按序）：
 * 1. 剥掉末尾标点（中英文均含）；
 * 2. 候选无 CJK 字符 → 直接接受并拆分可选行号后缀（`D:\repo\dist 后面` 这类无扩展名目录路径不受影响）；
 * 3. 候选本身以扩展名（含可选 `:line` / `#Lline`）结尾 → 接受整串（含 CJK 段的合法路径，如 `D:\文档\说明.md`）；
 * 4. 从左到右找 CJK 位置截断，取第一个使剩余部分以扩展名（含可选行号）结尾的位置：
 *    `D:\repo\index.css后面还有文字` → `D:\repo\index.css`，剩余文字回到正文；
 * 5. 找不到有效截断（如 `D:\logs\debug后面`，无扩展名定位不了终点）→ 返回 null 放弃链接，
 *    宁可不链接也不把正文吞进路径。
 */
export function resolveLocalFilePathCandidate(rawMatch: string): { path: string; line?: number; suffix: string } | null {
  const { path: trimmed, suffix } = trimTrailingPathPunctuation(rawMatch)
  if (!trimmed) return null
  if (!CJK_TEXT_REGEX.test(trimmed) || PATH_EXTENSION_TAIL_REGEX.test(trimmed)) {
    const { path, line } = splitCandidateLineSuffix(trimmed)
    return line ? { path, line, suffix } : { path, suffix }
  }

  for (let index = 0; index < trimmed.length; index += 1) {
    if (!CJK_TEXT_REGEX.test(trimmed.charAt(index))) continue
    const candidate = trimmed.slice(0, index)
    if (candidate && PATH_EXTENSION_TAIL_REGEX.test(candidate)) {
      const { path, line } = splitCandidateLineSuffix(candidate)
      const tail = trimmed.slice(index) + suffix
      return line ? { path, line, suffix: tail } : { path, suffix: tail }
    }
  }
  return null
}

export type LocalFilePathSegment =
  | { kind: 'text'; value: string }
  | { kind: 'path'; path: string; line?: number }

/**
 * Split a plain text run into literal text and path segments.
 *
 * The regex carries `lastIndex` state, so it is reset per call: a leftover
 * position from a previous call used to make one node skip its match.
 */
export function splitLocalFilePaths(text: string): LocalFilePathSegment[] {
  if (!text.includes('/') && !text.includes('\\')) {
    return [{ kind: 'text', value: text }]
  }
  LOCAL_FILE_PATH_REGEX.lastIndex = 0
  let match = LOCAL_FILE_PATH_REGEX.exec(text)
  if (!match) {
    LOCAL_FILE_PATH_REGEX.lastIndex = 0
    return [{ kind: 'text', value: text }]
  }

  const segments: LocalFilePathSegment[] = []
  let lastIndex = 0
  while (match) {
    const resolved = resolveLocalFilePathCandidate(match[0])
    if (resolved) {
      const start = match.index
      if (start > lastIndex) segments.push({ kind: 'text', value: text.slice(lastIndex, start) })
      segments.push(resolved.line ? { kind: 'path', path: resolved.path, line: resolved.line } : { kind: 'path', path: resolved.path })
      if (resolved.suffix) segments.push({ kind: 'text', value: resolved.suffix })
      lastIndex = start + match[0].length
    }
    match = LOCAL_FILE_PATH_REGEX.exec(text)
  }
  LOCAL_FILE_PATH_REGEX.lastIndex = 0
  if (segments.length === 0) return [{ kind: 'text', value: text }]
  if (lastIndex < text.length) segments.push({ kind: 'text', value: text.slice(lastIndex) })
  return segments
}
