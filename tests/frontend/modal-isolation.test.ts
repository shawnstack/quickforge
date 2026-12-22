// @vitest-environment jsdom
import { act, createElement, type ReactElement, type RefObject } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BotSettingsDialog, NewBotDialog } from '@/components/bots/BotDialogs'
import type { BotSummary } from '@/components/bots/bots-data'
import { promptApiKey } from '@/components/chat/surface/ApiKeyPromptDialog'
import { openAttachmentOverlay } from '@/components/chat/surface/AttachmentOverlay'
import { GitCommitPushDialog } from '@/components/git/GitCommitPushDialog'
import { GitGraphDialog } from '@/components/git/GitGraphDialog'
import { SidebarSearchDialog } from '@/components/sidebar/chat-sidebar/SidebarSearchDialog'
import { SkillDetailDialog } from '@/components/skills/SkillDetailDialog'
import type { GitStatusResponse } from '@/components/workspace/workspace-types'
import { showConfirm } from '@/components/ui/confirm-dialog'
import { useModalIsolation } from '@/hooks/useModalIsolation'
import type { SkillSummary } from '@/lib/types'
import { setAppStorage, type AppStorage } from '@/storage'

vi.mock('@/lib/pi-chat', () => ({
  initializePiStorage: async () => ({}),
  loadLastUsedSessionOptions: async () => ({}),
}))
vi.mock('@/components/bots/bots-data', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/bots/bots-data')>()
  return { ...actual, fetchBotMemory: async () => ({ content: '' }) }
})
vi.mock('@/components/workspace/workspace-api', () => ({
  getGitLog: async () => ({ isGitRepository: true, commits: [] }),
  getGitStatus: async () => ({ isGitRepository: true, files: [] }),
  getGitWorktrees: async () => ({ isGitRepository: true, worktrees: [] }),
  getGitCommitDetail: async () => null,
  getGitCommitFileDiff: async () => null,
  fetchGitRemote: async () => ({ isGitRepository: true, files: [] }),
  pullGitBranch: async () => ({ isGitRepository: true, files: [] }),
  commitAndPushGitChanges: async () => ({}),
  commitGitChanges: async () => ({}),
  generateGitCommitMessage: async () => 'generated',
  pushGitBranch: async () => ({}),
  createGitBranch: async () => ({}),
  getGitBranches: async () => ({ isGitRepository: true, branches: [], tags: [] }),
}))

/**
 * `aria-modal` 的背景隔离：弹层挂载期间沿途兄弟节点被设为 `inert`，卸载按引用计数还原。
 * jsdom 的 `inert` 只是纯字符串属性（没有行为语义），所以这里只断言属性本身，
 * 不断言「点不动 / Tab 不进去」——那种断言必假绿。
 *
 * 例 1–4 用最小 harness 直测钩子；弹层容器与兄弟节点都直接挂 body，
 * 与真实调用点的拓扑一致（`renderMessageDialog` 的容器自己 append 到 body，
 * `#root` 是它的兄弟）。例 5 走 `showConfirm` 真实调用点；例 6–7 走命令式
 * `createRoot` 的两种挂载形态：`promptApiKey`（inline，dialog 在自己的
 * container 里）与 `openAttachmentOverlay`（createPortal 直挂 body）。
 * 例 8–10 挂声明式 portal 组件本体（提交/推送、提交图、技能详情）：
 * 组件挂载即弹层、卸载即关闭，与真实调用点的宿主渲染同一条路径。
 * 例 11–13 补两种新拓扑：`SidebarSearchDialog` 的遮罩**不 portal**（渲染在侧栏
 * DOM 里，靠沿途兄弟一路隔到 body），以及 bot 两个弹层——其中设置弹窗的遮罩里
 * 还有一颗 `inset-0` 关闭热区，隔离必须从遮罩起算，卡片的兄弟不能被隔。
 */

function ModalHost({
  dialogRef,
  enabled,
}: {
  dialogRef: RefObject<HTMLDivElement | null>
  enabled?: boolean
}): ReactElement {
  useModalIsolation(dialogRef, enabled === undefined ? undefined : { enabled })
  return createElement('div', { ref: dialogRef, role: 'dialog', 'aria-modal': 'true' })
}

