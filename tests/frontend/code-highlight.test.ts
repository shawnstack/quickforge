import { describe, expect, it } from 'vitest'

import {
  HIGHLIGHT_TOKEN_CLASSES,
  MAX_HIGHLIGHT_LENGTH,
  highlightCode,
  type CodeHighlightSegment,
} from '../../src/lib/code-highlight'

/** Non-plain segments of a highlighted block. */
function colored(code: string, language: string): CodeHighlightSegment[] {
  return highlightCode(code, language).filter((segment) => segment.token !== 'plain')
}

/** Asserts the token stream reassembles into the exact source text. */
function expectRoundTrip(code: string, language: string) {
  const joined = highlightCode(code, language).map((segment) => segment.text).join('')
  expect(joined).toBe(code)
}

/** Asserts a specific segment exists verbatim. */
function expectSegment(code: string, language: string, text: string, token: string) {
  const segments = highlightCode(code, language)
  expect(segments).toContainEqual({ text, token })
}

const LANGUAGE_SAMPLES: ReadonlyArray<readonly [string, string]> = [
  ['js', 'const a = 1\n'],
  ['jsx', 'const a = <div/>\n'],
  ['javascript', 'const a = 1\n'],
  ['ts', 'const a: number = 1\n'],
  ['tsx', 'const a: number = 1\n'],
  ['typescript', 'const a: number = 1\n'],
  ['json', '{"a": 1}\n'],
  ['bash', 'echo hi\n'],
  ['sh', 'echo hi\n'],
  ['shell', 'echo hi\n'],
  ['python', 'def f():\n  pass\n'],
  ['css', 'a { color: red }\n'],
  ['scss', '$a: 1;\n'],
  ['html', '<div>x</div>\n'],
  ['xml', '<a>x</a>\n'],
  ['svg', '<svg></svg>\n'],
  ['sql', 'SELECT * FROM t;\n'],
  ['java', 'class A {}\n'],
  ['c', 'int main() {}\n'],
  ['cpp', 'int main() {}\n'],
  ['go', 'func main() {}\n'],
  ['rust', 'fn main() {}\n'],
  ['yaml', 'key: value\n'],
  ['yml', 'key: value\n'],
  ['markdown', '# Title\n'],
  ['md', '# Title\n'],
  ['diff', '-old\n+new\n'],
  ['toml', 'key = "value"\n'],
  ['ini', '[section]\nkey = 1\n'],
  ['dockerfile', 'FROM node:20\n'],
  ['makefile', 'all:\n\techo hi\n'],
  ['powershell', '$a = 1\n'],
  ['ps1', '$a = 1\n'],
  ['gql', 'type Query { a: String }\n'],
  ['protobuf', 'message A { string b = 1; }\n'],
  ['proto', 'message A { string b = 1; }\n'],
  ['nginx', 'server { listen 80; }\n'],
  ['apache', 'ServerName x\n'],
  ['httpd', 'ServerName x\n'],
]

describe('code-highlight language coverage', () => {
  it('covers the common fenced languages used by the project and agent output', () => {
    for (const [language, sample] of LANGUAGE_SAMPLES) {
      expect(colored(sample, language).length, `${language} must produce colored tokens`).toBeGreaterThan(0)
    }
  })

  it('maps every token to a qf-hl-* CSS class', () => {
    expect(Object.keys(HIGHLIGHT_TOKEN_CLASSES).sort()).toEqual([
      'addition', 'attr', 'builtin', 'code', 'comment', 'deletion', 'emphasis', 'function', 'heading', 'keyword',
      'link', 'list', 'number', 'plain', 'property', 'punct', 'quote', 'string', 'strong', 'tag',
    ])
    for (const [token, className] of Object.entries(HIGHLIGHT_TOKEN_CLASSES)) {
      expect(className).toBe(`qf-hl-${token}`)
    }
  })

  it('keeps the legacy highlight.js class names for the re-added semantics', () => {
    expect(HIGHLIGHT_TOKEN_CLASSES.heading).toBe('qf-hl-heading')   // ← .hljs-section
    expect(HIGHLIGHT_TOKEN_CLASSES.list).toBe('qf-hl-list')         // ← .hljs-bullet
    expect(HIGHLIGHT_TOKEN_CLASSES.code).toBe('qf-hl-code')         // ← .hljs-code
    expect(HIGHLIGHT_TOKEN_CLASSES.quote).toBe('qf-hl-quote')       // ← .hljs-quote
    expect(HIGHLIGHT_TOKEN_CLASSES.link).toBe('qf-hl-link')         // ← .hljs-link（旧无规则）
    expect(HIGHLIGHT_TOKEN_CLASSES.strong).toBe('qf-hl-strong')     // ← .hljs-strong
    expect(HIGHLIGHT_TOKEN_CLASSES.emphasis).toBe('qf-hl-emphasis') // ← .hljs-emphasis
  })
})

