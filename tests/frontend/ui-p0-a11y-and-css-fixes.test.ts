// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MobileBottomSheet } from '@/components/ui/mobile-bottom-sheet'
import { ShareConversationDialog } from '@/components/share/ShareConversationDialog'
import { SshHostFormDialog } from '@/components/settings/SshHostFormDialog'
import { SshHostKeyDialog } from '@/components/ssh/SshHostKeyDialog'
import { SshRemoteDirectoryDialog } from '@/components/ssh/SshRemoteDirectoryDialog'
import { GitWorktreeCreateDialog, GitWorktreeMergeDialog } from '@/components/git/GitWorktreeDialog'
import { ProjectDirectoryPicker } from '@/components/project-directory-picker'
import { useMobileSidebar } from '@/hooks/useMobileSidebar'
import { openMobileModelSelector } from '@/lib/custom-model-selector/mobile-sheet'
import { closeComposerModelMenu } from '@/lib/custom-model-selector/helpers'
import { applySshSettingsValue, DEFAULT_SSH_SETTINGS } from '@/lib/ssh-settings'
import { useSshStore } from '@/stores/ssh-store'
import { useUIStore } from '@/stores/ui-store'
import { appCss } from '../helpers/app-css'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('@/lib/share-client', () => ({
  listConversationShares: async () => ({ shares: [] }),
  createConversationShare: async () => ({ url: 'https://example.test/share/1' }),
  revokeConversationShare: async () => undefined,
  defaultShareExpiresAt: () => undefined,
  generateSharePassword: () => 'pass1234',
}))

const realOffsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent')
const noop = () => {}

function MobileSidebarIsolationHarness() {
  const open = useUIStore((s) => s.mobileSidebarOpen)
  const { mobileSidebarDrawerRef } = useMobileSidebar({
    loadSessionWithTransition: noop,
    startNewDefaultSession: noop,
    startNewExplicitGlobalSession: noop,
    startNewProjectChatWithInspectorReset: noop,
    openGlobalSkills: noop,
    openMcp: noop,
    openAgents: noop,
    openScheduledTasks: noop,
    openProjectSkills: noop,
  })
  return createElement(
    'div',
    { 'data-testid': 'app-shell' },
    createElement('main', { 'data-testid': 'main-content' }, createElement('button', { type: 'button', 'data-testid': 'trigger' }, 'menu')),
    open
      ? createElement(
          'div',
          { ref: mobileSidebarDrawerRef, tabIndex: -1, role: 'dialog', 'aria-modal': 'true' },
          createElement('button', { type: 'button' }, 'close'),
        )
      : null,
  )
}

