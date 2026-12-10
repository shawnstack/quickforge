import {
  PLAIN_NUMBER_PATTERN,
  WORD_PATTERN,
  createSink,
  isSpace,
  matchAt,
  scanDoubledQuote,
  scanQuoted,
  wordSet,
  type CodeHighlightSegment,
} from './shared'

const JSON_PUNCT_PATTERN = /[{}[\],:]+/y

export function tokenizeJson(code: string): CodeHighlightSegment[] {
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
    if (ch === '"') {
      const end = scanQuoted(code, i, '"', true, false)
      let k = end
      while (k < code.length && isSpace(code[k])) k++
      sink.push(code.slice(i, end), code[k] === ':' ? 'property' : 'string')
      i = end
      continue
    }
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      const num = matchAt(PLAIN_NUMBER_PATTERN, code, i)
      if (num) {
        sink.push(num, 'number')
        i += num.length
        continue
      }
    }
    const word = matchAt(WORD_PATTERN, code, i)
    if (word) {
      sink.push(word, word === 'true' || word === 'false' || word === 'null' ? 'number' : 'plain')
      i += word.length
      continue
    }
    const run = matchAt(JSON_PUNCT_PATTERN, code, i)
    if (run) {
      sink.push(run, 'punct')
      i += run.length
      continue
    }
    sink.push(ch, 'plain')
    i++
  }
  return sink.segments
}

const SQL_KEYWORDS = wordSet(`add all alter analyze and any as asc begin between by case cast check collate column commit constraint create cross current_date current_time current_timestamp database default delete desc distinct drop else end escape except exists explain foreign from full function grant group having if in index inner insert intersect into is join key lateral left like limit localtime merge natural not null nulls offset on or order outer over partition precision primary procedure references returning right rollback rollup select set table temporary then time timestamp transaction trigger truncate union unique update values view vacuum when where with recursive materialized generated identity conflict nothing cascade window rows range unbounded preceding following current first last only top character varying integer smallint bigint decimal numeric serial text boolean date interval`)

const SQL_WORD_PATTERN = /[A-Za-z_][A-Za-z0-9_$#@]*/y
const SQL_VAR_PATTERN = /@[A-Za-z_][A-Za-z0-9_]*/y
const SQL_PUNCT_PATTERN = /[()[\],;.=<>+\-*/%|]+/y

export function tokenizeSql(code: string): CodeHighlightSegment[] {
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
    if (code.startsWith('--', i)) {
      let end = code.indexOf('\n', i)
      if (end === -1) end = code.length
      sink.push(code.slice(i, end), 'comment')
      i = end
      continue
    }
    if (code.startsWith('/*', i)) {
      let end = code.indexOf('*/', i + 2)
      end = end === -1 ? code.length : end + 2
      sink.push(code.slice(i, end), 'comment')
      i = end
      continue
    }
    if (ch === "'") {
      const end = scanDoubledQuote(code, i, "'")
      sink.push(code.slice(i, end), 'string')
      i = end
      continue
    }
    if (ch === '"' || ch === '`') {
      const end = ch === '"' ? scanDoubledQuote(code, i, '"') : scanQuoted(code, i, '`', false, true)
      sink.push(code.slice(i, end), 'property')
      i = end
      continue
    }
    if (ch === '@') {
      const variable = matchAt(SQL_VAR_PATTERN, code, i)
      if (variable) {
        sink.push(variable, 'builtin')
        i += variable.length
        continue
      }
    }
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      const num = matchAt(PLAIN_NUMBER_PATTERN, code, i)
      if (num) {
        sink.push(num, 'number')
        i += num.length
        continue
      }
    }
    const word = matchAt(SQL_WORD_PATTERN, code, i)
    if (word) {
      let k = i + word.length
      while (k < code.length && isSpace(code[k])) k++
      if (SQL_KEYWORDS.has(word.toLowerCase())) sink.push(word, 'keyword')
      else if (code[k] === '(') sink.push(word, 'function')
      else sink.push(word, 'plain')
      i += word.length
      continue
    }
    const run = matchAt(SQL_PUNCT_PATTERN, code, i)
    if (run) {
      sink.push(run, 'punct')
      i += run.length
      continue
    }
    sink.push(ch, 'plain')
    i++
  }
  return sink.segments
}

