import { describe, expect, it } from 'vitest'

import { highlightCode } from '../../src/lib/code-highlight'
import { colored, expectRoundTrip, expectSegment } from './helpers/code-highlight-test-helpers'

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