describe('code-highlight javascript/typescript', () => {
  const tsSource = [
    '// note',
    'const total: number = compute(42, "x");',
    'const tpl = `multi',
    'line`;',
    '/* block */ let re = /a+b/g;',
  ].join('\n')

  it('tokenizes comments, keywords, numbers, functions and strings', () => {
    expectSegment(tsSource, 'ts', '// note', 'comment')
    expectSegment(tsSource, 'ts', '/* block */', 'comment')
    expectSegment(tsSource, 'ts', 'const', 'keyword')
    expectSegment(tsSource, 'ts', 'number', 'keyword')
    expectSegment(tsSource, 'ts', 'compute', 'function')
    expectSegment(tsSource, 'ts', '42', 'number')
    expectSegment(tsSource, 'ts', '"x"', 'string')
    expectSegment(tsSource, 'ts', '/a+b/g', 'string')
  })

  it('keeps multi-line template literals as one string segment', () => {
    expectSegment(tsSource, 'ts', '`multi\nline`', 'string')
  })

  it('round-trips the exact source text', () => {
    expectRoundTrip(tsSource, 'ts')
    expectRoundTrip(tsSource, 'typescript')
  })

  it('treats division as punctuation when an identifier precedes the slash', () => {
    const segments = colored('const half = width / 2', 'javascript')
    expect(segments).toContainEqual({ text: '/', token: 'punct' })
    expect(segments).not.toContainEqual({ text: '/ 2', token: 'string' })
  })

  it('highlights JSX tags, attributes and interpolations', () => {
    const jsx = [
      'export function App() {',
      '  return (',
      '    <div className="box" onClick={handle}>',
      '      {items.map((x) => <li key={x}>{x}</li>)}',
      '    </div>',
      '  )',
      '}',
    ].join('\n')
    expectSegment(jsx, 'tsx', 'export', 'keyword')
    expectSegment(jsx, 'tsx', 'App', 'function')
    expectSegment(jsx, 'tsx', 'div', 'tag')
    expectSegment(jsx, 'tsx', 'li', 'tag')
    expectSegment(jsx, 'tsx', '</', 'punct')
    expectSegment(jsx, 'tsx', 'className', 'attr')
    expectSegment(jsx, 'tsx', 'onClick', 'attr')
    expectSegment(jsx, 'tsx', '"box"', 'string')
    expectSegment(jsx, 'tsx', 'handle', 'plain')
    expectRoundTrip(jsx, 'tsx')
  })

  it('does not treat spaced comparisons as JSX tags', () => {
    const segments = colored('for (let i = 0; i < n; i++) step()', 'ts')
    expect(segments).toContainEqual({ text: '<', token: 'punct' })
    expect(segments).not.toContainEqual({ text: 'n', token: 'tag' })
  })
})

describe('code-highlight json', () => {
  const source = [
    '{',
    '  "name": "quickforge",',
    '  "count": 3,',
    '  "active": true,',
    '  "missing": null',
    '}',
  ].join('\n')

  it('colors keys as properties and values by type', () => {
    expectSegment(source, 'json', '"name"', 'property')
    expectSegment(source, 'json', '"quickforge"', 'string')
    expectSegment(source, 'json', '3', 'number')
    expectSegment(source, 'json', 'true', 'number')
    expectSegment(source, 'json', 'null', 'number')
    expectSegment(source, 'json', '{', 'punct')
    expectRoundTrip(source, 'json')
  })

  it('keeps escaped quotes inside strings', () => {
    expectSegment('{"msg": "say \\"hi\\""}', 'json', '"say \\"hi\\""', 'string')
  })
})

describe('code-highlight bash', () => {
  const source = [
    '#!/usr/bin/env bash',
    '# install deps',
    'set -e',
    'NODE_ENV=production npm install --no-audit',
    'echo "done: $USER"',
    'if [ -f lock ]; then',
    '  rm -rf node_modules | grep -v pnpm || true',
    'fi',
  ].join('\n')

  it('tokenizes shebang, comments, keywords, assignments and flags', () => {
    expectSegment(source, 'bash', '#!/usr/bin/env bash', 'comment')
    expectSegment(source, 'bash', '# install deps', 'comment')
    expectSegment(source, 'sh', 'set', 'builtin')
    expectSegment(source, 'sh', '-e', 'attr')
    expectSegment(source, 'shell', 'NODE_ENV', 'property')
    expectSegment(source, 'shell', 'npm', 'function')
    expectSegment(source, 'shell', '--no-audit', 'attr')
    expectSegment(source, 'bash', '"done: $USER"', 'string')
    expectSegment(source, 'bash', 'if', 'keyword')
    expectSegment(source, 'bash', 'then', 'keyword')
    expectSegment(source, 'bash', 'fi', 'keyword')
    expectRoundTrip(source, 'bash')
  })

  it('highlights variables and command substitutions as builtins', () => {
    expectSegment('echo ${HOME}/x $USER', 'bash', '${HOME}', 'builtin')
    expectSegment('echo $USER', 'bash', '$USER', 'builtin')
    expectSegment('out=$(date)', 'bash', '$(date)', 'builtin')
    expectSegment('echo `date`', 'bash', '`date`', 'builtin')
  })
})

describe('code-highlight python', () => {
  const source = [
    '# comment',
    'import os',
    '',
    '@dataclass',
    'class Point:',
    '    """Doc',
    '    string"""',
    '    x: int = 0',
    '',
    '    def move(self, dx: float) -> str:',
    '        return f"moved {dx}"',
  ].join('\n')

  it('tokenizes comments, decorators, triple strings and f-strings', () => {
    expectSegment(source, 'python', '# comment', 'comment')
    expectSegment(source, 'python', 'import', 'keyword')
    expectSegment(source, 'python', 'class', 'keyword')
    expectSegment(source, 'python', 'def', 'keyword')
    expectSegment(source, 'python', 'return', 'keyword')
    expectSegment(source, 'python', '@dataclass', 'builtin')
    expectSegment(source, 'python', '"""Doc\n    string"""', 'string')
    expectSegment(source, 'python', 'f"moved {dx}"', 'string')
    expectSegment(source, 'python', 'int', 'builtin')
    expectSegment(source, 'python', 'self', 'builtin')
    expectSegment(source, 'python', 'move', 'function')
    expectSegment(source, 'python', '0', 'number')
    expectRoundTrip(source, 'python')
  })
})

