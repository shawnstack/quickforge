import {
  NUMBER_PATTERN,
  SHELL_VAR_PATTERN,
  createSink,
  findMatching,
  isIdentStart,
  isSpace,
  matchAt,
  scanQuoted,
  wordSet,
  type CodeHighlightSegment,
} from './shared'

const BASH_KEYWORDS = wordSet(`if then else elif fi for while until do done case esac function select time coproc in return break continue local declare typeset export readonly unset`)
const BASH_COMMAND_KEYWORDS = wordSet(`then else do done esac fi in elif`)
const BASH_BUILTINS = wordSet(`echo printf cd pwd exit eval exec shift source alias unalias set unset trap true false test read wait jobs disown hash type command let getopts pushd popd builtin caller`)
const SHELL_WORD_PATTERN = /[A-Za-z_][A-Za-z0-9_.-]*/y
const SHELL_FLAG_PATTERN = /--?[A-Za-z0-9][A-Za-z0-9-]*/y
const SHELL_PUNCT_PATTERN = /[;|&()<>=/]+/y

export function tokenizeBash(code: string): CodeHighlightSegment[] {
  const sink = createSink()
  let i = 0
  let commandStart = true
  let assignmentValue = false
  while (i < code.length) {
    const ch = code[i]
    if (isSpace(ch)) {
      let j = i + 1
      while (j < code.length && isSpace(code[j])) j++
      if (code.slice(i, j).includes('\n')) {
        commandStart = true
        assignmentValue = false
      }
      sink.push(code.slice(i, j), 'plain')
      i = j
      continue
    }
    if (ch === '#' && (commandStart || code[i - 1] === ' ' || code[i - 1] === '\t')) {
      let end = code.indexOf('\n', i)
      if (end === -1) end = code.length
      sink.push(code.slice(i, end), 'comment')
      commandStart = false
      i = end
      continue
    }
    if (ch === "'" || ch === '"') {
      const end = ch === "'" ? scanQuoted(code, i, "'", false, false) : scanQuoted(code, i, '"', true, false)
      sink.push(code.slice(i, end), 'string')
      commandStart = false
      i = end
      continue
    }
    if (ch === '`') {
      const end = scanQuoted(code, i, '`', false, true)
      sink.push(code.slice(i, end), 'builtin')
      commandStart = false
      i = end
      continue
    }
    if (ch === '$') {
      if (code[i + 1] === '(') {
        const close = findMatching(code, i + 1, '(', ')')
        const end = close === -1 ? code.length : close + 1
        sink.push(code.slice(i, end), 'builtin')
        i = end
        commandStart = false
        continue
      }
      const variable = matchAt(SHELL_VAR_PATTERN, code, i)
      if (variable) {
        sink.push(variable, 'builtin')
        i += variable.length
        commandStart = false
        continue
      }
    }
    if (!commandStart && ch === '-') {
      const flag = matchAt(SHELL_FLAG_PATTERN, code, i)
      if (flag) {
        sink.push(flag, 'attr')
        i += flag.length
        commandStart = false
        continue
      }
    }
    if (isIdentStart(ch)) {
      const word = matchAt(SHELL_WORD_PATTERN, code, i)
      if (commandStart && /^[A-Za-z_][A-Za-z0-9_]*$/.test(word) && code[i + word.length] === '=') {
        sink.push(word, 'property')
        assignmentValue = true
        commandStart = false
      } else if (BASH_KEYWORDS.has(word)) {
        sink.push(word, 'keyword')
        commandStart = BASH_COMMAND_KEYWORDS.has(word)
        assignmentValue = false
      } else if (BASH_BUILTINS.has(word)) {
        sink.push(word, 'builtin')
        commandStart = false
        assignmentValue = false
      } else if (commandStart) {
        sink.push(word, 'function')
        commandStart = false
        assignmentValue = false
      } else {
        sink.push(word, 'plain')
        if (assignmentValue) {
          commandStart = true
          assignmentValue = false
        }
      }
      i += word.length
      continue
    }
    if (ch >= '0' && ch <= '9') {
      const num = matchAt(NUMBER_PATTERN, code, i) || ch
      sink.push(num, 'number')
      commandStart = false
      i += num.length
      continue
    }
    const run = matchAt(SHELL_PUNCT_PATTERN, code, i)
    if (run) {
      sink.push(run, 'punct')
      const control = run.includes(';') || run.includes('|') || run.includes('&') || run.includes('(')
      commandStart = control
      if (control) assignmentValue = false
      i += run.length
      continue
    }
    sink.push(ch, 'plain')
    commandStart = false
    i++
  }
  return sink.segments
}

