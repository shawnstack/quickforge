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

const STANDARD_EMPTY_STATE_WIDTH = 'width: min(var(--quickforge-chat-empty-state-max-width), calc(100% - 2rem));'
const PINNED_EMPTY_STATE_SELECTORS = [
  '.quickforge-empty-chat-hero',
  '.quickforge-chat-panel-empty-host .quickforge-composer-dock',
  '.quickforge-empty-project-picker',
]

describe('chat content width CSS contract', () => {
  it('defines the standard column once and only widens the conversation column in wide mode', () => {
    expect(foundationCss.match(/--quickforge-chat-content-max-width:\s*[^;]+;/g)).toEqual([
      '--quickforge-chat-content-max-width: 56rem;',
      '--quickforge-chat-content-max-width: 88rem;',
    ])
    expect(foundationCss).toMatch(/html\[data-chat-content-width="wide"\]\s*\{\s*--quickforge-chat-content-max-width: 88rem;\s*\}/)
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
})
