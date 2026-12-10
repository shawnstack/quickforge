import { ContentCache, memoizeContent } from '@/lib/render-cache'

import { tokenizeDockerfile, tokenizeMakefile } from './code-highlight/build-files'
import {
  CPP_OPTIONS,
  C_OPTIONS,
  GO_OPTIONS,
  JAVASCRIPT_OPTIONS,
  JAVA_OPTIONS,
  PROTOBUF_OPTIONS,
  PYTHON_OPTIONS,
  RUST_OPTIONS,
  TYPESCRIPT_OPTIONS,
  tokenizeCLike,
} from './code-highlight/c-like'
import {
  APACHE_DIALECT,
  INI_DIALECT,
  NGINX_DIALECT,
  TOML_DIALECT,
  tokenizeConfig,
  tokenizeServerConfig,
} from './code-highlight/config'
import { tokenizeGraphql, tokenizeJson, tokenizeSql, tokenizeYaml } from './code-highlight/data-query'
import { tokenizeDiff, tokenizeMarkdown } from './code-highlight/markup-diff'
import {
  createSink,
  isSpace,
  matchAt,
  scanQuoted,
  wordSet,
  type CodeHighlightSegment,
  type CodeHighlightToken,
} from './code-highlight/shared'
import { tokenizeBash, tokenizePowershell } from './code-highlight/shell'
import { tokenizeCss, tokenizeMarkup } from './code-highlight/web'

export type { CodeHighlightSegment, CodeHighlightToken }

export const MAX_HIGHLIGHT_LENGTH = 200 * 1024

const highlightCache = new ContentCache<CodeHighlightSegment[]>(400, 12 * 1024 * 1024)

export const HIGHLIGHT_TOKEN_CLASSES: Record<CodeHighlightToken, string> = {
  comment: 'qf-hl-comment',
  code: 'qf-hl-code',
  string: 'qf-hl-string',
  keyword: 'qf-hl-keyword',
  number: 'qf-hl-number',
  function: 'qf-hl-function',
  builtin: 'qf-hl-builtin',
  property: 'qf-hl-property',
  punct: 'qf-hl-punct',
  tag: 'qf-hl-tag',
  attr: 'qf-hl-attr',
  heading: 'qf-hl-heading',
  list: 'qf-hl-list',
  quote: 'qf-hl-quote',
  link: 'qf-hl-link',
  strong: 'qf-hl-strong',
  emphasis: 'qf-hl-emphasis',
  addition: 'qf-hl-addition',
  deletion: 'qf-hl-deletion',
  plain: 'qf-hl-plain',
}

const LANGUAGE_ALIASES: Record<string, string> = {
  cjs: 'javascript',
  javascript: 'javascript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  node: 'javascript',
  mts: 'typescript',
  ts: 'typescript',
  tsx: 'typescript',
  typescript: 'typescript',
  json: 'json',
  jsonc: 'json',
  bash: 'bash',
  console: 'bash',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  py: 'python',
  python: 'python',
  python3: 'python',
  css: 'css',
  less: 'css',
  scss: 'css',
  html: 'markup',
  svg: 'markup',
  xhtml: 'markup',
  xml: 'markup',
  mysql: 'sql',
  postgres: 'sql',
  postgresql: 'sql',
  psql: 'sql',
  sql: 'sql',
  sqlite: 'sql',
  c: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  cxx: 'cpp',
  'c++': 'cpp',
  h: 'cpp',
  hh: 'cpp',
  hpp: 'cpp',
  hxx: 'cpp',
  go: 'go',
  golang: 'go',
  java: 'java',
  rs: 'rust',
  rust: 'rust',
  md: 'markdown',
  mdx: 'markdown',
  markdown: 'markdown',
  diff: 'diff',
  patch: 'diff',
  yaml: 'yaml',
  yml: 'yaml',
  ini: 'ini',
  toml: 'toml',
  docker: 'dockerfile',
  dockerfile: 'dockerfile',
  make: 'makefile',
  makefile: 'makefile',
  mak: 'makefile',
  mk: 'makefile',
  powershell: 'powershell',
  ps1: 'powershell',
  pwsh: 'powershell',
  gql: 'graphql',
  graphql: 'graphql',
  proto: 'protobuf',
  protobuf: 'protobuf',
  apache: 'apache',
  apacheconf: 'apache',
  httpd: 'apache',
  nginx: 'nginx',
  nginxconf: 'nginx',
}

const PLAINTEXT_LANGUAGES = new Set(['plaintext', 'text', 'txt'])