const YAML_LITERAL_WORDS = new Set(['true', 'false', 'yes', 'no', 'null'])
const YAML_KEYWORDS = new Set(['on', 'off', '~'])
const YAML_WORD_PATTERN = /[^\s:#[\]{},"'&|>]+/y
const YAML_ANCHOR_PATTERN = /[&*][^\s:#[\]{},]+/y
const YAML_PUNCT_PATTERN = /[[]{},:]+/y
const YAML_NUMBER_PATTERN = /^[-+]?(?:\d[\d_]*(?:\.\d+)?|0[xX][0-9a-fA-F_]+|\.\d+)(?:[eE][-+]?\d+)?$/

export function tokenizeYaml(code: string): CodeHighlightSegment[] {
  const sink = createSink()
  let i = 0
  let atKey = true
  let afterDash = false
  const leaveKeyPosition = () => {
    atKey = false
    afterDash = false
  }
  while (i < code.length) {
    const ch = code[i]
    if (ch === '\n') {
      sink.push('\n', 'plain')
      atKey = true
      afterDash = false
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
    if (ch === '#' && (i === 0 || isSpace(code[i - 1]))) {
      let end = code.indexOf('\n', i)
      if (end === -1) end = code.length
      sink.push(code.slice(i, end), 'comment')
      leaveKeyPosition()
      i = end
      continue
    }
    if ((atKey || afterDash) && ch === '-' && (code[i + 1] === undefined || code[i + 1] === ' ' || code[i + 1] === '\n')) {
      sink.push('-', 'list')
      afterDash = true
      atKey = false
      i++
      continue
    }
    if (ch === '&' || ch === '*') {
      const anchor = matchAt(YAML_ANCHOR_PATTERN, code, i)
      if (anchor) {
        sink.push(anchor, 'builtin')
        leaveKeyPosition()
        i += anchor.length
        continue
      }
    }
    if (ch === '"' || ch === "'") {
      const end = ch === '"' ? scanQuoted(code, i, '"', true, false) : scanDoubledQuote(code, i, "'")
      sink.push(code.slice(i, end), 'string')
      leaveKeyPosition()
      i = end
      continue
    }
    if ((atKey || afterDash) && (ch === '|' || ch === '>')) {
      sink.push(ch, 'punct')
      leaveKeyPosition()
      i++
      continue
    }
    if (atKey || afterDash) {
      const candidate = matchAt(YAML_WORD_PATTERN, code, i)
      let k = i + candidate.length
      while (k < code.length && (code[k] === ' ' || code[k] === '\t')) k++
      if (candidate && code[k] === ':' && (code[k + 1] === undefined || code[k + 1] === ' ' || code[k + 1] === '\n')) {
        sink.push(candidate, 'property')
        leaveKeyPosition()
        i += candidate.length
        continue
      }
    }
    const word = matchAt(YAML_WORD_PATTERN, code, i)
    if (word) {
      if (YAML_LITERAL_WORDS.has(word.toLowerCase())) sink.push(word, 'number')
      else if (YAML_KEYWORDS.has(word.toLowerCase())) sink.push(word, 'keyword')
      else if (YAML_NUMBER_PATTERN.test(word)) sink.push(word, 'number')
      else sink.push(word, 'plain')
      leaveKeyPosition()
      i += word.length
      continue
    }
    const run = matchAt(YAML_PUNCT_PATTERN, code, i)
    if (run) {
      sink.push(run, 'punct')
      leaveKeyPosition()
      i += run.length
      continue
    }
    sink.push(ch, 'plain')
    leaveKeyPosition()
    i++
  }
  return sink.segments
}

const GRAPHQL_KEYWORDS = wordSet(`directive enum extend fragment implements input interface mutation on query repeatable scalar schema subscription type union true false null`)
const GRAPHQL_WORD_PATTERN = /[A-Za-z_][A-Za-z0-9_]*/y
const GRAPHQL_VARIABLE_PATTERN = /\$[A-Za-z_][A-Za-z0-9_]*/y
const GRAPHQL_DIRECTIVE_PATTERN = /@[A-Za-z_][A-Za-z0-9_]*/y
const GRAPHQL_PUNCT_PATTERN = /[{}()[\],:!|&=.]+/y

export function tokenizeGraphql(code: string): CodeHighlightSegment[] {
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
    if (ch === '#') {
      let end = code.indexOf('\n', i)
      if (end === -1) end = code.length
      sink.push(code.slice(i, end), 'comment')
      i = end
      continue
    }
    if (code.startsWith('"""', i)) {
      let end = code.indexOf('"""', i + 3)
      end = end === -1 ? code.length : end + 3
      sink.push(code.slice(i, end), 'string')
      i = end
      continue
    }
    if (ch === '"') {
      const end = scanQuoted(code, i, '"', true, false)
      sink.push(code.slice(i, end), 'string')
      i = end
      continue
    }
    if (ch === '$') {
      const variable = matchAt(GRAPHQL_VARIABLE_PATTERN, code, i)
      if (variable) {
        sink.push(variable, 'builtin')
        i += variable.length
        continue
      }
    }
    if (ch === '@') {
      const directive = matchAt(GRAPHQL_DIRECTIVE_PATTERN, code, i)
      if (directive) {
        sink.push(directive, 'builtin')
        i += directive.length
        continue
      }
    }
    if (ch >= '0' && ch <= '9') {
      const number = matchAt(PLAIN_NUMBER_PATTERN, code, i)
      if (number) {
        sink.push(number, 'number')
        i += number.length
        continue
      }
    }
    const word = matchAt(GRAPHQL_WORD_PATTERN, code, i)
    if (word) {
      let k = i + word.length
      while (k < code.length && (code[k] === ' ' || code[k] === '\t')) k++
      if (GRAPHQL_KEYWORDS.has(word)) sink.push(word, 'keyword')
      else if (code[k] === '(') sink.push(word, 'function')
      else if (code[k] === ':') sink.push(word, 'property')
      else if (word[0] >= 'A' && word[0] <= 'Z') sink.push(word, 'builtin')
      else sink.push(word, 'plain')
      i += word.length
      continue
    }
    const run = matchAt(GRAPHQL_PUNCT_PATTERN, code, i)
    if (run) {
      sink.push(run, 'punct')
      i += run.length
      continue
    }
    sink.push(ch, 'plain')
    i++
  }
  return sink.segments
}