describe('code-highlight css', () => {
  const source = [
    '/* theme */',
    '.card {',
    '  color: var(--foreground);',
    '  border-radius: 8px;',
    '}',
    '@media (min-width: 600px) { .card { padding: 1rem } }',
  ].join('\n')

  it('tokenizes comments, selectors, properties and values', () => {
    expectSegment(source, 'css', '/* theme */', 'comment')
    expectSegment(source, 'css', '.card', 'attr')
    expectSegment(source, 'css', 'color', 'property')
    expectSegment(source, 'css', 'border-radius', 'property')
    expectSegment(source, 'css', 'var', 'builtin')
    expectSegment(source, 'css', '8px', 'number')
    expectSegment(source, 'css', '@media', 'keyword')
    expectSegment(source, 'css', 'min-width', 'property')
    expectSegment(source, 'css', '600px', 'number')
    expectSegment(source, 'css', '1rem', 'number')
    expectRoundTrip(source, 'css')
  })

  it('keeps selector-class / selector-id and custom properties in the legacy constant bucket', () => {
    expectSegment('.card { color: red }', 'css', '.card', 'attr')
    expectSegment('#app { color: red }', 'css', '#app', 'attr')
    expect(colored('.card { color: red }', 'css')).not.toContainEqual({ text: '.card', token: 'function' })
    expect(colored('#app { color: red }', 'css')).not.toContainEqual({ text: '#app', token: 'builtin' })
    expectSegment('.parent { .child { color: red } }', 'css', '.child', 'attr')
    expectSegment('#app { --brand: red }', 'css', '--brand', 'property')
    expectSegment('a { color: var(--foreground) }', 'css', '--foreground', 'plain')
  })

  it('colors CSS function dispatch as built_in, not function', () => {
    expectSegment('a { color: var(--foreground) }', 'css', 'var', 'builtin')
    expectSegment('a { color: rgb(0 0 0) }', 'css', 'rgb', 'builtin')
    expect(colored('a { color: var(--foreground) }', 'css')).not.toContainEqual({ text: 'var', token: 'function' })
  })

  it('colors hex colors and pseudo selectors', () => {
    expectSegment('.x:hover { color: #ff8800 }', 'css', ':hover', 'tag')
    expectSegment('.x:hover { color: #ff8800 }', 'css', '.x', 'attr')
    expectSegment('a { color: #ff8800 }', 'css', 'a', 'tag')
    expectSegment('a:hover { color: #ff8800 }', 'css', '#ff8800', 'number')
  })
})

describe('code-highlight html/xml/svg', () => {
  const source = [
    '<!doctype html>',
    '<!-- hero -->',
    '<div class="hero" data-id=3>',
    '  <br/>',
    '  text &amp; more',
    '</div>',
  ].join('\n')

  it('tokenizes doctype, comments, tags, attributes and values', () => {
    expectSegment(source, 'html', '<!doctype html>', 'keyword')
    expectSegment(source, 'html', '<!-- hero -->', 'comment')
    expectSegment(source, 'html', 'div', 'tag')
    expectSegment(source, 'html', 'br', 'tag')
    expectSegment(source, 'html', '</', 'punct')
    expectSegment(source, 'html', 'class', 'attr')
    expectSegment(source, 'html', 'data-id', 'attr')
    expectSegment(source, 'html', '"hero"', 'string')
    expectSegment(source, 'html', '3', 'string')
    expectRoundTrip(source, 'html')
    expectRoundTrip(source, 'svg')
  })

  it('highlights svg sources like markup', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="4"/></svg>'
    expectSegment(svg, 'svg', 'svg', 'tag')
    expectSegment(svg, 'svg', 'rect', 'tag')
    expectSegment(svg, 'svg', 'width', 'attr')
    expectRoundTrip(svg, 'svg')
  })
})

describe('code-highlight sql', () => {
  const source = [
    '-- top rows',
    'SELECT u.name, COUNT(*) AS total',
    'FROM users u',
    "WHERE u.age >= 21 AND u.name LIKE 'O''Brien';",
  ].join('\n')

  it('tokenizes keywords case-insensitively, strings with escaped quotes', () => {
    expectSegment(source, 'sql', '-- top rows', 'comment')
    expectSegment(source, 'sql', 'SELECT', 'keyword')
    expectSegment(source, 'sql', 'FROM', 'keyword')
    expectSegment(source, 'sql', 'WHERE', 'keyword')
    expectSegment(source, 'sql', 'AND', 'keyword')
    expectSegment(source, 'sql', 'COUNT', 'function')
    expectSegment(source, 'sql', "'O''Brien'", 'string')
    expectSegment(source, 'sql', '21', 'number')
    expectRoundTrip(source, 'sql')
  })
})

