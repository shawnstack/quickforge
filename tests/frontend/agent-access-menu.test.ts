import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { appCss } from '../helpers/app-css'

const controlsSource = readFileSync(new URL('../../src/components/chat/surface/ComposerAccessControls.tsx', import.meta.url), 'utf8')
const cssSource = appCss

describe('Agent access menu trigger border contract', () => {
  it('keeps the inline trigger borderless without changing its compact control classes', () => {
    const buttonClass = controlsSource.match(/className=\{`quickforge-agent-access-inline ([^`]+)`\}/)?.[1]

    expect(buttonClass).toBeDefined()
    expect(buttonClass).not.toContain('border border-transparent')
    expect(buttonClass).toContain('rounded-md')
    expect(buttonClass).toContain('h-8')
    expect(buttonClass).toContain('gap-1.5')
  })

  it('keeps the dropdown menu border', () => {
    const menuRule = cssSource.match(/\.quickforge-agent-access-menu \{([\s\S]*?)\n\}/)?.[1]

    expect(menuRule).toBeDefined()
    expect(menuRule).toMatch(/border:\s*1px solid/)
  })
})
