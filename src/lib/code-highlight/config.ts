import {
  createSink,
  isSpace,
  matchAt,
  scanQuoted,
  type CodeHighlightSegment,
  type SegmentSink,
} from './shared'

export type ConfigDialect = {
  commentChars: string
  colonSeparator: boolean
  toml: boolean
}

export const TOML_DIALECT: ConfigDialect = { commentChars: '#', colonSeparator: false, toml: true }
export const INI_DIALECT: ConfigDialect = { commentChars: '#;', colonSeparator: true, toml: false }

const CONFIG_BARE_KEY_PATTERN = /[A-Za-z0-9_-]+/y
const CONFIG_DOTTED_KEY_PATTERN = /[A-Za-z0-9_.-]+/y
const CONFIG_NAME_PATTERN = /[A-Za-z0-9_.-]+/y
const CONFIG_WORD_PATTERN = /[A-Za-z_][A-Za-z0-9_.-]*/y
const CONFIG_NUMBER_PATTERN = /-?(?:0[xX][0-9a-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?)/y
const CONFIG_DATE_PATTERN = /\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?/y
const CONFIG_PUNCT_PATTERN = /[=[\]{},]+/y
const TOML_LITERAL_WORDS = new Set(['true', 'false'])
const INI_LITERAL_WORDS = new Set(['true', 'false', 'yes', 'no', 'on', 'off'])

/** Section header contents: `[server]`, `[a.b]`, `[[steps]]`, `["quoted key"]`. */
function pushConfigSectionName(name: string, sink: SegmentSink) {
  let i = 0
  while (i < name.length) {
    const ch = name[i]
    if (ch === ' ' || ch === '\t') {
      let j = i + 1
      while (j < name.length && (name[j] === ' ' || name[j] === '\t')) j++
      sink.push(name.slice(i, j), 'plain')
      i = j
      continue
    }
    if (ch === '"' || ch === "'") {
      const end = scanQuoted(name, i, ch, false, false)
      sink.push(name.slice(i, end), 'string')
      i = end
      continue
    }
    const part = matchAt(CONFIG_NAME_PATTERN, name, i)
    if (part) {
      sink.push(part, 'builtin')
      i += part.length
      continue
    }
    sink.push(ch, 'plain')
    i++
  }
}

export function tokenizeConfig(code: string, dialect: ConfigDialect): CodeHighlightSegment[] {
  const sink = createSink()
  const literals = dialect.toml ? TOML_LITERAL_WORDS : INI_LITERAL_WORDS
  let i = 0
  let atLineStart = true
  while (i < code.length) {
    const ch = code[i]
    if (ch === '\n') {
      sink.push('\n', 'plain')
      atLineStart = true
      i++
      continue
    }
    if (ch === ' ' || ch === '\t') {
      let j = i + 1
      while (j < code.length && (code[j] === ' ' || code[j] === '\t')) j++
      sink.push(code.slice(i, j), 'plain')
      i = j
      continue
    }
    if (dialect.commentChars.includes(ch) && (atLineStart || isSpace(code[i - 1]))) {
      let end = code.indexOf('\n', i)
      if (end === -1) end = code.length
      sink.push(code.slice(i, end), 'comment')
      i = end
      continue
    }
    if (atLineStart && ch === '[') {
      const doubled = dialect.toml && code[i + 1] === '['
      const open = doubled ? 2 : 1
      const close = code.indexOf(doubled ? ']]' : ']', i + open)
      const lineEnd = code.indexOf('\n', i)
      if (close > i + open && (lineEnd === -1 || close < lineEnd)) {
        sink.push(code.slice(i, i + open), 'punct')
        pushConfigSectionName(code.slice(i + open, close), sink)
        sink.push(code.slice(close, close + open), 'punct')
        i = close + open
        atLineStart = false
        continue
      }
    }
    if (ch === '"' || ch === "'") {
      if (dialect.toml && code.startsWith(ch + ch + ch, i)) {
        const delimiter = ch + ch + ch
        let end = code.indexOf(delimiter, i + 3)
        end = end === -1 ? code.length : end + 3
        sink.push(code.slice(i, end), 'string')
        atLineStart = false
        i = end
        continue
      }
      const end = scanQuoted(code, i, ch, dialect.toml && ch === '"', false)
      sink.push(code.slice(i, end), 'string')
      atLineStart = false
      i = end
      continue
    }
    if (ch === '=' || (dialect.colonSeparator && ch === ':')) {
      sink.push(ch, 'punct')
      atLineStart = false
      i++
      continue
    }
    if (atLineStart) {
      const key = matchAt(dialect.toml ? CONFIG_DOTTED_KEY_PATTERN : CONFIG_BARE_KEY_PATTERN, code, i)
      if (key) {
        let k = i + key.length
        while (k < code.length && (code[k] === ' ' || code[k] === '\t')) k++
        if (code[k] === '=' || (dialect.colonSeparator && code[k] === ':')) {
          sink.push(key, 'property')
          atLineStart = false
          i += key.length
          continue
        }
      }
    }
    if (dialect.toml && ch >= '0' && ch <= '9') {
      const date = matchAt(CONFIG_DATE_PATTERN, code, i)
      if (date) {
        sink.push(date, 'number')
        atLineStart = false
        i += date.length
        continue
      }
    }
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      const number = matchAt(CONFIG_NUMBER_PATTERN, code, i)
      if (number) {
        sink.push(number, 'number')
        atLineStart = false
        i += number.length
        continue
      }
    }
    const word = matchAt(CONFIG_WORD_PATTERN, code, i)
    if (word) {
      sink.push(word, literals.has(word.toLowerCase()) ? 'number' : 'plain')
      atLineStart = false
      i += word.length
      continue
    }
    const run = matchAt(CONFIG_PUNCT_PATTERN, code, i)
    if (run) {
      sink.push(run, 'punct')
      atLineStart = false
      i += run.length
      continue
    }
    sink.push(ch, 'plain')
    atLineStart = false
    i++
  }
  return sink.segments
}