describe('code-highlight yaml', () => {
  const source = [
    '# config',
    'name: quickforge',
    'count: 3',
    'nested:',
    '  - key: value',
    'enabled: true',
  ].join('\n')

  it('tokenizes comments, keys, scalars and list markers', () => {
    expectSegment(source, 'yaml', '# config', 'comment')
    expectSegment(source, 'yaml', 'name', 'property')
    expectSegment(source, 'yaml', 'count', 'property')
    expectSegment(source, 'yaml', 'nested', 'property')
    expectSegment(source, 'yaml', 'key', 'property')
    expectSegment(source, 'yaml', '3', 'number')
    expectSegment(source, 'yaml', 'true', 'number')
    expectSegment(source, 'yaml', '-', 'list')
    expectRoundTrip(source, 'yaml')
    expectRoundTrip(source, 'yml')
  })

  it('colors the legacy YAML literal words in the constant bucket', () => {
    for (const word of ['true', 'false', 'yes', 'no', 'null']) {
      expectSegment(`enabled: ${word}`, 'yaml', word, 'number')
    }
    for (const word of ['on', 'off', '~']) {
      expectSegment(`enabled: ${word}`, 'yaml', word, 'keyword')
    }
    expect(colored('enabled: true', 'yaml')).not.toContainEqual({ text: 'true', token: 'keyword' })
  })
})

describe('code-highlight go / rust / java / c / cpp', () => {
  it('go: comments, keywords, builtins, raw strings', () => {
    const source = [
      '// greet',
      'package main',
      'import "fmt"',
      'func greet(name string) string {',
      '\treturn fmt.Sprintf("hi %s", name)',
      '}',
    ].join('\n')
    expectSegment(source, 'go', '// greet', 'comment')
    expectSegment(source, 'go', 'package', 'keyword')
    expectSegment(source, 'go', 'greet', 'function')
    expectSegment(source, 'go', 'string', 'builtin')
    expectSegment(source, 'go', 'Sprintf', 'function')
    expectSegment(source, 'go', '"hi %s"', 'string')
    expectRoundTrip(source, 'go')
  })

  it('rust: lifetimes, char literals, numeric suffixes', () => {
    const source = [
      'fn main() {',
      '    let n: u32 = 42;',
      '    let s = String::from("it\'s");',
      '    let ch = \'x\';',
      '    println!("{n}");',
      '}',
      'fn size<\'a>(x: &\'a str) -> usize { 0 }',
    ].join('\n')
    expectSegment(source, 'rust', 'fn', 'keyword')
    expectSegment(source, 'rust', 'let', 'keyword')
    expectSegment(source, 'rust', 'u32', 'builtin')
    expectSegment(source, 'rust', '42', 'number')
    expectSegment(source, 'rust', '"it\'s"', 'string')
    expectSegment(source, 'rust', "'x'", 'string')
    expectSegment(source, 'rust', "'a", 'builtin')
    expectRoundTrip(source, 'rust')
  })

  it('java: annotations, keywords, builtins', () => {
    const source = [
      '// entry',
      'public class Main {',
      '    @Override',
      '    public String toString() {',
      '        return "Main";',
      '    }',
      '}',
    ].join('\n')
    expectSegment(source, 'java', '// entry', 'comment')
    expectSegment(source, 'java', 'public', 'keyword')
    expectSegment(source, 'java', '@Override', 'builtin')
    expectSegment(source, 'java', 'String', 'builtin')
    expectSegment(source, 'java', 'toString', 'function')
    expectRoundTrip(source, 'java')
  })

  it('c: preprocessor directives and calls', () => {
    const source = [
      '#include <stdio.h>',
      '/* main */',
      'int main(void) {',
      '    printf("hi\\n");',
      '    return 0;',
      '}',
    ].join('\n')
    expectSegment(source, 'c', '#include', 'keyword')
    expectSegment(source, 'c', '/* main */', 'comment')
    expectSegment(source, 'c', 'int', 'keyword')
    expectSegment(source, 'c', 'main', 'function')
    expectSegment(source, 'c', 'printf', 'builtin')
    expectSegment(source, 'c', '"hi\\n"', 'string')
    expectRoundTrip(source, 'c')
    expectRoundTrip(source, 'cpp')
  })
})

