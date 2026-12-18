import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { appCss } from '../helpers/app-css'

function readSource(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8')
}

describe('motion design tokens and primitives', () => {
  it('defines the shared motion duration/easing tokens in the global stylesheet', () => {
    const css = appCss
    expect(css).toContain('--quickforge-dur-fast: 120ms;')
    expect(css).toContain('--quickforge-dur-base: 180ms;')
    expect(css).toContain('--quickforge-dur-slow: 280ms;')
    expect(css).toContain('--quickforge-ease-out: cubic-bezier(0.2, 0, 0, 1);')
  })

  it('defines dialog enter animations that consume the tokens', () => {
    const css = appCss
    expect(css).toContain('.quickforge-dialog-backdrop-in {')
    expect(css).toContain('.quickforge-dialog-panel-in {')
    expect(css.match(/animation: quickforge-dialog-panel-in var\(--quickforge-dur-base\) var\(--quickforge-ease-out\) both;/g)).toHaveLength(1)
    const panelKeyframes = css.slice(
      css.indexOf('@keyframes quickforge-dialog-panel-in'),
      css.indexOf('@keyframes quickforge-sidebar-label-in'),
    )
    expect(panelKeyframes).toContain('translateY(4px) scale(0.97)')
  })

  it('applies dialog enter animations to both portal dialogs', () => {
    const prompt = readSource('../../src/components/ui/prompt-dialog.tsx')
    expect(prompt).toContain('quickforge-dialog-backdrop-in fixed inset-0 z-50')
    expect(prompt).toContain("'quickforge-dialog-panel-in w-full max-w-sm")

    const confirm = readSource('../../src/components/ui/confirm-dialog.tsx')
    expect(confirm).toContain('quickforge-dialog-backdrop-in fixed inset-0 z-50')
    expect(confirm).toContain("'quickforge-dialog-panel-in w-full max-w-[420px]")
  })

  it('fades sidebar labels and section headers in on mount', () => {
    const css = appCss
    expect(css).toContain('.quickforge-sidebar-label-in {')

    const classes = readSource('../../src/components/sidebar/chat-sidebar/sidebar-classes.ts')
    expect(classes).toContain("export const sidebarSessionTitleClass = 'quickforge-sidebar-label-in truncate text-sm font-[350] leading-5'")
    expect(classes).toContain('`quickforge-sidebar-label-in quickforge-sidebar-section-header')
  })

  it('gives the shared Button a token-driven press micro-interaction', () => {
    const button = readSource('../../src/components/ui/button.tsx')
    const base = button.slice(button.indexOf("'inline-flex"), button.indexOf("',\n  {"))
    expect(base).toContain('transition-[background-color,color,border-color,scale]')
    expect(base).toContain('duration-(--quickforge-dur-fast)')
    expect(base).toContain('active:scale-[0.97]')
  })

  it('keeps the tool-running sweep as an exempt long-running loop', () => {
    const css = appCss
    const sweep = css.slice(css.indexOf('/* Tool-running highlight sweep'))
    expect(sweep.slice(0, sweep.indexOf('.quickforge-tool-running-sweep {'))).toContain('exempt from the motion')
    expect(sweep).toContain('animation: shimmer 2s ease-in-out infinite')
  })

  it('guards all new animation primitives under prefers-reduced-motion', () => {
    const css = appCss
    const guardBlock = css.match(/@media \(prefers-reduced-motion: reduce\) \{\s*\.quickforge-dialog-backdrop-in,\s*\.quickforge-dialog-panel-in,\s*\.quickforge-sidebar-label-in,\s*\.quickforge-menu-in,\s*\.quickforge-list-item-in \{\s*animation: none;/)
    expect(guardBlock).not.toBeNull()
  })

  it('exempts the thinking shimmer keyframes under prefers-reduced-motion', () => {
    const css = appCss
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.animate-shimmer \{\s*animation: none;\s*\}/)
  })

  it('runs the shared shimmer highlight left to right', () => {
    const css = appCss
    const keyframes = css.slice(css.indexOf('@keyframes shimmer'), css.indexOf('.animate-shimmer {'))
    const positions = [...keyframes.matchAll(/background-position:\s*(-?[\d.]+)%\s+0/g)].map((m) => Number(m[1]))
    expect(positions).toEqual([200, -200])
    expect(positions[0]).toBeGreaterThan(positions[1])
  })

  it('keeps the adopted process-thinking label flowing via a data attribute', () => {
    const css = appCss
    expect(css).toContain(
      ".quickforge-process-thinking-label[data-quickforge-thinking-streaming='true'] {",
    )
    const sweepRule = css.slice(
      css.indexOf(".quickforge-process-thinking-label[data-quickforge-thinking-streaming='true'] {"),
      css.indexOf('@media (prefers-reduced-motion: reduce)', css.indexOf(".quickforge-process-thinking-label[data-quickforge-thinking-streaming='true'] {")),
    )
    expect(sweepRule).toMatch(/background-clip:\s*text/)
    expect(sweepRule).toMatch(/animation:\s*shimmer\s+2s\s+ease-in-out\s+infinite/)

    const guard = css.match(
      /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.quickforge-process-thinking-label\[data-quickforge-thinking-streaming='true'\] \{[^}]*animation:\s*none;/s,
    )
    expect(guard).not.toBeNull()

    const thinking = readSource('../../src/components/chat/surface/ThinkingBlock.tsx')
    expect(thinking).toContain('data-quickforge-thinking-streaming={isStreaming ?')
  })
})

describe('motion design batch 2', () => {
  it('adds the exit duration token for enter/exit pairs', () => {
    const css = appCss
    expect(css).toContain('--quickforge-dur-exit: 140ms;')
  })

  it('defines the menu-in primitive and wires both dropdown menus with trigger-corner origins', () => {
    const css = appCss
    expect(css).toContain('.quickforge-menu-in {')
    const menuKeyframes = css.slice(
      css.indexOf('@keyframes quickforge-menu-in'),
      css.indexOf('@keyframes quickforge-list-item-in'),
    )
    expect(menuKeyframes).toContain('scale(0.96) translateY(-4px)')

    const branchMenu = readSource('../../src/components/git/GitBranchMenu.tsx')
    expect(branchMenu).toContain("'quickforge-menu-in absolute left-0 top-10 z-40 w-[340px] origin-top-left")

    const openMenu = readSource('../../src/components/project/ProjectOpenMenu.tsx')
    expect(openMenu).toContain('quickforge-menu-in absolute right-0 top-10 z-50 w-52 origin-top-right')
  })

  it('reuses the dialog enter classes in the four large feature dialogs', () => {
    const dialogs = [
      '../../src/components/skills/SkillsManagerPanel.tsx',
      '../../src/components/git/GitGraphDialog.tsx',
      '../../src/components/share/ShareConversationDialog.tsx',
      '../../src/components/project-directory-picker.tsx',
    ]
    for (const path of dialogs) {
      const source = readSource(path)
      expect(source).toContain('quickforge-dialog-backdrop-in fixed inset-0 z-50')
      expect(source).toContain('quickforge-dialog-panel-in flex')
    }
  })

  it('retunes toast to translate/opacity only with token-driven enter and faster exit', () => {
    const toast = readSource('../../src/components/ui/toast.tsx')
    expect(toast).toContain('transition-[translate,opacity] ease-(--quickforge-ease-out) motion-reduce:transition-none')
    expect(toast).toContain("'duration-(--quickforge-dur-base) translate-x-0 opacity-100'")
    expect(toast).toContain("'duration-(--quickforge-dur-exit) translate-x-4 opacity-0'")
    expect(toast).toContain('const toastExitMs = 140')
    expect(toast).not.toContain('transition-all duration-200')
  })

  it('fades newly mounted git-change rows in via the list-item primitive', () => {
    const css = appCss
    expect(css).toContain('.quickforge-list-item-in {')
    const changes = readSource('../../src/components/workspace/WorkspaceChangesList.tsx')
    expect(changes).toContain("'quickforge-list-item-in group min-w-0 overflow-hidden'")
  })

  it('retunes all five sidebar session delete exits from 360ms to the exit token', () => {
    const sidebar = readSource('../../src/components/sidebar/ChatSidebar.tsx')
    const sessionRow = readSource('../../src/components/sidebar/chat-sidebar/SidebarSessionRow.tsx')
    const sidebarModuleSource = `${sidebar}\n${sessionRow}`
    expect(sidebarModuleSource).toContain('const deleteSessionFadeMs = 140')
    expect(sidebarModuleSource).not.toContain('duration-[360ms]')
    expect(sidebar.match(/duration-\(--quickforge-dur-exit\) ease-\(--quickforge-ease-out\)/g)).toHaveLength(2)
    expect(sessionRow.match(/duration-\(--quickforge-dur-exit\) ease-\(--quickforge-ease-out\)/g)).toHaveLength(2)
  })
})

function reducedMotionBlocks(source: string): string[] {
  const marker = '@media (prefers-reduced-motion: reduce)'
  const blocks: string[] = []
  let cursor = source.indexOf(marker)

  while (cursor !== -1) {
    const open = source.indexOf('{', cursor)
    let depth = 0
    let end = open

    while (end < source.length) {
      if (source[end] === '{') depth += 1
      if (source[end] === '}') {
        depth -= 1
        if (depth === 0) break
      }
      end += 1
    }

    blocks.push(source.slice(open + 1, end))
    cursor = source.indexOf(marker, end)
  }

  return blocks
}

function animationOffSelectors(source: string): string[] {
  return reducedMotionBlocks(source)
    .flatMap((block) => [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)])
    .filter((rule) => /animation:\s*none/.test(rule[2]))
    .flatMap((rule) => rule[1].split(','))
    .map((selector) => selector.trim().replace(/\s+/g, ' '))
}

