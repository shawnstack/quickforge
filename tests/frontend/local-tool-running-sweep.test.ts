import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { appCss } from '../helpers/app-css'

const rendererSource = readFileSync(new URL('../../src/lib/tool-renderers/local-workspace-tool-renderer.tsx', import.meta.url), 'utf8')
const sharedSource = readFileSync(new URL('../../src/lib/tool-renderers/shared.tsx', import.meta.url), 'utf8')
const css = appCss
const cssRules = css.replace(/\/\*[\s\S]*?\*\//g, '')
const renderer = rendererSource.slice(
  rendererSource.indexOf('export class LocalWorkspaceToolRenderer'),
)

function ruleFor(selector: string) {
  for (const match of cssRules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1]
      .split(',')
      .map((item) => item.trim())
    if (selectors.includes(selector)) return { selectors, body: match[2] }
  }
  throw new Error(`missing CSS rule: ${selector}`)
}

describe('ordinary local tool running sweep wiring', () => {
  it('adds the sweep class only to the running label and marks background commands with a badge instead of strikethrough', () => {
    expect(renderer).toContain("aria-busy={status === 'running' ? 'true' : undefined}")
    expect(renderer).toContain("status === 'running' ? 'quickforge-tool-label quickforge-tool-running-sweep' : 'quickforge-tool-label'")
    expect(renderer).toContain("t('backgroundCommandBadge')")
    expect(renderer).not.toContain('line-through')
    expect(renderer).toMatch(/quickforge-tool-running-sweep/)
    expect(renderer.match(/quickforge-tool-running-sweep/g)).toHaveLength(1)

    const labelStart = renderer.indexOf("<span className={status === 'running'")
    const labelEnd = renderer.indexOf('renderInlineDiffStats(diff)', labelStart)
    expect(labelStart).toBeGreaterThan(-1)
    expect(labelEnd).toBeGreaterThan(labelStart)
    expect(renderer.slice(labelStart, labelEnd)).toContain('quickforge-tool-summary-detail')

    for (const excludedArea of [
      'renderToolIcon(this.toolName)',
      'renderInlineDiffStats',
      'quickforge-tool-actions',
    ]) {
      const line = renderer.split('\n').find((candidate) => candidate.includes(excludedArea))
      expect(line).toBeDefined()
      expect(line).not.toContain('quickforge-tool-running-sweep')
    }
    const chevronLine = sharedSource.split('\n').find((candidate) => candidate.includes('quickforge-tool-chevron'))
    expect(chevronLine).toBeDefined()
    expect(chevronLine).not.toContain('quickforge-tool-running-sweep')
  })

  it('skips renderStatus while running and preserves it for done, error, and called states', () => {
    expect(renderer).toContain("{status === 'running' ? null : renderStatus(status, timing)}")
    expect(renderer).not.toMatch(/^\s*\{renderStatus\(status, timing\)\}\s*$/m)
  })

  it('keeps run_command output expansion, empty placeholder, and termination behavior intact', () => {
    expect(renderer).toContain('renderConsoleBlock(output, variant, runCommandLogContext(params, result))')
    expect(renderer).toContain("t('consoleWaitingOutput')")
    expect(renderer).toContain("t('consoleNoOutput')")
    expect(renderer).toMatch(/\{rawSummary}\s*<\/CommandSummary>/)
    expect(renderer).toContain('{renderTerminateCommandButton(this.toolName, status, result?.details)}')
  })

  it('hands the full command to the hover popover instead of a native title when the summary shows the description', () => {
    expect(renderer).not.toContain('title={summaryTitle}')
    expect(renderer).toContain('<CommandSummary')
    expect(renderer).toContain('body={commandBody || summaryText}')
    expect(renderer).toContain('log: runCommandLogContext(params, result)')
    expect(renderer).toContain('exitCode: exitCode === 0 ? undefined : exitCode')
  })
})

