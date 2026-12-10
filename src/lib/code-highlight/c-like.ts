import {
  IDENT_PATTERN,
  NUMBER_PATTERN,
  NUMBER_SUFFIX_PATTERN,
  WORD_PATTERN,
  createSink,
  findMatching,
  isIdentStart,
  isSpace,
  matchAt,
  scanQuoted,
  wordSet,
  type CodeHighlightSegment,
  type SegmentSink,
} from './shared'

const C_LIKE_PUNCT_PATTERN = /[{}()[\]<>=+\-*/%&|^!~?:;,.@#]+/y

export type CLikeOptions = {
  keywords: Set<string>
  builtins: Set<string>
  lineComment?: string
  blockComment?: readonly [string, string]
  templateString?: boolean
  rawString?: boolean
  tripleQuoted?: boolean
  stringPrefixes?: boolean
  regexLiteral?: boolean
  jsx?: boolean
  annotation?: boolean
  preprocessor?: boolean
  lifetime?: boolean
  numberSuffix?: boolean
  properties?: boolean
}

const BLOCK_COMMENT: readonly [string, string] = ['/*', '*/']

const REGEX_CONTEXTS = new Set([
  '', '(', '[', '{', ',', ';', ':', '?', '!', '=>', '=', '&&', '||', '??', '&', '|', '+', '-', '*', '%', '~', '^',
  'return', 'case', 'typeof', 'instanceof', 'in', 'of', 'delete', 'void', 'new', 'do', 'else', 'throw',
])

const JSX_CONTEXTS = new Set(['', '(', '{', ',', ';', ':', '?', '=>', '=', '&&', '||', '??', '!', '}', '>', 'return', 'case', 'else'])

const MAX_JSX_INTERPOLATION_DEPTH = 32

const JSX_TAG_NAME_PATTERN = /[A-Za-z][A-Za-z0-9_.-]*/y
const JSX_ATTR_NAME_PATTERN = /[A-Za-z_@$][A-Za-z0-9_:$-]*/y
const PYTHON_PREFIX_PATTERN = /[rRbBuUfF]{1,2}(?=['"])/y
const RUST_LIFETIME_PATTERN = /[A-Za-z_][A-Za-z0-9_]*/y

export function tokenizeCLike(code: string, options: CLikeOptions, jsxRecursionDepth = 0): CodeHighlightSegment[] {
  const sink = createSink()
  const { keywords, builtins } = options
  let i = 0
  let prev = ''
  let jsxDepth = 0

  while (i < code.length) {
    const ch = code[i]

    if (isSpace(ch)) {
      let j = i + 1
      while (j < code.length && isSpace(code[j])) j++
      sink.push(code.slice(i, j), 'plain')
      i = j
      continue
    }

    if (options.lineComment && code.startsWith(options.lineComment, i)) {
      let end = code.indexOf('\n', i)
      if (end === -1) end = code.length
      sink.push(code.slice(i, end), 'comment')
      prev = '//'
      i = end
      continue
    }

    if (options.blockComment && code.startsWith(options.blockComment[0], i)) {
      let end = code.indexOf(options.blockComment[1], i + options.blockComment[0].length)
      end = end === -1 ? code.length : end + options.blockComment[1].length
      sink.push(code.slice(i, end), 'comment')
      prev = '/*'
      i = end
      continue
    }

    if (options.preprocessor && ch === '#' && (i === 0 || code[i - 1] === '\n')) {
      const directive = matchAt(WORD_PATTERN, code, i + 1)
      if (directive) {
        sink.push(code.slice(i, i + 1 + directive.length), 'keyword')
        prev = '#'
        i += 1 + directive.length
        continue
      }
    }

    if (options.tripleQuoted && (code.startsWith('"""', i) || code.startsWith("'''", i))) {
      const delim = code.slice(i, i + 3)
      let end = code.indexOf(delim, i + 3)
      end = end === -1 ? code.length : end + 3
      sink.push(code.slice(i, end), 'string')
      prev = '"'
      i = end
      continue
    }

    if (options.stringPrefixes && /[rRbBuUfF]/.test(ch)) {
      const prefix = matchAt(PYTHON_PREFIX_PATTERN, code, i)
      if (prefix) {
        const end = scanQuoted(code, i + prefix.length, code[i + prefix.length], true, false)
        sink.push(code.slice(i, end), 'string')
        prev = '"'
        i = end
        continue
      }
    }

    if (options.lifetime && ch === "'") {
      const name = matchAt(RUST_LIFETIME_PATTERN, code, i + 1)
      if (name && code[i + 1 + name.length] !== "'") {
        sink.push(code.slice(i, i + 1 + name.length), 'builtin')
        prev = "'"
        i += 1 + name.length
        continue
      }
      const end = scanQuoted(code, i, "'", true, false)
      sink.push(code.slice(i, end), 'string')
      prev = '"'
      i = end
      continue
    }

    if (ch === '"' || ch === "'") {
      const end = scanQuoted(code, i, ch, true, false)
      sink.push(code.slice(i, end), 'string')
      prev = '"'
      i = end
      continue
    }

    if (ch === '`' && (options.templateString || options.rawString)) {
      const end = scanQuoted(code, i, '`', Boolean(options.templateString), true)
      sink.push(code.slice(i, end), 'string')
      prev = '"'
      i = end
      continue
    }

    if (options.regexLiteral && ch === '/' && REGEX_CONTEXTS.has(prev)) {
      let j = i + 1
      let close = -1
      while (j < code.length) {
        const c = code[j]
        if (c === '\\') {
          j += 2
          continue
        }
        if (c === '\n') break
        if (c === '/') {
          close = j
          break
        }
        j++
      }
      if (close !== -1) {
        j = close + 1
        while (j < code.length && code[j] >= 'a' && code[j] <= 'z') j++
        sink.push(code.slice(i, j), 'string')
        prev = '"'
        i = j
        continue
      }
    }

    if (options.annotation && ch === '@') {
      const name = matchAt(IDENT_PATTERN, code, i + 1)
      if (name) {
        sink.push(code.slice(i, i + 1 + name.length), 'builtin')
        prev = '@'
        i += 1 + name.length
        continue
      }
    }

    if ((ch >= '0' && ch <= '9') || (ch === '.' && code[i + 1] >= '0' && code[i + 1] <= '9')) {
      const core = matchAt(NUMBER_PATTERN, code, i)
      let end = i + core.length
      if (options.numberSuffix) end += matchAt(NUMBER_SUFFIX_PATTERN, code, end).length
      sink.push(code.slice(i, end), 'number')
      prev = '0'
      i = end
      continue
    }

    if (isIdentStart(ch)) {
      const word = matchAt(IDENT_PATTERN, code, i)
      let k = i + word.length
      while (k < code.length && isSpace(code[k])) k++
      if (keywords.has(word)) sink.push(word, 'keyword')
      else if (builtins.has(word)) sink.push(word, 'builtin')
      else if (code[k] === '(') sink.push(word, 'function')
      else if (options.properties && prev.endsWith('.')) sink.push(word, 'property')
      else sink.push(word, 'plain')
      prev = word
      i += word.length
      continue
    }

    if (options.jsx && ch === '<' && (jsxDepth > 0 || JSX_CONTEXTS.has(prev))) {
      const isTag = isIdentStart(code[i + 1]) || (code[i + 1] === '/' && isIdentStart(code[i + 2]))
      if (isTag) {
        const element = emitJsxElement(code, i, sink, options, jsxRecursionDepth)
        if (element.kind === 'open') jsxDepth++
        else if (element.kind === 'closing') jsxDepth = Math.max(0, jsxDepth - 1)
        prev = '>'
        i = element.end
        continue
      }
    }

    const run = matchAt(C_LIKE_PUNCT_PATTERN, code, i)
    if (run) {
      sink.push(run, 'punct')
      prev = run
      i += run.length
      continue
    }

    sink.push(ch, 'plain')
    prev = ch
    i++
  }
  return sink.segments
}

/** Emit one JSX element (`<tag attrs>`, `<tag/>` or `</tag>`) at `start`. */
function emitJsxElement(
  code: string,
  start: number,
  sink: SegmentSink,
  options: CLikeOptions,
  jsxRecursionDepth = 0,
): { end: number; kind: 'open' | 'self-closed' | 'closing' | 'broken' } {
  let i = start
  if (code[i + 1] === '/') {
    sink.push('</', 'punct')
    i += 2
    const name = matchAt(JSX_TAG_NAME_PATTERN, code, i)
    if (name) {
      sink.push(name, 'tag')
      i += name.length
    }
    const gt = code.indexOf('>', i)
    if (gt === -1) {
      sink.push(code.slice(i), 'plain')
      return { end: code.length, kind: 'broken' }
    }
    if (i < gt) sink.push(code.slice(i, gt), 'plain')
    sink.push('>', 'punct')
    return { end: gt + 1, kind: 'closing' }
  }

  sink.push('<', 'punct')
  i++
  const name = matchAt(JSX_TAG_NAME_PATTERN, code, i)
  if (!name) return { end: i, kind: 'broken' }
  sink.push(name, 'tag')
  i += name.length

  while (i < code.length) {
    const ch = code[i]
    if (isSpace(ch)) {
      let j = i + 1
      while (j < code.length && isSpace(code[j])) j++
      sink.push(code.slice(i, j), 'plain')
      i = j
      continue
    }
    if (ch === '/' && code[i + 1] === '>') {
      sink.push('/>', 'punct')
      return { end: i + 2, kind: 'self-closed' }
    }
    if (ch === '>') {
      sink.push('>', 'punct')
      return { end: i + 1, kind: 'open' }
    }
    if (ch === '"' || ch === "'") {
      const end = scanQuoted(code, i, ch, true, false)
      sink.push(code.slice(i, end), 'string')
      i = end
      continue
    }
    if (ch === '{') {
      const close = findMatching(code, i, '{', '}')
      const end = close === -1 ? code.length : close + 1
      sink.push('{', 'punct')
      if (jsxRecursionDepth >= MAX_JSX_INTERPOLATION_DEPTH) {
        sink.push(code.slice(i + 1, end), 'plain')
        i = end
        continue
      }
      const inner = close === -1 ? code.slice(i + 1) : code.slice(i + 1, close)
      for (const segment of tokenizeCLike(inner, options, jsxRecursionDepth + 1)) sink.push(segment.text, segment.token)
      if (close !== -1) sink.push('}', 'punct')
      i = end
      continue
    }
    if (ch === '=') {
      sink.push('=', 'punct')
      i++
      continue
    }
    const attr = matchAt(JSX_ATTR_NAME_PATTERN, code, i)
    if (attr) {
      sink.push(attr, 'attr')
      i += attr.length
      continue
    }
    sink.push(ch, 'punct')
    i++
  }
  return { end: code.length, kind: 'broken' }
}

const JAVASCRIPT_KEYWORDS = wordSet(`async await break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield true false null undefined`)
const TYPESCRIPT_EXTRA_KEYWORDS = wordSet(`abstract any as asserts bigint boolean declare enum implements infer interface is keyof module namespace never number object out override package private protected public readonly satisfies string symbol type unknown`)
const JS_LIKE_BUILTINS = wordSet(`console window document globalThis process module exports require fetch localStorage sessionStorage setTimeout setInterval clearTimeout clearInterval queueMicrotask structuredClone NaN Infinity Math JSON Object Array String Number Boolean Function Symbol RegExp Error Date Map Set WeakMap WeakSet Promise Proxy Reflect ArrayBuffer DataView Intl BigInt`)

export const JAVASCRIPT_OPTIONS: CLikeOptions = {
  keywords: JAVASCRIPT_KEYWORDS,
  builtins: JS_LIKE_BUILTINS,
  lineComment: '//',
  blockComment: BLOCK_COMMENT,
  templateString: true,
  regexLiteral: true,
  jsx: true,
  properties: true,
}

export const TYPESCRIPT_OPTIONS: CLikeOptions = {
  ...JAVASCRIPT_OPTIONS,
  keywords: new Set([...JAVASCRIPT_KEYWORDS, ...TYPESCRIPT_EXTRA_KEYWORDS]),
}

const PYTHON_KEYWORDS = wordSet(`False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case`)
const PYTHON_BUILTINS = wordSet(`print len range open int float complex str bool list dict set tuple bytes bytearray frozenset type isinstance issubclass super object enumerate zip map filter sorted reversed sum min max abs round pow divmod input format repr hash id hex oct bin iter next callable hasattr getattr setattr delattr vars dir staticmethod classmethod property exit quit self cls Exception BaseException ValueError TypeError KeyError IndexError RuntimeError StopIteration StopAsyncIteration NotImplementedError AssertionError __name__ __main__ __init__`)

export const PYTHON_OPTIONS: CLikeOptions = {
  keywords: PYTHON_KEYWORDS,
  builtins: PYTHON_BUILTINS,
  lineComment: '#',
  tripleQuoted: true,
  stringPrefixes: true,
  annotation: true,
  properties: true,
}

const JAVA_KEYWORDS = wordSet(`abstract assert boolean break byte case catch char class continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null var record sealed permits yield`)
const JAVA_BUILTINS = wordSet(`String Integer Long Double Float Boolean Byte Short Character Object System Math List ArrayList LinkedList Map HashMap TreeMap Set HashSet TreeSet Optional Stream Objects Arrays Collections StringBuilder StringBuffer Thread Runnable Callable Exception RuntimeException IllegalArgumentException IllegalStateException Error Override Deprecated SuppressWarnings SafeVarargs FunctionalInterface`)

export const JAVA_OPTIONS: CLikeOptions = {
  keywords: JAVA_KEYWORDS,
  builtins: JAVA_BUILTINS,
  lineComment: '//',
  blockComment: BLOCK_COMMENT,
  annotation: true,
  numberSuffix: true,
}

const C_KEYWORDS = wordSet(`auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while bool true false NULL`)
const CPP_EXTRA_KEYWORDS = wordSet(`alignas alignof catch class constexpr decltype delete dynamic_cast explicit export final friend mutable namespace new noexcept nullptr operator override private protected public static_assert static_cast template this thread_local throw try typeid typename using virtual wchar_t reinterpret_cast const_cast`)
const C_BUILTINS = wordSet(`size_t ssize_t ptrdiff_t uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t uintptr_t intptr_t std string vector map set pair array list queue stack cout cin cerr endl printf scanf puts getchar malloc calloc realloc free memcpy memmove memset strcpy strlen strcmp fopen fclose FILE assert EXIT_SUCCESS EXIT_FAILURE NULL`)

export const C_OPTIONS: CLikeOptions = {
  keywords: C_KEYWORDS,
  builtins: C_BUILTINS,
  lineComment: '//',
  blockComment: BLOCK_COMMENT,
  preprocessor: true,
  numberSuffix: true,
}

export const CPP_OPTIONS: CLikeOptions = {
  ...C_OPTIONS,
  keywords: new Set([...C_KEYWORDS, ...CPP_EXTRA_KEYWORDS]),
}

const GO_KEYWORDS = wordSet(`break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false iota`)
const GO_BUILTINS = wordSet(`append bool byte cap close complex64 complex128 copy delete error float32 float64 imag int int8 int16 int32 int64 len make new panic print println real recover rune string uint uint8 uint16 uint32 uint64 uintptr any comparable min max clear`)

export const GO_OPTIONS: CLikeOptions = {
  keywords: GO_KEYWORDS,
  builtins: GO_BUILTINS,
  lineComment: '//',
  blockComment: BLOCK_COMMENT,
  rawString: true,
}

const RUST_KEYWORDS = wordSet(`as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while`)
const RUST_BUILTINS = wordSet(`bool char str String Vec Option Result Some None Ok Err Box Rc Arc Cell RefCell Mutex RwLock HashMap HashSet BTreeMap BTreeSet Cow i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 usize isize f16 f32 f64 println print eprintln eprint format vec write writeln assert assert_eq panic`)

export const RUST_OPTIONS: CLikeOptions = {
  keywords: RUST_KEYWORDS,
  builtins: RUST_BUILTINS,
  lineComment: '//',
  blockComment: BLOCK_COMMENT,
  lifetime: true,
  numberSuffix: true,
}

const PROTOBUF_KEYWORDS = wordSet(`enum extend extensions false group import map max message oneof option optional package public repeated required reserved returns rpc service stream syntax to true weak`)
const PROTOBUF_BUILTINS = wordSet(`bool bytes double fixed32 fixed64 float int32 int64 sfixed32 sfixed64 sint32 sint64 string uint32 uint64`)

export const PROTOBUF_OPTIONS: CLikeOptions = {
  keywords: PROTOBUF_KEYWORDS,
  builtins: PROTOBUF_BUILTINS,
  lineComment: '//',
  blockComment: BLOCK_COMMENT,
}