describe('motion design batch 3', () => {
  const waitingBubble = readSource('../../src/styles/chat/waiting-bubble.css')
  const interactionCards = readSource('../../src/styles/chat/interaction-cards.css')

  it('keeps the waiting bubble enter/dot animations and guards them under prefers-reduced-motion', () => {
    expect(waitingBubble).toContain('animation: quickforge-waiting-enter 160ms ease-out both;')
    expect(waitingBubble).toContain('animation: quickforge-waiting-dot 1.15s ease-in-out infinite;')
    expect(animationOffSelectors(waitingBubble)).toEqual(
      expect.arrayContaining(['.quickforge-assistant-waiting', '.quickforge-assistant-waiting-dots span']),
    )
  })

  it('keeps the interaction card animations and guards them under prefers-reduced-motion', () => {
    expect(interactionCards).toContain('animation: quickforge-approval-spin 750ms linear infinite;')
    expect(interactionCards).toContain('animation: quickforge-ask-breathe 1.6s ease-in-out infinite;')
    expect(interactionCards).toContain('animation: quickforge-ask-enter 200ms ease;')
    expect(animationOffSelectors(interactionCards)).toEqual(
      expect.arrayContaining([
        '.quickforge-approval-button--loading::before',
        '.quickforge-ask-dot',
        '.quickforge-ask-body--enter',
      ]),
    )
  })
})
