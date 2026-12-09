#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'

const REPO = path.resolve(import.meta.dirname, '..')
const WIKI = path.join(REPO, 'docs', 'wiki')
const verbose = process.argv.includes('--verbose')
const strict = process.argv.includes('--strict')
const EXT = '(?:tsx|mjs|cjs|css|ts)'
const PAREN = new RegExp('([A-Za-z0-9._/-]+?\\.' + EXT + ')[^()\\n]{0,60}?[（(]\\s*(\\d{1,5})\\s*行', 'g')
const CELL = new RegExp('^\\|\\s*\\[([A-Za-z0-9._/-]+?\\.' + EXT + ')\\]\\([^)]*\\)\\s*\\|[^|]*\\|\\s*(\\d{1,5})\\s*\\|', 'g')
const BACKTICK = new RegExp('^\\|\\s*`([A-Za-z0-9._/-]+?\\.' + EXT + ')`\\s*\\|\\s*(\\d{1,5})\\s*\\|', 'g')
const LINKTABLE = new RegExp('^\\|\\s*\\[([A-Za-z0-9._/-]+?\\.' + EXT + ')\\]\\([^)]*\\)\\s*\\|\\s*(\\d{1,5})\\s*\\|', 'g')
const PAIRHEAD = new RegExp('([A-Za-z0-9._/-]+?\\.' + EXT + ')\\s*/\\s*([A-Za-z0-9._/-]+?\\.' + EXT + ')\\s*[（(]\\s*(\\d{1,5})\\s*/\\s*(\\d{1,5})\\s*行', 'g')
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.git'])
const NON_REPO_FILES = new Set(['xterm.js', 'highlight.js', 'jszip.min.js', 'index.html'])
const MIN_MATCHED = 100

function wc(file) {
  const text = fs.readFileSync(file, 'utf8')
  let count = 0
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) count++
  return count
}

function listWikiReadmes(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) listWikiReadmes(full, acc)
    else if (entry.name === 'README.md') acc.push(full)
  }
  return acc
}

// 递归索引目录：basename -> 全部命中路径，以及相对 root 的斜杠路径（供后缀匹配）。
function indexDirectory(root) {
  const byBasename = new Map()
  const relativePaths = []
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        continue
      }
      if (!byBasename.has(entry.name)) byBasename.set(entry.name, [])
      byBasename.get(entry.name).push(full)
      relativePaths.push(path.relative(root, full).split(path.sep).join('/'))
    }
  }
  walk(root)
  return { byBasename, relativePaths }
}

if (!fs.existsSync(WIKI)) {
  console.error('wiki directory not found: ' + WIKI)
  process.exit(1)
}

let matched = 0
let resolved = 0
let historical = 0
let unresolved = 0
let nonRepo = 0
let bad = 0
const driftDetails = []
const unresolvedDetails = []
const nonRepoDetails = []

for (const file of listWikiReadmes(WIKI)) {
  const rel = path.relative(WIKI, file).replace(/\\/g, '/')
  const rootRel = path.dirname(rel)
  const root = rootRel === '.' ? REPO : path.join(REPO, rootRel)
  if (!fs.existsSync(root)) continue
  const index = indexDirectory(root)
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  const seen = new Set()

  lines.forEach((line, lineIndex) => {
    const verify = (name, docStr) => {
      const key = lineIndex + '|' + name + '@' + docStr
      if (seen.has(key)) return
      seen.add(key)
      matched += 1

      const explicit = Array.from(new Set([path.join(root, name), path.join(REPO, name)]))
        .filter((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile())
      let candidates = explicit
      if (!candidates.length) {
        const suffixMatches = index.relativePaths.filter((entry) => entry === name || entry.endsWith('/' + name))
        if (suffixMatches.length === 1) candidates = [path.join(root, suffixMatches[0])]
        else if (suffixMatches.length === 0) candidates = index.byBasename.get(path.basename(name)) ?? []
      }
      if (candidates.length !== 1) {
        const base = path.basename(name)
        if (NON_REPO_FILES.has(base)) {
          nonRepo += 1
          nonRepoDetails.push(rel + ':' + (lineIndex + 1) + '  ' + name)
          return
        }
        unresolved += 1
        unresolvedDetails.push(
          rel + ':' + (lineIndex + 1) + '  ' + name + '  (' +
            (candidates.length === 0 ? 'not-found' : 'ambiguous: ' + candidates.length + ' candidates') + ')'
        )
        return
      }

      const actual = wc(candidates[0])
      const at = line.indexOf(docStr + ' 行')
      const before = at > 3 ? line.slice(at - 3, at) : ''
      const isHistorical = line.includes('→') || /原\s*$/.test(before)
      if (verbose) console.log('check ' + rel + ':' + (lineIndex + 1) + '  ' + name + '  doc=' + docStr + ' actual=' + actual)
      if (actual === Number(docStr)) {
        resolved += 1
        return
      }
      if (isHistorical) {
        historical += 1
        return
      }
      bad += 1
      driftDetails.push(rel + ':' + (lineIndex + 1) + '  ' + name + '  doc=' + docStr + ' actual=' + actual)
    }
    for (const match of line.matchAll(PAREN)) verify(match[1], match[2])
    for (const match of line.matchAll(CELL)) verify(match[1], match[2])
    for (const match of line.matchAll(BACKTICK)) verify(match[1], match[2])
    for (const match of line.matchAll(LINKTABLE)) verify(match[1], match[2])
    for (const match of line.matchAll(PAIRHEAD)) {
      verify(match[1], match[3])
      verify(match[2], match[4])
    }
  })
}

console.log(
  'wiki line claims: matched=' + matched + ' resolved=' + resolved + ' historical=' + historical +
  ' unresolved=' + unresolved + ' nonRepo=' + nonRepo + ' bad=' + bad
)
for (const detail of driftDetails) console.log('  DRIFT ' + detail)
for (const detail of unresolvedDetails) console.log('  SKIP  ' + detail)
if (verbose) for (const detail of nonRepoDetails) console.log('  LIB   ' + detail)

const bucketed = resolved + historical + unresolved + nonRepo + bad
if (bucketed !== matched) {
  console.error('  COUNT MISMATCH: matched=' + matched + ' but resolved+historical+unresolved+nonRepo=' + bucketed)
  process.exit(3)
}
if (matched < MIN_MATCHED) {
  console.error('  TOO FEW CLAIMS PARSED: ' + matched + ' < ' + MIN_MATCHED + '，疑似正则失配（文档换了写法？）')
  process.exit(3)
}

if (bad > 0) process.exit(1)
if (unresolved > 0) {
  console.log('  (' + unresolved + ' 处声明解析不到；给 --strict 会让这种情况失败)')
  if (strict) process.exit(2)
}
