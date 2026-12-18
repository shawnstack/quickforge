import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(import.meta.dirname, '..', '..')
const CI_PATH = path.join(REPO, '.github', 'workflows', 'ci.yml')
const PACKAGE_PATH = path.join(REPO, 'package.json')

const GATE_SCRIPTS = ['check:wiki:strict', 'check:release']

function readCi() {
  return fs.readFileSync(CI_PATH, 'utf8')
}

/** 取出某个 job 的 YAML 片段（按缩进切分，不依赖外部 YAML 解析器）。 */
function jobBlock(text, jobId) {
  const lines = text.split('\n')
  const start = lines.findIndex((line) => line.trimEnd() === `  ${jobId}:`)
  if (start === -1) return ''
  const collected = [lines[start]]
  for (const line of lines.slice(start + 1)) {
    if (line.trim() !== '' && !line.startsWith('   ') && /^ {0,2}[A-Za-z_-][A-Za-z0-9_-]*:/.test(line)) break
    collected.push(line)
  }
  return collected.join('\n')
}

describe('CI 工作流守门配置', () => {
  it('ci.yml 存在 gates job，并且真的执行两个只读守门脚本', () => {
    const gates = jobBlock(readCi(), 'gates')
    expect(gates).not.toBe('')
    for (const script of GATE_SCRIPTS) {
      expect(gates).toContain(`npm run ${script}`)
    }
  })

  it('两个守门脚本在 package.json 里都有定义，且指向的脚本文件真实存在', () => {
    const pkg = JSON.parse(fs.readFileSync(PACKAGE_PATH, 'utf8'))
    for (const script of GATE_SCRIPTS) {
      const command = pkg.scripts?.[script]
      expect(command, `package.json 缺少 ${script}`).toBeTruthy()
      const target = command.split(/\s+/).find((token) => /\.(mjs|cjs|js)$/.test(token))
      expect(target, `${script} 没有指向脚本文件`).toBeTruthy()
      expect(fs.existsSync(path.join(REPO, target)), `${script} 指向的 ${target} 不存在`).toBe(true)
    }
  })

  it('ci.yml 只申请读权限，不写仓库', () => {
    const ci = readCi()
    expect(ci).toMatch(/^permissions:\s*$/m)
    expect(ci).toMatch(/^\s+contents: read\s*$/m)
    expect(ci).not.toMatch(/contents:\s*write/)
  })

  it('ci.yml 有 concurrency 且同分支新 run 取消旧 run', () => {
    const ci = readCi()
    expect(ci).toMatch(/^concurrency:\s*$/m)
    expect(ci).toMatch(/^\s+group:\s*ci-/m)
    expect(ci).toMatch(/^\s+cancel-in-progress:\s*true\s*$/m)
  })

  it('build job 仍跑完整的 lint / test / build 三步', () => {
    const build = jobBlock(readCi(), 'build')
    expect(build).toContain('npm ci')
    expect(build).toContain('npm run lint')
    expect(build).toContain('npm run test')
    expect(build).toContain('npm run build')
  })

  it('gates 与 build 互不阻塞（没有 needs 或 if 把 gates 挡在后面）', () => {
    const gates = jobBlock(readCi(), 'gates')
    expect(gates).not.toMatch(/^\s+needs:/m)
    expect(gates).not.toMatch(/^\s+if:/m)
    const build = jobBlock(readCi(), 'build')
    expect(build).not.toBe('')
    expect(build).not.toMatch(/^\s+needs:/m)
  })
})
