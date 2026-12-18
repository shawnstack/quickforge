// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { GitWorktreeMergeDialog } from '@/components/git/GitWorktreeDialog'
import { applyAppLanguageFromSnapshot } from '@/lib/i18n'

const jsonResp = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })

const DIALOG_PROPS = {
  open: true,
  projectId: 'p1',
  worktreePath: '/wt/qf-wt-1',
  worktreeBranch: 'qf/wt-1',
  onClose: () => {},
  onMerged: () => {},
}

describe('GitWorktreeMergeDialog 合流报错文案', () => {
  const originalFetch = globalThis.fetch
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    applyAppLanguageFromSnapshot('zh')
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    globalThis.fetch = originalFetch
    applyAppLanguageFromSnapshot('en')
  })

  function renderDialog() {
    act(() => {
      root.render(createElement(GitWorktreeMergeDialog, DIALOG_PROPS))
    })
  }

  function dialogText() {
    const node = document.querySelector('[role="dialog"]')
    expect(node).not.toBeNull()
    return node!.textContent ?? ''
  }

  async function submitMerge(payload: Record<string, unknown>, status = 409) {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/git/branches')) {
        return jsonResp({ branches: [{ name: 'main', current: true, remote: false }], current: 'main' })
      }
      if (url === '/api/git/worktrees/merge') return jsonResp(payload, status)
      return jsonResp({})
    }) as typeof fetch
    renderDialog()
    await act(async () => { await Promise.resolve() })
    const form = document.querySelector('[role="dialog"] form')
    expect(form).not.toBeNull()
    await act(async () => {
      form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
  }

  it('Worktree 有未提交改动时给出中文提示和改动数量，不再漏出英文报错', async () => {
    await submitMerge({
      error: 'Worktree has uncommitted changes. Commit or discard them before merging.',
      code: 'WORKTREE_HAS_UNCOMMITTED_CHANGES',
      dirtyCount: 3,
    })
    expect(dialogText()).toContain('这个 Worktree 里还有 3 处未提交的改动，请先提交或丢弃后再合流。')
    expect(dialogText()).not.toContain('Worktree has uncommitted changes')
  })

  it('主工作区有未提交改动时给出中文提示和改动数量', async () => {
    await submitMerge({
      error: 'Main workspace has uncommitted changes. Commit or stash them before merging.',
      code: 'MAIN_WORKSPACE_DIRTY',
      dirtyCount: 2,
    })
    expect(dialogText()).toContain('主工作区里还有 2 处未提交的改动，请先提交或用 git stash 暂存后再合流。')
    expect(dialogText()).not.toContain('Main workspace has uncommitted changes')
  })

  it('远程 Worktree 有未提交改动时走同一套本地化提示', async () => {
    await submitMerge({
      error: 'Commit or discard changes in the remote worktree before merging',
      code: 'WORKTREE_DIRTY',
      dirtyCount: 4,
    })
    expect(dialogText()).toContain('远程 Worktree 里还有 4 处未提交的改动，请先提交或丢弃后再合流。')
    expect(dialogText()).not.toContain('Commit or discard changes in the remote worktree')
  })

  it('弹窗开着时切换语言，报错文案跟着换成新语言', async () => {
    await submitMerge({
      error: 'Main workspace has uncommitted changes. Commit or stash them before merging.',
      code: 'MAIN_WORKSPACE_DIRTY',
      dirtyCount: 2,
    })
    expect(dialogText()).toContain('主工作区里还有 2 处未提交的改动')

    applyAppLanguageFromSnapshot('en')
    renderDialog()
    expect(dialogText()).toContain('The main workspace has 2 uncommitted change(s). Commit or stash them before merging.')
    expect(dialogText()).not.toContain('主工作区里还有')
  })

  it('冲突文件仍是逐条列出的本地化提示', async () => {
    await submitMerge({
      error: 'Merge conflicts in 2 file(s); merge was aborted to keep main workspace clean.',
      code: 'MERGE_CONFLICT',
      conflicts: ['src/a.ts', 'src/b.ts'],
    })
    expect(dialogText()).toContain('以下文件存在冲突：src/a.ts, src/b.ts')
    expect(dialogText()).not.toContain('Merge conflicts in 2 file(s)')
  })

  it.each([
    ['WORKTREE_DETACHED_HEAD', 'Worktree is in detached HEAD state and has no branch to merge', '这个 Worktree 处于游离 HEAD 状态，没有可以合流的分支。'],
    ['DETACHED_WORKTREE', 'Cannot merge a detached remote worktree', '远程 Worktree 处于游离 HEAD 状态，没有可以合流的分支。'],
    ['MAIN_DETACHED_HEAD', 'Main workspace is in detached HEAD state; specify a target branch.', '主工作区处于游离 HEAD 状态，无法确定要合流到哪个分支。'],
    ['CANNOT_MERGE_MAIN_WORKTREE', 'Cannot merge the main workspace into itself', '不能把主工作区合流到它自己。请选择要合流的 Worktree。'],
    ['NOT_A_GIT_REPOSITORY', 'This project is not a Git repository', '当前项目还不是 Git 仓库。请先在项目目录执行 git init'],
    ['INVALID_WORKTREE_PATH', 'Worktree does not belong to this project', '这个 Worktree 不属于当前项目，可能已经被移除。'],
  ])('错误码 %s 给出可操作的中文提示，不再漏出英文原文', async (code, rawError, expected) => {
    await submitMerge({ error: rawError, code })
    expect(dialogText()).toContain(expected)
    expect(dialogText()).not.toContain(rawError)
  })

  it('目标分支与 Worktree 分支相同时点明分支名并提示换目标分支', async () => {
    await submitMerge({
      error: 'Target branch cannot be the same as the worktree branch',
      code: 'SAME_BRANCH_MERGE',
    })
    expect(dialogText()).toContain('目标分支和 Worktree 分支都是「qf/wt-1」，不能把分支合流给自己。')
    expect(dialogText()).not.toContain('Target branch cannot be the same as the worktree branch')
  })

  it('服务端回传 branch 时优先用服务端分支名', async () => {
    await submitMerge({
      error: 'Target branch cannot be the same as the worktree branch',
      code: 'SAME_BRANCH_MERGE',
      branch: 'release/2.0',
    })
    expect(dialogText()).toContain('目标分支和 Worktree 分支都是「release/2.0」')
  })

  it('Worktree 目录丢失时给出路径和清理建议', async () => {
    await submitMerge({
      error: 'Worktree directory no longer exists on disk',
      code: 'WORKTREE_MISSING',
      branch: 'qf/wt-1',
    })
    expect(dialogText()).toContain('Worktree 目录已经不存在：/wt/qf-wt-1。请刷新 Worktree 列表，并清理失效的 Worktree 记录后再试。')
    expect(dialogText()).not.toContain('Worktree directory no longer exists on disk')
  })

  it('新增错误码的英文文案带分支参数，不缺翻译', async () => {
    applyAppLanguageFromSnapshot('en')
    await submitMerge({
      error: 'Target branch cannot be the same as the worktree branch',
      code: 'SAME_BRANCH_MERGE',
    })
    expect(dialogText()).toContain('The target branch and the worktree branch are both "qf/wt-1"')
    expect(dialogText()).not.toContain('gitWorktreeMergeSameBranch')
  })

  it('未识别的错误码保留服务端原文，不吞掉 git 的详细信息', async () => {
    await submitMerge({
      error: 'fatal: Not possible to fast-forward, aborting.',
      code: 'MERGE_FAILED',
    })
    expect(dialogText()).toContain('fatal: Not possible to fast-forward, aborting.')
  })
})
