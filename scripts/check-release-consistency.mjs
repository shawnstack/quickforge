#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const REPO = path.resolve(import.meta.dirname, '..')
const gitCmd = process.platform === 'win32' ? 'git.exe' : 'git'

function readText(relativePath) {
  return fs.readFileSync(path.join(REPO, relativePath), 'utf8')
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const packageVersion = JSON.parse(readText('package.json')).version
const changelogText = readText('CHANGELOG.md')
const readmeText = readText('README.md')

const changelogVersion = (/^## \[(\d+\.\d+\.\d+)\]/m.exec(changelogText) || [])[1] || ''
const readmeVersion = (/当前版本[ \t]*\*\*(\d+\.\d+\.\d+)\*\*/.exec(readmeText) || [])[1] || ''

const problems = []

if (changelogVersion !== packageVersion) {
  problems.push(`CHANGELOG.md 最新版本 [${changelogVersion || '(未找到)'}] 与 package.json ${packageVersion} 不一致`)
}
if (readmeVersion !== packageVersion) {
  problems.push(`README.md 当前版本 ${readmeVersion || '(未找到)'} 与 package.json ${packageVersion} 不一致`)
}
if (!new RegExp(`^## \\[${escapeRegExp(packageVersion)}\\]`, 'm').test(changelogText)) {
  problems.push(`CHANGELOG.md 缺少 [${packageVersion}] 小节标题`)
}

const gitStatus = spawnSync(gitCmd, ['status', '--porcelain'], { cwd: REPO, encoding: 'utf8' })
const dirtyLines = (gitStatus.status === 0 ? gitStatus.stdout : '')
  .split(/\r?\n/)
  .map((line) => line.trimEnd())
  .filter(Boolean)

console.log(
  `release consistency: package=${packageVersion} changelog=${changelogVersion || '(none)'} ` +
  `readme=${readmeVersion || '(none)'} dirty=${dirtyLines.length}`
)
for (const problem of problems) console.log(`  MISMATCH ${problem}`)
for (const line of dirtyLines) console.log(`  DIRTY    ${line}`)
if (dirtyLines.length > 0) console.log('  (dirty 不算错；发版前确认每一项是谁的)')
console.log(`bad=${problems.length}`)

if (problems.length > 0) process.exit(1)
