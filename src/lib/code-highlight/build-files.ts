import {
  PLAIN_NUMBER_PATTERN,
  SHELL_VAR_PATTERN,
  createSink,
  isSpace,
  matchAt,
  scanQuoted,
  wordSet,
  type CodeHighlightSegment,
} from './shared'

const DOCKERFILE_INSTRUCTIONS = wordSet(`add arg as cmd copy entrypoint env expose from healthcheck label maintainer onbuild run shell stopsignal user volume workdir`)
const DOCKERFILE_WORD_PATTERN = /[A-Za-z_][A-Za-z0-9_.-]*/y
const DOCKERFILE_FLAG_PATTERN = /--?[A-Za-z0-9][A-Za-z0-9-]*/y
const DOCKERFILE_PUNCT_PATTERN = /[=[\]{},:;()]+/y

export function tokenizeDockerfile(code: string): CodeHighlightSegment[] {
  const sink = createSink()
  let i = 0
  let atLineStart = true
  let instruction = ''
  while (i < code.length) {
    const ch = code[i]
    if (ch === '\n') {
      sink.push('\n', 'plain')
      atLineStart = true
      instruction = ''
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
    if (atLineStart && ch === '#') {
      let end = code.indexOf('\n', i)
      if (end === -1) end = code.length
      sink.push(code.slice(i, end), 'comment')
      i = end
      continue
    }
    if (ch === '"' || ch === "'") {
      const end = scanQuoted(code, i, ch, true, false)
      sink.push(code.slice(i, end), 'string')
      atLineStart = false
      i = end
      continue
    }
    if (ch === '$') {
      const variable = matchAt(SHELL_VAR_PATTERN, code, i)
      if (variable) {
        sink.push(variable, 'builtin')
        atLineStart = false
        i += variable.length
        continue
      }
    }
    if (ch === '-' && (i === 0 || isSpace(code[i - 1]))) {
      const flag = matchAt(DOCKERFILE_FLAG_PATTERN, code, i)
      if (flag) {
        sink.push(flag, 'attr')
        i += flag.length
        continue
      }
    }
    if (ch >= '0' && ch <= '9') {
      const number = matchAt(PLAIN_NUMBER_PATTERN, code, i)
      if (number) {
        sink.push(number, 'number')
        atLineStart = false
        i += number.length
        continue
      }
    }
    const word = matchAt(DOCKERFILE_WORD_PATTERN, code, i)
    if (word) {
      const lower = word.toLowerCase()
      if (atLineStart && DOCKERFILE_INSTRUCTIONS.has(lower)) {
        sink.push(word, 'keyword')
        instruction = lower
      } else if (instruction === 'from' && lower === 'as') {
        sink.push(word, 'keyword')
      } else {
        sink.push(word, 'plain')
      }
      atLineStart = false
      i += word.length
      continue
    }
    const run = matchAt(DOCKERFILE_PUNCT_PATTERN, code, i)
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

const MAKEFILE_DIRECTIVES = wordSet(`define else enddef endif endef export ifdef ifeq ifndef ifneq include override private sinclude unexport vpath`)
const MAKEFILE_WORD_PATTERN = /[A-Za-z_][A-Za-z0-9_.-]*/y
const MAKEFILE_TARGET_PATTERN = /[A-Za-z_.%/][A-Za-z0-9_.%/-]*/y
const MAKEFILE_ASSIGN_PATTERN = /[:?+!]?=/y
const MAKEFILE_VARIABLE_PATTERN = /\$(?:\([^)\n]*\)|\{[^}\n]*\}|[A-Za-z_@<^?*$])/y
const MAKEFILE_FLAG_PATTERN = /--?[A-Za-z0-9][A-Za-z0-9-]*/y
const MAKEFILE_SEPARATOR_PATTERN = /[;|&]+/y

export function tokenizeMakefile(code: string): CodeHighlightSegment[] {
  const sink = createSink()
  let i = 0
  let atLineStart = true
  let recipe = false
  let commandStart = false
  while (i < code.length) {
    const ch = code[i]
    if (ch === '\n') {
      sink.push('\n', 'plain')
      atLineStart = true
      recipe = false
      commandStart = false
      i++
      continue
    }
    if (ch === '\t' && atLineStart && !recipe) {
      sink.push('\t', 'plain')
      recipe = true
      commandStart = true
      atLineStart = false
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
    if (ch === '#') {
      let end = code.indexOf('\n', i)
      if (end === -1) end = code.length
      sink.push(code.slice(i, end), 'comment')
      i = end
      continue
    }
    if (ch === '"' || ch === "'") {
      const end = scanQuoted(code, i, ch, true, false)
      sink.push(code.slice(i, end), 'string')
      commandStart = false
      i = end
      continue
    }
    if (ch === '$') {
      const variable = matchAt(MAKEFILE_VARIABLE_PATTERN, code, i)
      if (variable) {
        sink.push(variable, 'builtin')
        commandStart = false
        atLineStart = false
        i += variable.length
        continue
      }
    }
    if (recipe && ch === '-' && (i === 0 || isSpace(code[i - 1]))) {
      const flag = matchAt(MAKEFILE_FLAG_PATTERN, code, i)
      if (flag) {
        sink.push(flag, 'attr')
        commandStart = false
        i += flag.length
        continue
      }
    }
    if (!recipe && atLineStart) {
      const target = matchAt(MAKEFILE_TARGET_PATTERN, code, i)
      if (target) {
        if (code[i + target.length] === ':' && code[i + target.length + 1] !== '=') {
          sink.push(target, 'function')
          atLineStart = false
          i += target.length
          continue
        }
        let k = i + target.length
        while (k < code.length && (code[k] === ' ' || code[k] === '\t')) k++
        if (matchAt(MAKEFILE_ASSIGN_PATTERN, code, k)) {
          sink.push(target, 'property')
          atLineStart = false
          i += target.length
          continue
        }
      }
      const directive = matchAt(MAKEFILE_WORD_PATTERN, code, i)
      if (directive && MAKEFILE_DIRECTIVES.has(directive)) {
        sink.push(directive, 'keyword')
        atLineStart = false
        i += directive.length
        continue
      }
    }
    const word = matchAt(MAKEFILE_WORD_PATTERN, code, i)
    if (word) {
      sink.push(word, recipe && commandStart ? 'function' : 'plain')
      commandStart = false
      atLineStart = false
      i += word.length
      continue
    }
    if (ch >= '0' && ch <= '9') {
      const number = matchAt(PLAIN_NUMBER_PATTERN, code, i)
      if (number) {
        sink.push(number, 'number')
        commandStart = false
        atLineStart = false
        i += number.length
        continue
      }
    }
    const assignment = matchAt(MAKEFILE_ASSIGN_PATTERN, code, i)
    if (assignment) {
      sink.push(assignment, 'punct')
      commandStart = false
      atLineStart = false
      i += assignment.length
      continue
    }
    if (ch === ':') {
      sink.push(':', 'punct')
      atLineStart = false
      i++
      continue
    }
    const separator = matchAt(MAKEFILE_SEPARATOR_PATTERN, code, i)
    if (separator) {
      sink.push(separator, 'punct')
      commandStart = recipe
      i += separator.length
      continue
    }
    sink.push(ch, 'plain')
    commandStart = false
    atLineStart = false
    i++
  }
  return sink.segments
}
