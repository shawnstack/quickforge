import { describe, expect, it } from 'vitest'

import {
  HIGHLIGHT_TOKEN_CLASSES,
  MAX_HIGHLIGHT_LENGTH,
  highlightCode,
} from '../../src/lib/code-highlight'
import { colored, expectRoundTrip, expectSegment } from './helpers/code-highlight-test-helpers'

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
    expect(HIGHLIGHT_TOKEN_CLASSES.heading).toBe('qf-hl-heading')
    expect(HIGHLIGHT_TOKEN_CLASSES.list).toBe('qf-hl-list')
    expect(HIGHLIGHT_TOKEN_CLASSES.code).toBe('qf-hl-code')
    expect(HIGHLIGHT_TOKEN_CLASSES.quote).toBe('qf-hl-quote')
    expect(HIGHLIGHT_TOKEN_CLASSES.link).toBe('qf-hl-link')
    expect(HIGHLIGHT_TOKEN_CLASSES.strong).toBe('qf-hl-strong')
    expect(HIGHLIGHT_TOKEN_CLASSES.emphasis).toBe('qf-hl-emphasis')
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