const GENERIC_KEYWORDS = wordSet(`abstract and as async await break case catch class const continue default def delete do done elif else elseif end endif enum except extends false finally fn for foreach from func function goto if implements import in include interface internal is let match module namespace new nil no none not null of or override package private protected public raise return sealed self static struct super switch then this throw throws trait true try type undefined until use using var virtual void when where while with yield yes`)
const GENERIC_WORD_PATTERN = /[A-Za-z_][A-Za-z0-9_]*/y
const GENERIC_NUMBER_PATTERN = /(?:0[xX][0-9a-fA-F_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?)/y
const GENERIC_STRUCTURAL_TOKENS: ReadonlySet<CodeHighlightToken> = new Set<CodeHighlightToken>(['comment', 'string', 'keyword'])

const LANGUAGE_TOKENIZERS: Record<string, (code: string) => CodeHighlightSegment[]> = {
  apache: (code) => tokenizeServerConfig(code, APACHE_DIALECT),
  bash: tokenizeBash,
  c: (code) => tokenizeCLike(code, C_OPTIONS),
  cpp: (code) => tokenizeCLike(code, CPP_OPTIONS),
  css: tokenizeCss,
  diff: tokenizeDiff,
  dockerfile: tokenizeDockerfile,
  go: (code) => tokenizeCLike(code, GO_OPTIONS),
  graphql: tokenizeGraphql,
  ini: (code) => tokenizeConfig(code, INI_DIALECT),
  java: (code) => tokenizeCLike(code, JAVA_OPTIONS),
  javascript: (code) => tokenizeCLike(code, JAVASCRIPT_OPTIONS),
  json: tokenizeJson,
  makefile: tokenizeMakefile,
  markdown: tokenizeMarkdown,
  markup: tokenizeMarkup,
  nginx: (code) => tokenizeServerConfig(code, NGINX_DIALECT),
  powershell: tokenizePowershell,
  protobuf: (code) => tokenizeCLike(code, PROTOBUF_OPTIONS),
  python: (code) => tokenizeCLike(code, PYTHON_OPTIONS),
  rust: (code) => tokenizeCLike(code, RUST_OPTIONS),
  sql: tokenizeSql,
  toml: (code) => tokenizeConfig(code, TOML_DIALECT),
  typescript: (code) => tokenizeCLike(code, TYPESCRIPT_OPTIONS),
  yaml: tokenizeYaml,
}

/**
 * Tokenize `code` for a fenced language with module-level content caching so
 * remounts reuse prior results. Returned segment arrays are shared read-only.
 */
export function highlightCode(
  code: string,
  language: string | undefined,
  options: { cache?: boolean } = {},
): CodeHighlightSegment[] {
  if (!code) return []
  if (code.length > MAX_HIGHLIGHT_LENGTH) return [{ text: code, token: 'plain' }]
  const name = (language ?? '').trim().toLowerCase()
  if (!name || PLAINTEXT_LANGUAGES.has(name)) return [{ text: code, token: 'plain' }]
  const compute = () => tokenizeForLanguage(code, name)
  return options.cache === false ? compute() : memoizeContent(highlightCache, [name, code], compute)
}

function tokenizeForLanguage(code: string, name: string): CodeHighlightSegment[] {
  const tokenize = LANGUAGE_TOKENIZERS[LANGUAGE_ALIASES[name] ?? '']
  if (tokenize) {
    const segments = tokenize(code)
    return segments.length ? segments : [{ text: code, token: 'plain' }]
  }
  const segments = tokenizeGeneric(code)
  return segments.some((segment) => GENERIC_STRUCTURAL_TOKENS.has(segment.token))
    ? segments
    : [{ text: code, token: 'plain' }]
}

/** 清空高亮缓存（测试隔离与内存回收）。 */
export function clearHighlightCache(): void {
  highlightCache.clear()
}

function tokenizeGeneric(code: string): CodeHighlightSegment[] {
  const sink = createSink()
  let i = 0
  while (i < code.length) {
    const ch = code[i]
    if (isSpace(ch)) {
      let j = i + 1
      while (j < code.length && isSpace(code[j])) j++
      sink.push(code.slice(i, j), 'plain')
      i = j
      continue
    }
    const atBoundary = i === 0 || isSpace(code[i - 1])
    if (atBoundary && ch === '/' && (code[i + 1] === '/' || code[i + 1] === '*')) {
      const block = code[i + 1] === '*'
      const close = block ? code.indexOf('*/', i + 2) : code.indexOf('\n', i)
      const end = close === -1 ? code.length : close + (block ? 2 : 0)
      sink.push(code.slice(i, end), 'comment')
      i = end
      continue
    }
    if (atBoundary && ch === '#') {
      let end = code.indexOf('\n', i)
      if (end === -1) end = code.length
      sink.push(code.slice(i, end), 'comment')
      i = end
      continue
    }
    if (code.startsWith('<!--', i)) {
      let end = code.indexOf('-->', i + 4)
      end = end === -1 ? code.length : end + 3
      sink.push(code.slice(i, end), 'comment')
      i = end
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const end = scanQuoted(code, i, ch, true, false)
      sink.push(code.slice(i, end), 'string')
      i = end
      continue
    }
    if (ch >= '0' && ch <= '9') {
      const number = matchAt(GENERIC_NUMBER_PATTERN, code, i)
      if (number) {
        sink.push(number, 'number')
        i += number.length
        continue
      }
    }
    const word = matchAt(GENERIC_WORD_PATTERN, code, i)
    if (word) {
      sink.push(word, GENERIC_KEYWORDS.has(word.toLowerCase()) ? 'keyword' : 'plain')
      i += word.length
      continue
    }
    sink.push(ch, 'plain')
    i++
  }
  return sink.segments
}