export type ServerConfigDialect = {
  variablePattern: RegExp
  angleSections: boolean
}

export const NGINX_DIALECT: ServerConfigDialect = { variablePattern: /\$[A-Za-z_][A-Za-z0-9_]*/y, angleSections: false }
export const APACHE_DIALECT: ServerConfigDialect = { variablePattern: /(?:\$|%)(?:\{[^}\n]*\}|[A-Za-z0-9_]+)/y, angleSections: true }

const SERVER_DIRECTIVE_PATTERN = /[A-Za-z_][A-Za-z0-9_.-]*/y
const SERVER_VALUE_PATTERN = /[^\s;{}()"'#]+/y
const SERVER_NUMBER_PATTERN = /\d+(?:\.\d+)?[kKmMgGhHdD]?/y
const SERVER_PUNCT_PATTERN = /[{};()]+/y
const APACHE_SECTION_ARG_PATTERN = /[^\s>"']+/y

/** Emit one `<Directory …>` / `</Directory>` Apache section; returns after `>`. */
function pushAngleSection(code: string, start: number, sink: SegmentSink): number {
  const closing = code[start + 1] === '/'
  sink.push(closing ? '</' : '<', 'punct')
  let i = start + (closing ? 2 : 1)
  let first = true
  while (i < code.length) {
    const ch = code[i]
    if (isSpace(ch)) {
      let j = i + 1
      while (j < code.length && isSpace(code[j])) j++
      sink.push(code.slice(i, j), 'plain')
      i = j
      continue
    }
    if (ch === '>') {
      sink.push('>', 'punct')
      return i + 1
    }
    if (ch === '"' || ch === "'") {
      const end = scanQuoted(code, i, ch, false, false)
      sink.push(code.slice(i, end), 'string')
      i = end
      continue
    }
    if (first) {
      const name = matchAt(SERVER_DIRECTIVE_PATTERN, code, i)
      if (name) {
        sink.push(name, 'tag')
        first = false
        i += name.length
        continue
      }
    }
    const argument = matchAt(APACHE_SECTION_ARG_PATTERN, code, i)
    if (argument) {
      sink.push(argument, 'attr')
      i += argument.length
      continue
    }
    sink.push(ch, 'plain')
    i++
  }
  return i
}

export function tokenizeServerConfig(code: string, dialect: ServerConfigDialect): CodeHighlightSegment[] {
  const sink = createSink()
  let i = 0
  let statementStart = true
  while (i < code.length) {
    const ch = code[i]
    if (isSpace(ch)) {
      let j = i + 1
      while (j < code.length && isSpace(code[j])) j++
      const run = code.slice(i, j)
      sink.push(run, 'plain')
      if (run.includes('\n')) statementStart = true
      i = j
      continue
    }
    if (ch === '#' && (statementStart || isSpace(code[i - 1]))) {
      let end = code.indexOf('\n', i)
      if (end === -1) end = code.length
      sink.push(code.slice(i, end), 'comment')
      i = end
      continue
    }
    if (dialect.angleSections && ch === '<') {
      i = pushAngleSection(code, i, sink)
      statementStart = false
      continue
    }
    if (ch === '"' || ch === "'") {
      const end = scanQuoted(code, i, ch, true, false)
      sink.push(code.slice(i, end), 'string')
      statementStart = false
      i = end
      continue
    }
    if (ch === '$' || ch === '%') {
      const variable = matchAt(dialect.variablePattern, code, i)
      if (variable) {
        sink.push(variable, 'builtin')
        statementStart = false
        i += variable.length
        continue
      }
    }
    if (ch >= '0' && ch <= '9') {
      const number = matchAt(SERVER_NUMBER_PATTERN, code, i)
      if (number) {
        sink.push(number, 'number')
        statementStart = false
        i += number.length
        continue
      }
    }
    const word = matchAt(SERVER_DIRECTIVE_PATTERN, code, i)
    if (word) {
      sink.push(word, statementStart ? 'keyword' : 'plain')
      statementStart = false
      i += word.length
      continue
    }
    const run = matchAt(SERVER_PUNCT_PATTERN, code, i)
    if (run) {
      sink.push(run, 'punct')
      if (run.includes('{') || run.includes('}') || run.includes(';')) statementStart = true
      i += run.length
      continue
    }
    const value = matchAt(SERVER_VALUE_PATTERN, code, i)
    if (value) {
      sink.push(value, 'plain')
      statementStart = false
      i += value.length
      continue
    }
    sink.push(ch, 'plain')
    statementStart = false
    i++
  }
  return sink.segments
}