describe('ordinary local tool running sweep CSS', () => {
  it('runs the highlight through the label glyphs instead of sliding a band over the box', () => {
    const host = ruleFor('.quickforge-tool-running-sweep').body

    expect(host).toMatch(/background-image:\s*linear-gradient\(\s*90deg/)
    expect(host).toMatch(/background-size:\s*200%\s+100%/)
    expect(host).toMatch(/-webkit-background-clip:\s*text/)
    expect(host).toMatch(/background-clip:\s*text/)
    expect(host).toMatch(/color:\s*transparent/)
    expect(host).toMatch(/animation:\s*shimmer\s+2s\s+ease-in-out\s+infinite/)
    expect(host).toMatch(/background-color:\s*var\(--muted-foreground\)/)
    expect(css).not.toContain('.quickforge-tool-running-sweep::after')
    expect(host).not.toMatch(/box-shadow|filter|text-shadow|position:\s*absolute/)
  })

  it('lets the argument summary flow with the label instead of staying static grey', () => {
    const detail = ruleFor('.quickforge-tool-running-sweep .quickforge-tool-summary-detail').body
    expect(detail).toMatch(/color:\s*transparent/)
  })

  it('restores plain readable text for reduced motion without a static running gradient', () => {
    const mediaStart = css.indexOf('@media (prefers-reduced-motion: reduce)', css.indexOf('.quickforge-tool-running-sweep {'))
    const mediaEnd = css.indexOf('/* subagent', mediaStart)
    const reducedMotion = css.slice(mediaStart, mediaEnd)

    expect(mediaStart).toBeGreaterThan(-1)
    expect(mediaEnd).toBeGreaterThan(mediaStart)
    expect(reducedMotion).toMatch(
      /\.quickforge-tool-running-sweep\s*\{[^}]*background-image:\s*none[^}]*background-clip:\s*border-box[^}]*color:\s*inherit[^}]*animation:\s*none/s,
    )
    expect(reducedMotion).toMatch(
      /\.quickforge-tool-running-sweep \.quickforge-tool-summary-detail,\s*\.quickforge-tool-running-sweep \.quickforge-command-summary,\s*\.quickforge-tool-running-sweep \.quickforge-tool-file-summary \{\s*color:\s*var\(--muted-foreground\)/s,
    )
    expect(reducedMotion).not.toMatch(/box-shadow|filter:\s|text-shadow/)
  })

  it('keeps the terminate button after the summary in both collapsed and expanded states', () => {
    expect(ruleFor('.quickforge-tool-header').body).toMatch(/display:\s*flex/)
    expect(ruleFor('.quickforge-tool-header').body).toMatch(/gap:\s*0\.375rem/)
    expect(ruleFor('.quickforge-tool-header').body).toMatch(/align-items:\s*center/)
    expect(ruleFor('.quickforge-tool-header > .quickforge-tool-actions').body).not.toMatch(/margin/)
    expect(ruleFor('.quickforge-tool-header:has(> .quickforge-tool-actions > button)').body).toMatch(/width:\s*fit-content/)
    expect(ruleFor('.quickforge-tool-header:has(> .quickforge-tool-actions > button) > .quickforge-local-tool').body).toMatch(/flex:\s*0 1 auto/)
    expect(ruleFor('.quickforge-tool-header > .quickforge-tool-actions').body).toMatch(/flex:\s*0 0 auto/)

    expect(ruleFor('.quickforge-tool-header > .quickforge-local-tool').body).toMatch(/flex:\s*1 1 auto/)

    expect(ruleFor('.quickforge-local-tool-shell > .quickforge-tool-panel').body).toMatch(/display:\s*none/)
    expect(ruleFor('.quickforge-local-tool-shell:has(> .quickforge-tool-header > .quickforge-local-tool[open]) > .quickforge-tool-panel').body).toMatch(/display:\s*block/)
    expect(renderer).toContain('quickforge-tool-header')
    expect(renderer).toContain('quickforge-tool-panel')
  })

  it('preserves ordinary title flex sizing and label ellipsis', () => {
    expect(css).toMatch(/\.quickforge-tool-title\s*\{[^}]*flex:\s*0 1 auto/s)

    const label = ruleFor('.quickforge-tool-label').body
    expect(label).toMatch(/min-width:\s*0/)
    expect(css).toMatch(/\.quickforge-tool-label\s*\{[^}]*flex:\s*0 1 auto/s)
    expect(label).toMatch(/overflow:\s*hidden/)
    expect(label).toMatch(/text-overflow:\s*ellipsis/)
    expect(label).toMatch(/white-space:\s*nowrap/)
  })
})
