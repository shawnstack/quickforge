import { describe, expect, it } from 'vitest'

import { colored, expectRoundTrip, expectSegment } from './helpers/code-highlight-test-helpers'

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