const POWERSHELL_KEYWORDS = wordSet(`begin break catch class continue data default do dynamicparam else elseif end enum exit filter finally for foreach function hidden if in namespace param process return sequence static switch throw trap try until using var while workflow`)
const POWERSHELL_OPERATORS = wordSet(`and as band bnot bor bxor contains eq ge gt in is isnot le like lt match ne not notcontains notin notlike notmatch or replace shl shr split join`)
const POWERSHELL_VARIABLE_PATTERN = /\$(?:[A-Za-z_][A-Za-z0-9_:]*|\{[^}\n]*\}|[?!$^_]|\d+)/y
const POWERSHELL_WORD_PATTERN = /[A-Za-z_][A-Za-z0-9_]*/y
const POWERSHELL_COMMAND_PATTERN = /[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z][A-Za-z0-9]*)+/y
const POWERSHELL_PARAMETER_PATTERN = /-[A-Za-z][A-Za-z0-9-]*/y
const POWERSHELL_NUMBER_PATTERN = /(?:0[xX][0-9a-fA-F]+|\d[\d_]*(?:\.[\d_]+)?(?:[kKmMgGtTpP][bB]?)?)/y
const POWERSHELL_PUNCT_PATTERN = /[{}()[\],;.=<>!+*/%&|^~?:]+/y

export function tokenizePowershell(code: string): CodeHighlightSegment[] {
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
    if (code.startsWith('<#', i)) {
      let end = code.indexOf('#>', i + 2)
      end = end === -1 ? code.length : end + 2
      sink.push(code.slice(i, end), 'comment')
      i = end
      continue
    }
    if (ch === '@' && (code[i + 1] === '"' || code[i + 1] === "'")) {
      const quote = code[i + 1]
      const terminator = `\n${quote}@`
      const close = code.indexOf(terminator, i + 2)
      const end = close === -1 ? code.length : close + terminator.length
      sink.push(code.slice(i, end), 'string')
      i = end
      continue
    }
    if (ch === '"' || ch === "'") {
      const end = ch === '"'
        ? scanQuoted(code, i, '"', true, false, '`')
        : scanQuoted(code, i, "'", false, false)
      sink.push(code.slice(i, end), 'string')
      i = end
      continue
    }
    if (ch === '$') {
      const variable = matchAt(POWERSHELL_VARIABLE_PATTERN, code, i)
      if (variable) {
        sink.push(variable, 'builtin')
        i += variable.length
        continue
      }
    }
    if (ch === '-') {
      const parameter = matchAt(POWERSHELL_PARAMETER_PATTERN, code, i)
      if (parameter) {
        sink.push(parameter, POWERSHELL_OPERATORS.has(parameter.slice(1).toLowerCase()) ? 'keyword' : 'attr')
        i += parameter.length
        continue
      }
    }
    if (ch >= '0' && ch <= '9') {
      const number = matchAt(POWERSHELL_NUMBER_PATTERN, code, i)
      if (number) {
        sink.push(number, 'number')
        i += number.length
        continue
      }
    }
    const command = matchAt(POWERSHELL_COMMAND_PATTERN, code, i)
    if (command) {
      sink.push(command, 'function')
      i += command.length
      continue
    }
    const word = matchAt(POWERSHELL_WORD_PATTERN, code, i)
    if (word) {
      sink.push(word, POWERSHELL_KEYWORDS.has(word.toLowerCase()) ? 'keyword' : 'plain')
      i += word.length
      continue
    }
    const run = matchAt(POWERSHELL_PUNCT_PATTERN, code, i)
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
