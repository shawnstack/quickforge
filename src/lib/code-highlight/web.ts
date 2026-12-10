import {
  createSink,
  isIdentStart,
  isSpace,
  matchAt,
  scanQuoted,
  type CodeHighlightSegment,
} from './shared'

const CSS_AT_RULE_PATTERN = /@[-a-zA-Z]+/y
const CSS_SELECTOR_PATTERN = /[.#][A-Za-z_][A-Za-z0-9_-]*/y
const CSS_PSEUDO_PATTERN = /:{1,2}[A-Za-z-]+/y
const CSS_WORD_PATTERN = /-{0,2}[A-Za-z_][A-Za-z0-9_-]*/y
const CSS_SELECTOR_PUNCT_PATTERN = /[>+~*,]+/y
const CSS_HEX_PATTERN = /#[0-9a-fA-F]{3,8}/y
const CSS_IMPORTANT_PATTERN = /![ \t]*important/y
const CSS_NUMBER_PATTERN = /-?(?:\d[\d.]*|\.\d[\d.]*)(?:%|[a-zA-Z]+)?/y
const CSS_DECL_PUNCT_PATTERN = /[(){}:,]+/y

/** Tokenize CSS/SCSS/LESS; `name(` in declaration values maps to `builtin` to match legacy highlight.js. */
export function tokenizeCss(code: string): CodeHighlightSegment[] {
  const sink = createSink()
  let i = 0
  let inDeclaration = false
  let atRuleCondition = false
  while (i < code.length) {
    const ch = code[i]
    if (isSpace(ch)) {
      let j = i + 1
      while (j < code.length && isSpace(code[j])) j++
      sink.push(code.slice(i, j), 'plain')
      i = j
      continue
    }
    if (code.startsWith('/*', i)) {
      let end = code.indexOf('*/', i + 2)
      end = end === -1 ? code.length : end + 2
      sink.push(code.slice(i, end), 'comment')
      i = end
      continue
    }
    if (ch === '"' || ch === "'") {
      const end = scanQuoted(code, i, ch, true, false)
      sink.push(code.slice(i, end), 'string')
      i = end
      continue
    }
    if (!inDeclaration) {
      if (ch === '{') {
        sink.push('{', 'punct')
        inDeclaration = true
        atRuleCondition = false
        i++
        continue
      }
      if (ch === '@') {
        const atRule = matchAt(CSS_AT_RULE_PATTERN, code, i)
        if (atRule) {
          sink.push(atRule, 'keyword')
          atRuleCondition = /^@(media|supports|container|layer|scope|page|property|starting-style)/i.test(atRule)
          i += atRule.length
          continue
        }
      }
      const selector = matchAt(CSS_SELECTOR_PATTERN, code, i)
      if (selector) {
        sink.push(selector, 'attr')
        i += selector.length
        continue
      }
      const pseudo = matchAt(CSS_PSEUDO_PATTERN, code, i)
      if (pseudo) {
        sink.push(pseudo, 'tag')
        i += pseudo.length
        continue
      }
      if ((ch >= '0' && ch <= '9') || (ch === '.' && (code[i + 1] ?? '') >= '0' && (code[i + 1] ?? '') <= '9')) {
        const num = matchAt(CSS_NUMBER_PATTERN, code, i)
        if (num) {
          sink.push(num, 'number')
          i += num.length
          continue
        }
      }
      const word = matchAt(CSS_WORD_PATTERN, code, i)
      if (word) {
        let k = i + word.length
        while (k < code.length && (code[k] === ' ' || code[k] === '\t')) k++
        sink.push(word, atRuleCondition && code[k] === ':' ? 'property' : 'tag')
        i += word.length
        continue
      }
      const run = matchAt(CSS_SELECTOR_PUNCT_PATTERN, code, i)
      if (run) {
        sink.push(run, 'punct')
        i += run.length
        continue
      }
      sink.push(ch, 'punct')
      i++
      continue
    }
    if (ch === '}') {
      sink.push('}', 'punct')
      inDeclaration = false
      i++
      continue
    }
    if (ch === ';') {
      sink.push(';', 'punct')
      i++
      continue
    }
    if (ch === '#') {
      const hex = matchAt(CSS_HEX_PATTERN, code, i)
      if (hex) {
        sink.push(hex, 'number')
        i += hex.length
        continue
      }
    }
    if (ch === '.' || ch === '#') {
      const nested = matchAt(CSS_SELECTOR_PATTERN, code, i)
      if (nested) {
        sink.push(nested, 'attr')
        i += nested.length
        continue
      }
    }
    if (ch === '!') {
      const important = matchAt(CSS_IMPORTANT_PATTERN, code, i)
      if (important) {
        sink.push(important, 'keyword')
        i += important.length
        continue
      }
    }
    if ((ch >= '0' && ch <= '9') || ch === '.' || (ch === '-' && (code[i + 1] ?? '') >= '0' && (code[i + 1] ?? '') <= '9')) {
      const num = matchAt(CSS_NUMBER_PATTERN, code, i)
      if (num) {
        sink.push(num, 'number')
        i += num.length
        continue
      }
    }
    const word = matchAt(CSS_WORD_PATTERN, code, i)
    if (word) {
      let k = i + word.length
      while (k < code.length && (code[k] === ' ' || code[k] === '\t')) k++
      if (code[k] === ':') sink.push(word, 'property')
      else if (code[k] === '(') sink.push(word, 'builtin')
      else sink.push(word, 'plain')
      i += word.length
      continue
    }
    const run = matchAt(CSS_DECL_PUNCT_PATTERN, code, i)
    if (run) {
      sink.push(run, 'punct')
      i += run.length
      continue
    }
    sink.push(ch, 'punct')
    i++
  }
  return sink.segments
}

const MARKUP_NAME_PATTERN = /[A-Za-z][A-Za-z0-9_.:-]*/y
const MARKUP_ATTR_PATTERN = /[A-Za-z_:@-][^\s=/>"'<]*/y

export function tokenizeMarkup(code: string): CodeHighlightSegment[] {
  const sink = createSink()
  let i = 0
  while (i < code.length) {
    const ch = code[i]
    if (code.startsWith('<!--', i)) {
      let end = code.indexOf('-->', i + 4)
      end = end === -1 ? code.length : end + 3
      sink.push(code.slice(i, end), 'comment')
      i = end
      continue
    }
    if (code.startsWith('<![CDATA[', i)) {
      let end = code.indexOf(']]>', i + 9)
      end = end === -1 ? code.length : end + 3
      sink.push(code.slice(i, end), 'comment')
      i = end
      continue
    }
    if (code.startsWith('<!', i)) {
      let end = code.indexOf('>', i)
      end = end === -1 ? code.length : end + 1
      sink.push(code.slice(i, end), 'keyword')
      i = end
      continue
    }
    if (code.startsWith('<?', i)) {
      let end = code.indexOf('?>', i)
      end = end === -1 ? code.length : end + 2
      sink.push(code.slice(i, end), 'keyword')
      i = end
      continue
    }
    const closing = code[i + 1] === '/'
    const nameStart = i + (closing ? 2 : 1)
    if (ch === '<' && isIdentStart(code[nameStart])) {
      const name = matchAt(MARKUP_NAME_PATTERN, code, nameStart)
      if (!name) {
        sink.push('<', 'plain')
        i++
        continue
      }
      sink.push(closing ? '</' : '<', 'punct')
      sink.push(name, 'tag')
      let cursor = nameStart + name.length
      if (closing) {
        const gt = code.indexOf('>', cursor)
        if (gt === -1) {
          sink.push(code.slice(cursor), 'plain')
          i = code.length
          continue
        }
        if (cursor < gt) sink.push(code.slice(cursor, gt), 'plain')
        sink.push('>', 'punct')
        i = gt + 1
        continue
      }
      while (cursor < code.length) {
        const c = code[cursor]
        if (isSpace(c)) {
          let j = cursor + 1
          while (j < code.length && isSpace(code[j])) j++
          sink.push(code.slice(cursor, j), 'plain')
          cursor = j
          continue
        }
        if (c === '/' && code[cursor + 1] === '>') {
          sink.push('/>', 'punct')
          cursor += 2
          break
        }
        if (c === '>') {
          sink.push('>', 'punct')
          cursor++
          break
        }
        if (c === '"' || c === "'") {
          const end = scanQuoted(code, cursor, c, false, false)
          sink.push(code.slice(cursor, end), 'string')
          cursor = end
          continue
        }
        if (c === '=') {
          sink.push('=', 'punct')
          cursor++
          const n = code[cursor]
          if (n && n !== '"' && n !== "'" && !isSpace(n) && n !== '>' && n !== '/') {
            let j = cursor
            while (j < code.length && !isSpace(code[j]) && code[j] !== '>' && code[j] !== '/') j++
            if (j > cursor) {
              sink.push(code.slice(cursor, j), 'string')
              cursor = j
            }
          }
          continue
        }
        const attr = matchAt(MARKUP_ATTR_PATTERN, code, cursor)
        if (attr) {
          sink.push(attr, 'attr')
          cursor += attr.length
          continue
        }
        sink.push(c, 'punct')
        cursor++
      }
      i = cursor
      continue
    }
    let end = code.indexOf('<', i + 1)
    if (end === -1) end = code.length
    sink.push(code.slice(i, end), 'plain')
    i = end
  }
  return sink.segments
}
