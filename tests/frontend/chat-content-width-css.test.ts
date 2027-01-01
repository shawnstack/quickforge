import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const readStyle = (file: string) => readFileSync(new URL(`../../src/styles/${file}`, import.meta.url), 'utf8')

/** Body of the first rule whose selector starts a line, so longer selectors containing it are skipped. */
function ruleBody(css: string, selector: string): string {
  const start = css.indexOf(`\n${selector} {`)
  if (start < 0) return ''
  return css.slice(start, css.indexOf('}', start))
}

const foundationCss = readStyle('foundation.css')
const emptyStateCss = readStyle('chat/empty-state.css')
const composerCss = readStyle('chat/composer.css')
const messagesCss = readStyle('chat/messages.css')

const STANDARD_EMPTY_STATE_WIDTH = 'width: min(var(--quickforge-chat-empty-state-max-width), calc(100% - 2rem));'
const PINNED_EMPTY_STATE_SELECTORS = [
  '.quickforge-empty-chat-hero',
  '.quickforge-chat-panel-empty-host .quickforge-composer-dock',
  '.quickforge-empty-project-picker',
]

describe('chat content width CSS contract', () => {
  it('starts at the narrower wide width before settings load and honors a standard selection', () => {
    expect(ruleBody(foundationCss, '  :root')).toContain('--quickforge-chat-content-max-width: 72rem;')
    expect(foundationCss.match(/--quickforge-chat-content-max-width:/g)).toHaveLength(2)
    expect(ruleBody(foundationCss, '  html[data-chat-content-width="standard"]')).toContain('--quickforge-chat-content-max-width: 56rem;')
  })

  it('lets the conversation composer follow the content width setting', () => {
    expect(ruleBody(composerCss, '.quickforge-composer-shell')).toContain('max-width: var(--quickforge-chat-content-max-width) !important;')
  })

  it('pins the new-chat empty state to the standard width whatever the content width setting is', () => {
    expect(foundationCss.match(/--quickforge-chat-empty-state-max-width:\s*[^;]+;/g)).toEqual([
      '--quickforge-chat-empty-state-max-width: 56rem;',
    ])

    for (const selector of PINNED_EMPTY_STATE_SELECTORS) {
      expect(ruleBody(emptyStateCss, selector), selector).toContain(STANDARD_EMPTY_STATE_WIDTH)
    }
    expect(emptyStateCss).not.toContain('var(--quickforge-chat-content-max-width)')
    expect(emptyStateCss).toMatch(
      /@media \(max-width: 768px\) \{\s*\.quickforge-empty-chat-hero \{[^}]*width: min\(100% - 1\.5rem, var\(--quickforge-chat-empty-state-max-width\)\);\s*\}\s*\.quickforge-chat-panel-empty-host \.quickforge-composer-dock,\s*\.quickforge-empty-project-picker \{\s*width: min\(100% - 1\.5rem, var\(--quickforge-chat-empty-state-max-width\)\);/,
    )
  })

  it('lets the empty-state composer fill its pinned dock instead of the content-width bound shell', () => {
    const shell = ruleBody(emptyStateCss, '.quickforge-chat-panel-empty-host .quickforge-composer-shell')
    expect(shell).toContain('width: 100% !important;')
    expect(shell).toContain('max-width: none !important;')
  })

  it('lets the conversation column yield to the pinned summary panel through a data attribute', () => {
    const reserveSelector = '.qf-chat-panel[data-pinned-summary-reserve] > .qf-scroll-container'
    expect(messagesCss).toContain(`${reserveSelector},`)
    expect(messagesCss).toContain('--quickforge-chat-column-shift: calc(var(--quickforge-pinned-summary-content-inset, 0px) / 2);')
    expect(messagesCss).toContain('padding-right: calc(var(--quickforge-chat-column-shift) * 2);')
    expect(messagesCss).not.toContain('var(--quickforge-pinned-summary-content-inset, 0px) * 2)')
    expect(messagesCss).toContain('.qf-chat-panel[data-pinned-summary-reserve] > .shrink-0:has(> .quickforge-composer-stack)')
    expect(messagesCss).toContain('transition: padding-right var(--quickforge-dur-slow) var(--quickforge-ease-out);')
    expect(messagesCss).toMatch(/@media \(max-width: 767px\) \{\s*\.qf-chat-panel\[data-pinned-summary-reserve\] > \.qf-scroll-container,[\s\S]*?padding-right: 0;/)
    expect(messagesCss).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.qf-chat-panel > \.qf-scroll-container,[\s\S]*?transition: none;/)
  })

  it('recentres the empty-state hero, project picker and composer dock when the column yields', () => {
    const recentreBlock = emptyStateCss.slice(
      emptyStateCss.indexOf('.qf-chat-panel[data-pinned-summary-reserve] .quickforge-empty-chat-hero,'),
      emptyStateCss.indexOf('}', emptyStateCss.indexOf('.qf-chat-panel[data-pinned-summary-reserve] .quickforge-empty-chat-hero,')),
    )
    expect(recentreBlock).toContain('.qf-chat-panel[data-pinned-summary-reserve] .quickforge-empty-project-picker,')
    expect(recentreBlock).toContain('.qf-chat-panel[data-pinned-summary-reserve] .quickforge-chat-panel-empty-host .quickforge-composer-dock')
    expect(recentreBlock).toContain('left: calc(50% - var(--quickforge-chat-column-shift, 0px));')
    expect(ruleBody(emptyStateCss, '.quickforge-empty-chat-hero')).toContain('transition: left var(--quickforge-dur-slow) var(--quickforge-ease-out);')
  })

  it('shifts the empty state by exactly the same distance as the message column', () => {
    const shiftDefinition = messagesCss.match(/--quickforge-chat-column-shift:\s*calc\(([^;]+)\);/)?.[1]
    expect(shiftDefinition).toBe('var(--quickforge-pinned-summary-content-inset, 0px) / 2')
    expect(messagesCss).toContain('padding-right: calc(var(--quickforge-chat-column-shift) * 2);')
    expect(emptyStateCss).toContain('left: calc(50% - var(--quickforge-chat-column-shift, 0px));')
    expect(emptyStateCss).not.toContain('--quickforge-pinned-summary-content-inset')
  })

  it('keeps the mobile empty-state project picker under the hero and preserves safe-area padding on the composer', () => {
    const mobileCss = readStyle('mobile.css')
    const emptyHost = ruleBody(mobileCss, '  .quickforge-chat-panel-empty-host')
    const dock = ruleBody(mobileCss, '  .quickforge-chat-panel-empty-host .quickforge-composer-dock')
    const picker = ruleBody(mobileCss, '  .quickforge-empty-project-picker')
    const trigger = ruleBody(mobileCss, '  .quickforge-empty-project-picker .quickforge-empty-project-trigger')

    expect(emptyHost, 'auto margin splits composer and picker to the two ends').not.toContain('margin-bottom: auto')
    expect(trigger, 'fixed row height leaves dead space above the pill').toContain('min-height: 0;')
    expect(dock).toContain('padding: 0 14px max(22px, calc(14px + var(--qf-safe-bottom))) !important;')
    expect(picker).toContain('position: static !important;')
    expect(picker).not.toContain('margin-top: auto')
  })
})