describe('code-highlight markdown / diff', () => {
  it('markdown: headings, inline code, links, list markers', () => {
    const source = [
      '# Title',
      '',
      'Some `code` and [link](https://x.dev).',
      '',
      '- item',
      '> quote',
    ].join('\n')
    expectSegment(source, 'markdown', '# Title', 'heading')
    expectSegment(source, 'markdown', '`code`', 'code')
    expectSegment(source, 'markdown', 'link', 'string')
    expectSegment(source, 'markdown', 'https://x.dev', 'link')
    expectSegment(source, 'markdown', '-', 'list')
    expectSegment(source, 'markdown', '>', 'quote')
    expectRoundTrip(source, 'md')
  })

  it('markdown: emphasis / strong keep the legacy glyph-only effects', () => {
    const source = 'plain **bold** and *italic* with _under_ and __double__ ends'

    expectSegment(source, 'markdown', '**bold**', 'strong')
    expectSegment(source, 'markdown', '*italic*', 'emphasis')
    expectSegment(source, 'markdown', '_under_', 'emphasis')
    expectSegment(source, 'markdown', '__double__', 'strong')
    expectRoundTrip(source, 'markdown')
  })

  it('markdown: four-space indented lines are the legacy code block variant', () => {
    const source = ['    const x = 1', '    # not a heading', '  # also not', '> quoted'].join('\n')

    expect(highlightCode(source, 'markdown').filter((segment) => segment.token !== 'plain')).toEqual([
      { text: 'const x = 1', token: 'code' },
      { text: '# not a heading', token: 'code' },
      { text: '>', token: 'quote' },
    ])
    expectRoundTrip(source, 'markdown')
  })

  it('markdown: the block rules still win over the indented-code variant', () => {
    const source = ['    - item', '  - indented item'].join('\n')

    expect(highlightCode(source, 'markdown').filter((segment) => segment.token === 'list').length).toBe(2)
    expectRoundTrip(source, 'markdown')
  })

  it('markdown: Setext headings (title + underline) open the legacy section span', () => {
    const source = ['Title', '=====', 'body', 'Sub', '---', 'tail'].join('\n')
    expect(colored(source, 'markdown')).toEqual([
      { text: 'Title', token: 'heading' },
      { text: '=====', token: 'heading' },
      { text: 'Sub', token: 'heading' },
      { text: '---', token: 'heading' },
    ])
    expectRoundTrip(source, 'md')
    expect(colored('    code\n===\nx', 'markdown')).toEqual([
      { text: 'code', token: 'heading' },
      { text: '===', token: 'heading' },
    ])
    expect(highlightCode('Title\n-', 'markdown')).not.toContainEqual({ text: 'Title', token: 'heading' })
    expect(highlightCode('Title\n=== ', 'markdown')).not.toContainEqual({ text: 'Title', token: 'heading' })
    expect(highlightCode('\n===\nx', 'markdown')).not.toContainEqual({ text: '===', token: 'heading' })
    expectRoundTrip('Title\n-', 'markdown')
    expectRoundTrip('Title\n=== ', 'markdown')
  })

  it('diff: added/removed/hunk lines', () => {
    const source = ['@@ -1,2 +1,3 @@', ' context', '-removed', '+added'].join('\n')
    expectSegment(source, 'diff', '@@ -1,2 +1,3 @@', 'number')
    expectSegment(source, 'diff', '-removed', 'deletion')
    expectSegment(source, 'diff', '+added', 'addition')
    expectRoundTrip(source, 'patch')
  })

  it('diff: legacy meta → comment → addition → deletion rule order', () => {
    const source = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 3e10f58..b1c2d3e 100644',
      'Index: src/legacy.ts',
      '=== modified file',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '--- 1,2 ----',
      '*** 1,2 ****',
      '***************',
      '@@ -1,2 +1,3 @@',
      ' context',
      '-removed',
      '+added',
      '!replacement',
      'not a marker',
    ].join('\n')
    expectSegment(source, 'diff', 'diff --git a/src/a.ts b/src/a.ts', 'comment')
    expectSegment(source, 'diff', 'index 3e10f58..b1c2d3e 100644', 'comment')
    expectSegment(source, 'diff', 'Index: src/legacy.ts', 'comment')
    expectSegment(source, 'diff', '=== modified file', 'comment')
    expectSegment(source, 'diff', '--- a/src/a.ts', 'comment')
    expectSegment(source, 'diff', '+++ b/src/a.ts', 'comment')
    expectSegment(source, 'diff', '--- 1,2 ----', 'number')
    expectSegment(source, 'diff', '*** 1,2 ****', 'number')
    expectSegment(source, 'diff', '***************', 'comment')
    expectSegment(source, 'diff', '-removed', 'deletion')
    expectSegment(source, 'diff', '+added', 'addition')
    expectSegment(source, 'diff', '!replacement', 'addition')
    expect(colored(source, 'diff').map((segment) => `${segment.token}:${segment.text}`)).toEqual([
      'comment:diff --git a/src/a.ts b/src/a.ts',
      'comment:index 3e10f58..b1c2d3e 100644',
      'comment:Index: src/legacy.ts',
      'comment:=== modified file',
      'comment:--- a/src/a.ts',
      'comment:+++ b/src/a.ts',
      'number:--- 1,2 ----',
      'number:*** 1,2 ****',
      'comment:***************',
      'number:@@ -1,2 +1,3 @@',
      'deletion:-removed',
      'addition:+added',
      'addition:!replacement',
    ])
    expectRoundTrip(source, 'patch')
  })

  it('diff: keeps the legacy comment-from-match-point behaviour', () => {
    expectSegment('head ==== tail', 'diff', '==== tail', 'comment')
    expectSegment('head ==== tail', 'diff', 'head ', 'plain')
    expectSegment('see Index: src/a.ts', 'diff', 'Index: src/a.ts', 'comment')
    expectSegment('-', 'diff', '-', 'deletion')
    expectSegment('--', 'diff', '--', 'deletion')
    expectSegment('****', 'diff', '****', 'plain')
  })
})