describe('P0 UI CSS contracts and modal accessibility', () => {
  const originalFetch = globalThis.fetch
  let appRoot: HTMLDivElement
  let container: HTMLDivElement
  let root: Root
  let trigger: HTMLButtonElement
  let baselineBodyChildren: Element[] = []

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
      configurable: true,
      get(this: HTMLElement) {
        return this.ownerDocument?.body ?? null
      },
    })
    baselineBodyChildren = Array.from(document.body.children)
    appRoot = document.createElement('div')
    appRoot.id = 'root'
    trigger = document.createElement('button')
    trigger.type = 'button'
    trigger.textContent = 'open'
    appRoot.appendChild(trigger)
    document.body.appendChild(appRoot)

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    useUIStore.setState({ mobileSidebarOpen: false })
    useSshStore.getState().reset()
    applySshSettingsValue({ enabled: true })
  })

  afterEach(async () => {
    closeComposerModelMenu()
    act(() => root.unmount())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    container.remove()
    appRoot.remove()
    for (const child of Array.from(document.body.children)) {
      if (!baselineBodyChildren.includes(child)) child.remove()
    }
    globalThis.fetch = originalFetch
    useUIStore.setState({ mobileSidebarOpen: false })
    useSshStore.getState().reset()
    applySshSettingsValue(DEFAULT_SSH_SETTINGS)
    if (realOffsetParent) {
      Object.defineProperty(HTMLElement.prototype, 'offsetParent', realOffsetParent)
    } else {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetParent
    }
  })

  function pressTab(shiftKey = false): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })
    act(() => {
      document.dispatchEvent(event)
    })
    return event
  }

  function pressEscape(): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => {
      document.dispatchEvent(event)
    })
    return event
  }

  async function waitMacrotask() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }

  it('uses existing keyframe names in mobile.css, ui/dialog.tsx, and GitWorktreeDialog.tsx', () => {
    const mobileCss = readFileSync(resolve(process.cwd(), 'src/styles/mobile.css'), 'utf8')
    const worktreeSrc = readFileSync(resolve(process.cwd(), 'src/components/git/GitWorktreeDialog.tsx'), 'utf8')
    const dialogSrc = readFileSync(resolve(process.cwd(), 'src/components/ui/dialog.tsx'), 'utf8')

    expect(mobileCss).not.toContain('quickforge-backdrop-in')
    expect(mobileCss).toContain('animation: quickforge-dialog-backdrop-in var(--quickforge-dur-base, 180ms)')
    expect(appCss).toContain('@keyframes quickforge-dialog-backdrop-in')

    expect(worktreeSrc).not.toContain('quickforge-dialog-in')
    expect(worktreeSrc).toContain("from '@/components/ui/dialog'")
    expect(dialogSrc).toContain('quickforge-dialog-panel-in')
    expect(dialogSrc).toContain('quickforge-dialog-backdrop-in')
  })

  it('re-enables pointer events on InfoTip inside mobile safe header and aligns settings breakpoints to 767px', () => {
    const mobileCss = readFileSync(resolve(process.cwd(), 'src/styles/mobile.css'), 'utf8')
    const controlsCss = readFileSync(resolve(process.cwd(), 'src/styles/settings/controls.css'), 'utf8')
    const appearanceCss = readFileSync(resolve(process.cwd(), 'src/styles/settings/appearance.css'), 'utf8')
    const mobileHeaderControlsSrc = readFileSync(resolve(process.cwd(), 'src/components/app/MobileConversationHeaderControls.tsx'), 'utf8')

    expect(mobileCss).toMatch(/\.quickforge-mobile-safe-header\s+\.quickforge-info-tip\s*\{\s*pointer-events:\s*auto;\s*\}/)
    expect(controlsCss).not.toContain('@media (max-width: 640px)')
    expect(controlsCss).toContain('@media (max-width: 767px)')
    expect(appearanceCss).not.toContain('@media (max-width: 640px)')
    expect(appearanceCss).toContain('@media (max-width: 767px)')
    expect(mobileHeaderControlsSrc).not.toContain('useDialogFocusTrap')
  })

  it('isolates background with inert for MobileBottomSheet and releases synchronously on close', async () => {
    act(() => trigger.focus())
    act(() => {
      root.render(
        createElement(
          MobileBottomSheet,
          { open: true, title: 'Sheet', ariaLabel: 'Sheet', onClose: noop },
          createElement('button', { type: 'button' }, 'item'),
        ),
      )
    })
    expect(appRoot.hasAttribute('inert')).toBe(true)

    act(() => {
      root.render(
        createElement(
          MobileBottomSheet,
          { open: false, title: 'Sheet', ariaLabel: 'Sheet', onClose: noop },
          createElement('button', { type: 'button' }, 'item'),
        ),
      )
    })
    expect(appRoot.hasAttribute('inert')).toBe(false)
    await waitMacrotask()
    expect(document.activeElement).toBe(trigger)
  })

  it('isolates sibling content with inert when mobile sidebar drawer opens and restores focus on close', () => {
    act(() => {
      root.render(createElement(MobileSidebarIsolationHarness))
    })
    const main = container.querySelector('[data-testid="main-content"]') as HTMLElement
    const menuBtn = container.querySelector('[data-testid="trigger"]') as HTMLButtonElement
    act(() => menuBtn.focus())

    act(() => useUIStore.setState({ mobileSidebarOpen: true }))
    expect(main.hasAttribute('inert')).toBe(true)

    pressEscape()
    expect(main.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(menuBtn)
  })

  it('traps focus, isolates background, and restores focus for imperative mobile model selector', async () => {
    act(() => trigger.focus())
    const models = [
      { id: 'm1', name: 'Model 1', provider: 'p1', api: 'openai-completions', baseUrl: '', reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1, maxTokens: 1 },
      { id: 'm2', name: 'Model 2', provider: 'p1', api: 'openai-completions', baseUrl: '', reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1, maxTokens: 1 },
    ]
    const handle = openMobileModelSelector(
      models[0],
      models,
      noop,
      {},
      trigger,
      ({ label, selected, onClick }) => {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.textContent = label
        btn.setAttribute('aria-checked', String(Boolean(selected)))
        if (onClick) btn.addEventListener('click', onClick)
        return btn
      },
    )

    expect(handle.isOpen()).toBe(true)
    expect(appRoot.hasAttribute('inert')).toBe(true)
    const sheet = document.querySelector<HTMLElement>('.quickforge-model-sheet')!
    expect(sheet.contains(document.activeElement)).toBe(true)

    const buttons = Array.from(sheet.querySelectorAll<HTMLButtonElement>('button'))
    buttons[buttons.length - 1].focus()
    expect(pressTab().defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(buttons[0])

    pressEscape()
    expect(handle.isOpen()).toBe(false)
    expect(appRoot.hasAttribute('inert')).toBe(false)
    await waitMacrotask()
    expect(document.activeElement).toBe(trigger)
  })

  it('provides dialog role, inert isolation, focus trap, Escape close, and focus restore in ShareConversationDialog', async () => {
    const onOpenChange = vi.fn()
    act(() => trigger.focus())
    act(() => {
      root.render(createElement(ShareConversationDialog, { open: true, sessionId: 's1', title: 'Demo', onOpenChange }))
    })
    const dialog = container.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.getAttribute('aria-labelledby')).toBeTruthy()
    expect(appRoot.hasAttribute('inert')).toBe(true)

    const buttons = Array.from(dialog!.querySelectorAll<HTMLElement>('button:not([disabled])'))
    act(() => buttons[buttons.length - 1].focus())
    expect(pressTab().defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(buttons[0])

    pressEscape()
    expect(onOpenChange).toHaveBeenCalledWith(false)

    act(() => {
      root.render(createElement(ShareConversationDialog, { open: false, sessionId: 's1', title: 'Demo', onOpenChange }))
    })
    expect(appRoot.hasAttribute('inert')).toBe(false)
    await waitMacrotask()
    expect(document.activeElement).toBe(trigger)
  })

  it('provides full dialog accessibility for SshHostFormDialog, SshHostKeyDialog, and SshRemoteDirectoryDialog', async () => {
    const onCloseForm = vi.fn()
    act(() => trigger.focus())
    act(() => {
      root.render(createElement(SshHostFormDialog, { open: true, editingHost: null, allHosts: [], onClose: onCloseForm, onSubmit: async () => {} }))
    })
    const formDialog = container.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
    expect(formDialog?.getAttribute('aria-labelledby')).toBeTruthy()
    expect(formDialog?.querySelector('button[aria-label="close"]')).not.toBeNull()
    expect(appRoot.hasAttribute('inert')).toBe(true)
    pressEscape()
    expect(onCloseForm).toHaveBeenCalledTimes(1)

    const onDismiss = vi.fn()
    useSshStore.setState({
      pendingChallenges: [{
        challengeId: 'c1', hostId: 'h1', hostName: 'Box', host: '10.0.0.1', port: 22,
        keyType: 'ssh-ed25519', fingerprint: 'SHA256:abc', createdAt: 1,
      }],
      dismissHostKeyChallenge: onDismiss,
    })
    act(() => {
      root.render(createElement(SshHostKeyDialog))
    })
    const keyDialog = container.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
    expect(keyDialog?.getAttribute('aria-labelledby')).toBeTruthy()
    expect(keyDialog?.querySelector('button[aria-label="close"]')).not.toBeNull()
    expect(appRoot.hasAttribute('inert')).toBe(true)
    pressEscape()
    expect(onDismiss).toHaveBeenCalledWith('c1')

    const onCloseRemote = vi.fn()
    useSshStore.setState({ hosts: [], statuses: {}, loaded: true, loadHosts: vi.fn().mockResolvedValue(undefined) })
    act(() => {
      root.render(createElement(SshRemoteDirectoryDialog, { open: true, onClose: onCloseRemote, onConfirm: async () => {} }))
    })
    const remoteDialog = container.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
    expect(remoteDialog?.getAttribute('aria-labelledby')).toBeTruthy()
    expect(remoteDialog?.querySelector('button[aria-label="close"]')).not.toBeNull()
    expect(appRoot.hasAttribute('inert')).toBe(true)
    pressEscape()
    expect(onCloseRemote).toHaveBeenCalledTimes(1)

    act(() => {
      root.render(createElement(SshRemoteDirectoryDialog, { open: false, onClose: onCloseRemote, onConfirm: async () => {} }))
    })
    expect(appRoot.hasAttribute('inert')).toBe(false)
    await waitMacrotask()
    expect(document.activeElement).toBe(trigger)
  })

  it('isolates background, traps focus, and restores focus for GitWorktreeCreateDialog and GitWorktreeMergeDialog', async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ branches: [{ name: 'main', current: true, remote: false }], current: 'main' }), { status: 200 })) as typeof fetch
    act(() => trigger.focus())
    act(() => {
      root.render(createElement(GitWorktreeCreateDialog, { open: true, projectId: 'p1', onClose: noop, onCreated: noop }))
    })
    expect(appRoot.hasAttribute('inert')).toBe(true)
    const createDialog = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')!
    expect(createDialog.className).toContain('quickforge-dialog-panel-in')

    act(() => {
      root.render(createElement(GitWorktreeCreateDialog, { open: false, projectId: 'p1', onClose: noop, onCreated: noop }))
    })
    expect(appRoot.hasAttribute('inert')).toBe(false)
    await waitMacrotask()
    expect(document.activeElement).toBe(trigger)

    act(() => {
      root.render(createElement(GitWorktreeMergeDialog, { open: true, projectId: 'p1', worktreePath: '/wt', worktreeBranch: 'qf/a', onClose: noop, onMerged: noop }))
    })
    expect(appRoot.hasAttribute('inert')).toBe(true)
    const mergeDialog = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')!
    expect(mergeDialog.className).toContain('quickforge-dialog-panel-in')
    const focusables = Array.from(mergeDialog.querySelectorAll<HTMLElement>('button:not([disabled]), select:not([disabled]), input:not([disabled])'))
    act(() => focusables[focusables.length - 1].focus())
    expect(pressTab().defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(focusables[0])

    act(() => {
      root.render(createElement(GitWorktreeMergeDialog, { open: false, projectId: 'p1', worktreePath: '/wt', worktreeBranch: 'qf/a', onClose: noop, onMerged: noop }))
    })
    expect(appRoot.hasAttribute('inert')).toBe(false)
    await waitMacrotask()
    expect(document.activeElement).toBe(trigger)
  })

  it('keeps inert ref-count intact across nested ProjectDirectoryPicker and SshRemoteDirectoryDialog', async () => {
    useSshStore.setState({ hosts: [], statuses: {}, loaded: true, loadHosts: vi.fn().mockResolvedValue(undefined) })
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/filesystem/roots')) return new Response(JSON.stringify({ roots: [{ name: 'Home', path: '/home' }] }), { status: 200 })
      return new Response(JSON.stringify({ path: '/home', parent: null, directories: [] }), { status: 200 })
    }) as typeof fetch

    const onOpenChange = vi.fn()
    act(() => trigger.focus())
    act(() => {
      root.render(createElement(ProjectDirectoryPicker, { open: true, onOpenChange, onSelect: async () => {} }))
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(appRoot.hasAttribute('inert')).toBe(true)
    expect(container.querySelectorAll('[role="dialog"][aria-modal="true"]')).toHaveLength(1)

    const addRemoteBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (btn) => btn.textContent?.includes('sshAddRemoteProject'),
    )!
    act(() => addRemoteBtn.click())
    expect(container.querySelectorAll('[role="dialog"][aria-modal="true"]')).toHaveLength(2)
    expect(appRoot.hasAttribute('inert')).toBe(true)

    pressEscape()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(container.querySelectorAll('[role="dialog"][aria-modal="true"]')).toHaveLength(1)
    expect(appRoot.hasAttribute('inert')).toBe(true)

    act(() => {
      root.render(createElement(ProjectDirectoryPicker, { open: false, onOpenChange, onSelect: async () => {} }))
    })
    expect(appRoot.hasAttribute('inert')).toBe(false)
    await waitMacrotask()
    expect(document.activeElement).toBe(trigger)
  })
})