describe('useModalIsolation', () => {
  const roots: Root[] = []
  const disposables: HTMLElement[] = []
  let baselineBodyChildren: Element[] = []

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    baselineBodyChildren = Array.from(document.body.children)
  })

  afterEach(() => {
    for (const root of roots) {
      act(() => root.unmount())
    }
    roots.length = 0
    for (const el of disposables) el.remove()
    disposables.length = 0
    for (const child of Array.from(document.body.children)) {
      if (!baselineBodyChildren.includes(child)) child.remove()
    }
  })

  function mountDialog(): {
    root: Root
    container: HTMLDivElement
    dialog: HTMLDivElement
  } {
    const container = document.createElement('div')
    document.body.appendChild(container)
    disposables.push(container)
    const root = createRoot(container)
    roots.push(root)
    const dialogRef: RefObject<HTMLDivElement | null> = { current: null }
    act(() => {
      root.render(createElement(ModalHost, { dialogRef }))
    })
    expect(dialogRef.current).toBeInstanceOf(HTMLDivElement)
    const dialog = dialogRef.current as HTMLDivElement
    return { root, container, dialog }
  }

  function bodySibling(id: string): HTMLDivElement {
    const el = document.createElement('div')
    el.id = id
    document.body.appendChild(el)
    disposables.push(el)
    return el
  }

  it('挂载后兄弟节点带 inert，卸载后摘掉', () => {
    const siblingA = bodySibling('sibling-a')
    const siblingB = bodySibling('sibling-b')
    const { root } = mountDialog()

    expect(siblingA.hasAttribute('inert')).toBe(true)
    expect(siblingB.hasAttribute('inert')).toBe(true)

    act(() => root.unmount())
    expect(siblingA.hasAttribute('inert')).toBe(false)
    expect(siblingB.hasAttribute('inert')).toBe(false)
  })

  it('兄弟本来就带 inert：挂载不动它，卸载后仍带 inert', () => {
    const sibling = bodySibling('sibling-already-inert')
    sibling.setAttribute('inert', '')
    const { root } = mountDialog()

    expect(sibling.hasAttribute('inert')).toBe(true)

    act(() => root.unmount())
    expect(sibling.hasAttribute('inert')).toBe(true)
  })

  it('两个实例同时挂载：依次卸载时 inert 不被提前摘掉（引用计数）', () => {
    const shared = bodySibling('shared-sibling')
    const first = mountDialog()
    const second = mountDialog()

    expect(shared.hasAttribute('inert')).toBe(true)
    expect(second.dialog.hasAttribute('inert')).toBe(false)
    expect(second.container.hasAttribute('inert')).toBe(false)

    act(() => first.root.unmount())
    expect(shared.hasAttribute('inert')).toBe(true)

    act(() => second.root.unmount())
    expect(shared.hasAttribute('inert')).toBe(false)
  })

  it('弹层自身及其祖先链不带 inert', () => {
    const sibling = bodySibling('sibling')
    const { root, container, dialog } = mountDialog()

    expect(sibling.hasAttribute('inert')).toBe(true)
    expect(dialog.hasAttribute('inert')).toBe(false)
    expect(container.hasAttribute('inert')).toBe(false)
    expect(document.body.hasAttribute('inert')).toBe(false)

    act(() => root.unmount())
  })

  it('真实调用点：showConfirm 打开时 #root 被隔离，取消关闭后同步摘掉', async () => {
    const appRoot = document.createElement('div')
    appRoot.id = 'root'
    document.body.appendChild(appRoot)
    disposables.push(appRoot)

    let settled: boolean | undefined
    await act(async () => {
      void showConfirm({ title: 'T', description: 'D' }).then((value) => {
        settled = value
      })
    })
    expect(appRoot.hasAttribute('inert')).toBe(true)

    const cancel = Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent === 'Cancel',
    )
    expect(cancel).toBeInstanceOf(HTMLElement)
    await act(async () => {
      cancel?.click()
    })
    expect(appRoot.hasAttribute('inert')).toBe(false)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(appRoot.hasAttribute('inert')).toBe(false)
    expect(settled).toBe(false)
  })

  it('真实调用点：promptApiKey 打开时背景被隔离，点遮罩关闭后同步摘掉', async () => {
    setAppStorage({
      providerKeys: {
        get: vi.fn(async () => null),
        set: vi.fn(async () => {}),
      },
      customProviders: {
        getAll: vi.fn(async () => []),
      },
    } as unknown as AppStorage)

    const appRoot = bodySibling('root')

    let settled: boolean | undefined
    await act(async () => {
      void promptApiKey('anthropic').then((value) => {
        settled = value
      })
    })
    expect(appRoot.hasAttribute('inert')).toBe(true)
    const dialog = document.querySelector<HTMLDivElement>('.qf-api-key-prompt-dialog')
    expect(dialog).toBeInstanceOf(HTMLDivElement)
    expect(dialog?.hasAttribute('inert')).toBe(false)

    await act(async () => {
      dialog?.click() // 点击遮罩 → resolveFalse → finish(false)
    })
    expect(appRoot.hasAttribute('inert')).toBe(false)
    expect(settled).toBe(false)
  })

  it('真实调用点：openAttachmentOverlay 打开时背景被隔离，Esc 关闭后同步摘掉', () => {
    const appRoot = bodySibling('root')

    const onClose = vi.fn()
    act(() => {
      openAttachmentOverlay(
        { id: 'att-1', type: 'image', fileName: 'shot.png', mimeType: 'image/png', size: 3, content: 'aGk=' },
        onClose,
      )
    })
    expect(appRoot.hasAttribute('inert')).toBe(true)
    const overlay = document.querySelector<HTMLDivElement>('.qf-attachment-overlay')
    expect(overlay).toBeInstanceOf(HTMLDivElement)
    expect(overlay?.hasAttribute('inert')).toBe(false)

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(appRoot.hasAttribute('inert')).toBe(false)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  /** 例 8–10 共用：宿主 container 挂 body，组件把弹层 portal 到 body。 */
  function mountPortalApp(app: ReactElement): { root: Root; appRoot: HTMLDivElement } {
    const appRoot = bodySibling('root')
    const container = document.createElement('div')
    document.body.appendChild(container)
    disposables.push(container)
    const root = createRoot(container)
    roots.push(root)
    act(() => {
      root.render(app)
    })
    return { root, appRoot }
  }

  it('真实组件：GitCommitPushDialog 打开时背景被隔离，卸载后同步摘掉', async () => {
    const status: GitStatusResponse = {
      isGitRepository: true,
      branch: 'main',
      counts: { staged: 1, unstaged: 0, untracked: 0, conflicts: 0, total: 1 },
      files: [{ path: 'src/app.ts', status: 'modified', staged: true, additions: 3, deletions: 1 }],
    }
    const { root, appRoot } = mountPortalApp(createElement(GitCommitPushDialog, {
      open: true,
      projectId: 'project-1',
      status,
      onClose: () => {},
      onCheckout: async () => {},
      onRefreshStatus: async () => status,
      onStatusChange: () => {},
      onCompleted: () => {},
    }))
    await act(async () => {})
    expect(appRoot.hasAttribute('inert')).toBe(true)
    const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
    expect(dialog).toBeInstanceOf(HTMLElement)
    expect(dialog?.hasAttribute('inert')).toBe(false)
    expect(document.body.hasAttribute('inert')).toBe(false)

    act(() => root.unmount())
    expect(appRoot.hasAttribute('inert')).toBe(false)
  })

  it('真实组件：GitGraphDialog 打开时背景被隔离，卸载后同步摘掉', () => {
    const { root, appRoot } = mountPortalApp(createElement(GitGraphDialog, {
      projectId: 'project-1',
      projectName: 'quickforge',
      onClose: () => {},
    }))
    expect(appRoot.hasAttribute('inert')).toBe(true)
    const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
    expect(dialog).toBeInstanceOf(HTMLElement)
    expect(dialog?.hasAttribute('inert')).toBe(false)
    expect(dialog?.parentElement?.hasAttribute('inert')).toBe(false)
    expect(document.body.hasAttribute('inert')).toBe(false)

    act(() => root.unmount())
    expect(appRoot.hasAttribute('inert')).toBe(false)
  })

  it('真实组件：SkillDetailDialog 打开时背景被隔离，卸载后同步摘掉', () => {
    const skill = {
      name: 'demo-skill',
      displayName: 'Demo Skill',
      description: 'summary',
      scope: 'global',
      path: '/skills/demo-skill',
      triggers: ['demo'],
      tags: ['tag'],
    } as unknown as SkillSummary
    const { root, appRoot } = mountPortalApp(createElement(SkillDetailDialog, {
      skill,
      scope: 'global',
      content: null,
      contentLoading: false,
      contentError: '',
      enabled: true,
      pending: false,
      bulkSaving: false,
      listLoading: false,
      copiedTarget: null,
      onToggle: () => {},
      onReloadContent: () => {},
      onCopyText: () => {},
      onClose: () => {},
    }))
    expect(appRoot.hasAttribute('inert')).toBe(true)
    const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
    expect(dialog).toBeInstanceOf(HTMLElement)
    expect(dialog?.hasAttribute('inert')).toBe(false)
    expect(dialog?.parentElement?.hasAttribute('inert')).toBe(false)
    expect(document.body.hasAttribute('inert')).toBe(false)

    act(() => root.unmount())
    expect(appRoot.hasAttribute('inert')).toBe(false)
  })

  it('真实组件：SidebarSearchDialog 内联挂载时背景被隔离，卸载后同步摘掉', () => {
    const appRoot = bodySibling('root')
    const container = document.createElement('div')
    document.body.appendChild(container)
    disposables.push(container)
    const root = createRoot(container)
    roots.push(root)
    const inputRef: RefObject<HTMLInputElement | null> = { current: null }
    act(() => {
      root.render(createElement(SidebarSearchDialog, {
        query: 'a',
        results: [],
        inputRef,
        onQueryChange: () => {},
        onClose: () => {},
        onSelectResult: () => {},
      }))
    })
    expect(appRoot.hasAttribute('inert')).toBe(true)
    const overlay = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
    expect(overlay).toBeInstanceOf(HTMLElement)
    expect(overlay?.hasAttribute('inert')).toBe(false)
    expect(inputRef.current?.hasAttribute('inert')).toBe(false)
    expect(document.body.hasAttribute('inert')).toBe(false)

    act(() => root.unmount())
    expect(appRoot.hasAttribute('inert')).toBe(false)
  })

  it('真实组件：NewBotDialog 打开时背景被隔离，卸载后同步摘掉', () => {
    const { root, appRoot } = mountPortalApp(createElement(NewBotDialog, {
      open: true,
      onCancel: () => {},
      onCreate: () => {},
    }))
    expect(appRoot.hasAttribute('inert')).toBe(true)
    const overlay = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
    expect(overlay).toBeInstanceOf(HTMLElement)
    expect(overlay?.hasAttribute('inert')).toBe(false)
    expect(document.body.hasAttribute('inert')).toBe(false)

    act(() => root.unmount())
    expect(appRoot.hasAttribute('inert')).toBe(false)
  })

  it('真实组件：BotSettingsDialog 隔离从遮罩起算——整屏关闭热区不能被隔', async () => {
    const bot = {
      id: 'bot-1',
      name: 'demo-bot',
      workspacePath: '/bots/demo-bot',
      memoryFile: 'MEMORY.md',
      projectId: null,
      sessionId: null,
      thinkingLevel: 'medium',
      accessMode: 'default',
      heartbeat: { enabled: false, intervalMinutes: 15, lastWakeAt: null },
      mascot: { palette: 'amber', look: 'idle' },
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    } as unknown as BotSummary
    const { root, appRoot } = mountPortalApp(createElement(BotSettingsDialog, {
      bot,
      onClose: () => {},
      onChanged: () => {},
    }))
    await act(async () => {})
    expect(appRoot.hasAttribute('inert')).toBe(true)
    const overlay = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
    expect(overlay).toBeInstanceOf(HTMLElement)
    expect(overlay?.hasAttribute('inert')).toBe(false)
    const closeHotZone = overlay?.querySelector<HTMLButtonElement>('button[aria-label]')
    expect(closeHotZone).toBeInstanceOf(HTMLButtonElement)
    expect(closeHotZone?.hasAttribute('inert')).toBe(false)
    expect(document.body.hasAttribute('inert')).toBe(false)

    act(() => root.unmount())
    expect(appRoot.hasAttribute('inert')).toBe(false)
  })
})
