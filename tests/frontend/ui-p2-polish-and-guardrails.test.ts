// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ToastContainer, type ToastItem } from '@/components/ui/toast'
import { appCss, stylesRoot } from '../helpers/app-css'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

const CSS_ANIMATION_KEYWORDS = new Set([
  'none',
  'normal',
  'reverse',
  'alternate',
  'alternate-reverse',
  'forwards',
  'backwards',
  'both',
  'infinite',
  'running',
  'paused',
  'ease',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'linear',
  'step-start',
  'step-end',
  'inherit',
  'initial',
  'unset',
  'revert',
  'spin',
  'ping',
  'pulse',
  'bounce',
])

function listFiles(dir: string, exts: readonly string[]): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return listFiles(full, exts)
    return exts.some((ext) => entry.name.endsWith(ext)) ? [full] : []
  })
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

function stripParenFunctions(value: string): string {
  let out = ''
  let depth = 0
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '(') {
      if (depth === 0) out = out.replace(/[a-zA-Z0-9_-]+$/, '')
      depth += 1
      continue
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1)
      continue
    }
    if (depth === 0) out += ch
  }
  return out
}

/** 提取 CSS 中通过 `animation` / `animation-name` 引用的全部关键帧名称。 */
function extractReferencedKeyframes(css: string): string[] {
  const clean = stripCssComments(css)
  const names = new Set<string>()
  for (const match of clean.matchAll(/animation(?:-name)?\s*:\s*([^;{}]+);/g)) {
    const raw = stripParenFunctions(match[1]).replace(/!important/gi, '')
    for (const layer of raw.split(',')) {
      for (const token of layer.trim().split(/\s+/)) {
        if (!token) continue
        if (/^-?[\d.]+(?:m?s)?$/i.test(token)) continue
        if (CSS_ANIMATION_KEYWORDS.has(token.toLowerCase())) continue
        names.add(token)
      }
    }
  }
  return [...names].sort()
}

describe('P2 UI guardrails and polish', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.useRealTimers()
  })

  it('guardrail: every keyframe referenced in global CSS is defined in appCss', () => {
    const clean = stripCssComments(appCss)
    const defined = new Set([...clean.matchAll(/@keyframes\s+([a-zA-Z0-9_-]+)/g)].map((m) => m[1]))
    const referenced = extractReferencedKeyframes(clean)
    const missing = referenced.filter((name) => !defined.has(name))

    expect(referenced.length).toBeGreaterThan(0)
    expect(missing).toEqual([])
  })

  it('guardrail: every quickforge-*-in animation class used in TSX exists in appCss', () => {
    const componentsRoot = resolve(process.cwd(), 'src/components')
    const tsxFiles = listFiles(componentsRoot, ['.ts', '.tsx'])
    const missing: string[] = []

    for (const file of tsxFiles) {
      const source = readFileSync(file, 'utf8')
      for (const match of source.matchAll(/\b(quickforge-[a-z0-9-]+-in)\b/g)) {
        const cls = match[1]
        if (!appCss.includes(`.${cls}`)) {
          missing.push(`${relative(process.cwd(), file).replace(/\\/g, '/')}: ${cls}`)
        }
      }
    }

    expect(missing).toEqual([])
  })

  it('guardrail: no hardcoded duration-150/160/200/300 or duration-[Nms] in src/components', () => {
    const componentsRoot = resolve(process.cwd(), 'src/components')
    const files = listFiles(componentsRoot, ['.ts', '.tsx'])
    const violations: string[] = []

    for (const file of files) {
      const lines = readFileSync(file, 'utf8').split('\n')
      lines.forEach((line, idx) => {
        if (/\bduration-(150|160|200|300)\b|duration-\[\d+ms\]/.test(line)) {
          violations.push(`${relative(process.cwd(), file).replace(/\\/g, '/')}:${idx + 1}: ${line.trim()}`)
        }
      })
    }

    expect(violations).toEqual([])
  })

  it('guardrail: no legacy @media (max-width: 640px) remains in src/styles', () => {
    const cssFiles = listFiles(stylesRoot, ['.css'])
    const violations: string[] = []

    for (const file of cssFiles) {
      const source = readFileSync(file, 'utf8')
      if (/@media\s*\(\s*max-width\s*:\s*640px\s*\)/.test(source)) {
        violations.push(relative(process.cwd(), file).replace(/\\/g, '/'))
      }
    }

    expect(violations).toEqual([])
  })

  it('ToastContainer adapts to mobile safe-area, separates clickable body button from dismiss button, and keeps live-region roles', () => {
    vi.useFakeTimers()
    const onClick = vi.fn()
    const onDismiss = vi.fn()
    const toasts: ToastItem[] = [
      { id: 't1', sessionId: 's1', title: 'Done', status: 'idle', createdAt: 1 },
      { id: 't2', sessionId: 's2', title: 'Failed', status: 'error', message: 'boom', createdAt: 2 },
    ]

    act(() => {
      root.render(createElement(ToastContainer, { toasts, onClick, onDismiss }))
    })

    const wrapper = container.firstElementChild as HTMLElement
    expect(wrapper.className).toContain('var(--qf-safe-top)')
    expect(wrapper.className).toContain('inset-x-4')

    const statusToast = container.querySelector('[role="status"]') as HTMLElement
    const alertToast = container.querySelector('[role="alert"]') as HTMLElement
    expect(statusToast).not.toBeNull()
    expect(statusToast.getAttribute('aria-live')).toBe('polite')
    expect(alertToast).not.toBeNull()
    expect(statusToast.className).toContain('w-full max-w-80')

    const statusButtons = Array.from(statusToast.querySelectorAll<HTMLButtonElement>('button'))
    expect(statusButtons).toHaveLength(2)
    expect(statusButtons[0].textContent).toContain('Done')
    expect(statusButtons[1].getAttribute('aria-label')).toBe('close')

    act(() => { statusButtons[0].click() })
    expect(onClick).toHaveBeenCalledWith('s1')
    expect(onDismiss).not.toHaveBeenCalled()

    act(() => { statusButtons[1].click() })
    act(() => { vi.advanceTimersByTime(150) })
    expect(onDismiss).toHaveBeenCalledWith('t1')
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('enforces inline error role="alert", improved weak-icon contrast, and global reduced-motion for animate-spin', () => {
    const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8')

    for (const rel of [
      'src/components/project-directory-picker.tsx',
      'src/components/share/ShareConversationDialog.tsx',
      'src/components/settings/SshHostFormDialog.tsx',
      'src/components/ssh/SshHostKeyDialog.tsx',
      'src/components/ssh/SshRemoteDirectoryDialog.tsx',
      'src/components/git/GitWorktreeDialog.tsx',
      'src/components/settings/tabs/hooks/HookEditorDialog.tsx',
    ]) {
      expect(read(rel), rel).toContain('role="alert"')
    }

    expect(read('src/styles/ui/info-tip.css')).toContain('color-mix(in oklab, var(--muted-foreground) 78%, transparent)')
    expect(read('src/styles/settings/controls.css')).toContain('color-mix(in oklab, var(--muted-foreground) 78%, transparent)')
    expect(read('src/styles/settings/select.css')).toContain('color-mix(in oklab, var(--muted-foreground) 85%, transparent)')
    expect(read('src/styles/mobile.css')).toContain('color-mix(in oklab, var(--muted-foreground) 48%, transparent)')
    expect(read('src/styles/motion.css')).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.animate-spin \{\s*animation: none;\s*\}\s*\}/)
    expect(read('src/styles/mobile-composer.css')).toContain('@media (prefers-reduced-motion: reduce)')
  })
})