describe('code-highlight toml / ini', () => {
  const toml = [
    '# server config',
    '[server]',
    'host = "0.0.0.0"',
    'port = 8080',
    'enabled = true',
    'tags = ["a", "b"]',
    'created = 1979-05-27T07:32:00Z',
  ].join('\n')

  it('toml: comments, tables, keys, values and datetimes', () => {
    expectSegment(toml, 'toml', '# server config', 'comment')
    expectSegment(toml, 'toml', 'server', 'builtin')
    expectSegment(toml, 'toml', 'host', 'property')
    expectSegment(toml, 'toml', '"0.0.0.0"', 'string')
    expectSegment(toml, 'toml', 'port', 'property')
    expectSegment(toml, 'toml', '8080', 'number')
    expectSegment(toml, 'toml', 'enabled', 'property')
    expectSegment(toml, 'toml', 'true', 'number')
    expectSegment(toml, 'toml', 'tags', 'property')
    expectSegment(toml, 'toml', '"a"', 'string')
    expectSegment(toml, 'toml', '1979-05-27T07:32:00Z', 'number')
    expectRoundTrip(toml, 'toml')
  })

  it('toml: multiline strings and array-of-tables headers', () => {
    const source = ['[[steps]]', 'name = "build"', 'run = """', 'npm ci', 'npm run build"""'].join('\n')
    expectSegment(source, 'toml', 'steps', 'builtin')
    expectSegment(source, 'toml', 'name', 'property')
    expectSegment(source, 'toml', 'run', 'property')
    expectSegment(source, 'toml', '"""\nnpm ci\nnpm run build"""', 'string')
    expectRoundTrip(source, 'toml')
  })

  it('ini: semicolon comments, sections, `=`/`:` separators', () => {
    const ini = [
      '; legacy config',
      '[paths]',
      'root=/srv/app',
      'name = "demo"',
      'enabled: true',
      'retries : 3',
    ].join('\n')
    expectSegment(ini, 'ini', '; legacy config', 'comment')
    expectSegment(ini, 'ini', 'paths', 'builtin')
    expectSegment(ini, 'ini', 'root', 'property')
    expectSegment(ini, 'ini', 'name', 'property')
    expectSegment(ini, 'ini', '"demo"', 'string')
    expectSegment(ini, 'ini', 'enabled', 'property')
    expectSegment(ini, 'ini', 'true', 'number')
    expectSegment(ini, 'ini', 'retries', 'property')
    expectSegment(ini, 'ini', '3', 'number')
    expectRoundTrip(ini, 'ini')
  })

  it('toml/ini: literal words use the legacy constant bucket', () => {
    expectSegment('enabled = true', 'toml', 'true', 'number')
    expectSegment('enabled = true', 'ini', 'true', 'number')
    for (const word of ['yes', 'no', 'on', 'off']) {
      expectSegment(`flag = ${word}`, 'ini', word, 'number')
    }
    expect(colored('enabled = true', 'ini')).not.toContainEqual({ text: 'true', token: 'keyword' })
  })
})

describe('code-highlight dockerfile', () => {
  const source = [
    '# build stage',
    'FROM node:20-alpine AS build',
    'WORKDIR /app',
    'COPY package.json ./',
    'RUN npm ci --no-audit',
    'ENV NODE_ENV=production',
    'CMD ["node", "server.js"]',
  ].join('\n')

  it('tokenizes comments, instructions, flags and JSON-ish arguments', () => {
    expectSegment(source, 'dockerfile', '# build stage', 'comment')
    expectSegment(source, 'dockerfile', 'FROM', 'keyword')
    expectSegment(source, 'dockerfile', 'AS', 'keyword')
    expectSegment(source, 'dockerfile', 'WORKDIR', 'keyword')
    expectSegment(source, 'dockerfile', 'RUN', 'keyword')
    expectSegment(source, 'dockerfile', '--no-audit', 'attr')
    expectSegment(source, 'dockerfile', '20', 'number')
    expectSegment(source, 'dockerfile', '"server.js"', 'string')
    expectRoundTrip(source, 'dockerfile')
    expectRoundTrip(source, 'docker')
  })

  it('keeps `#` inside an argument out of the comment rule', () => {
    const buildArgs = 'RUN npm ci --tag="#not-a-comment"'
    expectSegment(buildArgs, 'dockerfile', '"#not-a-comment"', 'string')
    expect(colored(buildArgs, 'dockerfile').every((segment) => segment.token !== 'comment')).toBe(true)
    expectRoundTrip(buildArgs, 'dockerfile')
  })
})

describe('code-highlight makefile', () => {
  const source = [
    '# build targets',
    'BIN := app',
    '.PHONY: all clean',
    'all: main.o',
    '\tnpm run build',
    'clean:',
    '\trm -f $(BIN)',
    'ifeq ($(CI),true)',
    'endif',
  ].join('\n')

  it('tokenizes comments, variables, assignments, targets and recipe commands', () => {
    expectSegment(source, 'makefile', '# build targets', 'comment')
    expectSegment(source, 'makefile', 'BIN', 'property')
    expectSegment(source, 'makefile', '.PHONY', 'function')
    expectSegment(source, 'makefile', 'all', 'function')
    expectSegment(source, 'makefile', 'clean', 'function')
    expectSegment(source, 'makefile', 'npm', 'function')
    expectSegment(source, 'makefile', '-f', 'attr')
    expectSegment(source, 'makefile', '$(BIN)', 'builtin')
    expectSegment(source, 'makefile', 'ifeq', 'keyword')
    expectSegment(source, 'makefile', 'endif', 'keyword')
    expectRoundTrip(source, 'makefile')
  })
})

describe('code-highlight powershell', () => {
  const source = [
    '# cleanup temp files',
    "$ErrorActionPreference = 'Stop'",
    'Get-ChildItem -Path C:\\Temp -Recurse | Where-Object { $_.Length -gt 1024 }',
    "if ($env:CI -eq 'true') { Write-Host \"done\" }",
  ].join('\n')

  it('tokenizes comments, variables, cmdlets, parameters and operators', () => {
    expectSegment(source, 'powershell', '# cleanup temp files', 'comment')
    expectSegment(source, 'powershell', '$ErrorActionPreference', 'builtin')
    expectSegment(source, 'powershell', "'Stop'", 'string')
    expectSegment(source, 'powershell', 'Get-ChildItem', 'function')
    expectSegment(source, 'powershell', '-Path', 'attr')
    expectSegment(source, 'powershell', '$env:CI', 'builtin')
    expectSegment(source, 'powershell', '-eq', 'keyword')
    expectSegment(source, 'powershell', '-gt', 'keyword')
    expectSegment(source, 'powershell', '1024', 'number')
    expectSegment(source, 'powershell', 'Write-Host', 'function')
    expectSegment(source, 'powershell', '"done"', 'string')
    expectRoundTrip(source, 'powershell')
    expectRoundTrip(source, 'ps1')
  })
})

describe('code-highlight graphql', () => {
  const source = [
    '# fetch one user',
    'query User($id: ID!) {',
    '  user(id: $id) {',
    '    name',
    '    posts(first: 3) { title }',
    '  }',
    '}',
  ].join('\n')

  it('tokenizes comments, keywords, variables, fields and types', () => {
    expectSegment(source, 'graphql', '# fetch one user', 'comment')
    expectSegment(source, 'graphql', 'query', 'keyword')
    expectSegment(source, 'graphql', 'User', 'function')
    expectSegment(source, 'graphql', '$id', 'builtin')
    expectSegment(source, 'graphql', 'ID', 'builtin')
    expectSegment(source, 'graphql', 'id', 'property')
    expectSegment(source, 'graphql', 'first', 'property')
    expectSegment(source, 'graphql', '3', 'number')
    expectRoundTrip(source, 'graphql')
    expectRoundTrip(source, 'gql')
  })
})

describe('code-highlight protobuf', () => {
  const source = [
    '// user message',
    'syntax = "proto3";',
    'package demo;',
    'message User {',
    '  int64 id = 1;',
    '  repeated string tags = 3;',
    '}',
  ].join('\n')

  it('tokenizes comments, keywords, scalar types and numbers', () => {
    expectSegment(source, 'protobuf', '// user message', 'comment')
    expectSegment(source, 'protobuf', 'syntax', 'keyword')
    expectSegment(source, 'protobuf', '"proto3"', 'string')
    expectSegment(source, 'protobuf', 'message', 'keyword')
    expectSegment(source, 'protobuf', 'int64', 'builtin')
    expectSegment(source, 'protobuf', 'repeated', 'keyword')
    expectSegment(source, 'protobuf', '1', 'number')
    expectRoundTrip(source, 'protobuf')
    expectRoundTrip(source, 'proto')
  })
})

describe('code-highlight nginx / apache configs', () => {
  it('nginx: contexts, directives, numbers, strings and variables', () => {
    const source = [
      '# reverse proxy',
      'server {',
      '  listen 8080;',
      '  server_name example.com;',
      '  location /api/ {',
      '    proxy_set_header Host $host;',
      '  }',
      '}',
    ].join('\n')
    expectSegment(source, 'nginx', '# reverse proxy', 'comment')
    expectSegment(source, 'nginx', 'server', 'keyword')
    expectSegment(source, 'nginx', 'listen', 'keyword')
    expectSegment(source, 'nginx', '8080', 'number')
    expectSegment(source, 'nginx', 'server_name', 'keyword')
    expectSegment(source, 'nginx', 'location', 'keyword')
    expectSegment(source, 'nginx', 'proxy_set_header', 'keyword')
    expectSegment(source, 'nginx', '$host', 'builtin')
    expectRoundTrip(source, 'nginx')
  })

  it('apache: directives, `<Section>` tags, arguments and numbers', () => {
    const source = [
      '# site config',
      'Listen 8080',
      '<Directory /var/www>',
      '  Require all granted',
      '  Header set X-Frame-Options DENY',
      '</Directory>',
    ].join('\n')
    expectSegment(source, 'apache', '# site config', 'comment')
    expectSegment(source, 'apache', 'Listen', 'keyword')
    expectSegment(source, 'apache', '8080', 'number')
    expectSegment(source, 'apache', 'Directory', 'tag')
    expectSegment(source, 'apache', '/var/www', 'attr')
    expectSegment(source, 'apache', 'Require', 'keyword')
    expectSegment(source, 'apache', 'Header', 'keyword')
    expectRoundTrip(source, 'apache')
    expectRoundTrip(source, 'apacheconf')
    expectRoundTrip(source, 'httpd')
  })
})

describe('code-highlight unknown-language fallback', () => {

  it('colors comments, strings, numbers and common keywords for unknown names', () => {
    const source = [
      '// deploy profile',
      'name = "demo"',
      'retries = 3',
      'if enabled then start()',
    ].join('\n')

    expectSegment(source, 'unknown-dsl', '// deploy profile', 'comment')
    expectSegment(source, 'unknown-dsl', '"demo"', 'string')
    expectSegment(source, 'unknown-dsl', '3', 'number')
    expectSegment(source, 'unknown-dsl', 'if', 'keyword')
    expectRoundTrip(source, 'unknown-dsl')
    expect(colored(source, 'unknown-dsl').length).toBeGreaterThan(2)
  })

  it('keeps `#` comments and escapes the source text verbatim', () => {
    const source = '<a href="x&y">\'q\'</a> { 42 } # tail'
    expect(colored(source, 'some-unknown-language').length).toBeGreaterThan(0)
    expectRoundTrip(source, 'some-unknown-language')
    expect(highlightCode(source, 'some-unknown-language').map((segment) => segment.text).join('')).toBe(source)
  })

  it('keeps plaintext spellings and missing language names uncolored', () => {
    const source = 'if x = 1 // not a comment for plaintext'
    for (const language of ['text', 'plaintext', 'txt']) {
      expect(highlightCode(source, language)).toEqual([{ text: source, token: 'plain' }])
    }
    expect(highlightCode(source, undefined)).toEqual([{ text: source, token: 'plain' }])
    expect(highlightCode(source, '   ')).toEqual([{ text: source, token: 'plain' }])
  })

  it('stays plain when the generic rules only see bare numbers (conservative threshold)', () => {
    expect(highlightCode('val x = 1', 'kotlin')).toEqual([{ text: 'val x = 1', token: 'plain' }])
    expect(highlightCode('graph TD; A-->B;', 'mermaid')).toEqual([{ text: 'graph TD; A-->B;', token: 'plain' }])
  })
})

describe('code-highlight fallbacks and guards', () => {
  it('returns a single plain segment for plaintext spellings, missing names and all-plain scans', () => {
    expect(highlightCode('val x = 1', 'kotlin')).toEqual([{ text: 'val x = 1', token: 'plain' }])
    expect(highlightCode('foo(bar)', undefined)).toEqual([{ text: 'foo(bar)', token: 'plain' }])
    expect(highlightCode('plain text', 'plaintext')).toEqual([{ text: 'plain text', token: 'plain' }])
    expect(highlightCode('graph TD; A-->B;', 'mermaid')).toEqual([{ text: 'graph TD; A-->B;', token: 'plain' }])
  })

  it('returns no segments for empty input', () => {
    expect(highlightCode('', 'typescript')).toEqual([])
  })

  it('returns a single plain segment above the size guard', () => {
    const oversized = 'const x = 1\n'.repeat(20_000)
    expect(oversized.length).toBeGreaterThan(MAX_HIGHLIGHT_LENGTH)
    expect(highlightCode(oversized, 'ts')).toEqual([{ text: oversized, token: 'plain' }])
  })

  it('still highlights at exactly the size guard boundary', () => {
    const atLimit = '// c\n'.repeat(MAX_HIGHLIGHT_LENGTH / 5)
    expect(atLimit.length).toBe(MAX_HIGHLIGHT_LENGTH)
    const segments = highlightCode(atLimit, 'ts')
    expect(segments.length).toBeGreaterThan(1)
    expect(segments[0]).toEqual({ text: '// c', token: 'comment' })
  })

  it('keeps unterminated strings bounded to the line', () => {
    const streaming = 'const s = "open\nconst next = 1'
    const segments = highlightCode(streaming, 'js')
    expect(segments).toContainEqual({ text: '"open', token: 'string' })
    expect(segments).toContainEqual({ text: 'const', token: 'keyword' })
    expectRoundTrip(streaming, 'js')
  })

  it('caps JSX interpolation recursion on adversarial deep nesting', () => {
    const deep = '<a {<a {<a '.repeat(2_000)
    const started = performance.now()
    const segments = highlightCode(deep, 'jsx')
    const elapsed = performance.now() - started
    expect(elapsed).toBeLessThan(500)
    expect(segments.length).toBeGreaterThan(0)
    expect(segments.some((segment) => segment.token === 'plain')).toBe(true)
    expectRoundTrip(deep, 'jsx')
  })

  it('degrades over-cap balanced JSX nesting to plain while shallow tags still highlight', () => {
    const overCap = `${'<a {'.repeat(40)}const hidden = 1${'}'.repeat(40)}`
    const segments = highlightCode(overCap, 'jsx')
    expect(segments).toContainEqual({ text: 'a', token: 'tag' })
    expect(segments).not.toContainEqual({ text: 'const', token: 'keyword' })
    expect(segments.some((segment) => segment.token === 'plain')).toBe(true)
    expectRoundTrip(overCap, 'jsx')
  })

  it('preserves every character of an unterminated deep interpolation', () => {
    const unterminated = '<a {<a {'.repeat(100)
    const segments = highlightCode(unterminated, 'jsx')
    expect(segments.some((segment) => segment.token === 'plain')).toBe(true)
    expectRoundTrip(unterminated, 'jsx')
  })
})

describe('code-highlight performance smoke', () => {
  it('tokenizes ~100KB of TypeScript well within the linear-scan budget', () => {
    const unit = [
      'export function handler(req: Request): Response {',
      '  const id = req.headers.get("x-id") ?? 42;',
      '  // process the request',
      '  const tpl = `ok ${id}`;',
      '  return Response.json({ ok: true, id, tpl });',
      '}',
      '',
    ].join('\n')
    const source = unit.repeat(Math.ceil(100_000 / unit.length))
    expect(source.length).toBeGreaterThanOrEqual(100_000)
    const started = performance.now()
    const segments = highlightCode(source, 'ts')
    const elapsed = performance.now() - started
    expect(elapsed).toBeLessThan(500)
    expect(segments.map((segment) => segment.text).join('')).toBe(source)
  })
})
