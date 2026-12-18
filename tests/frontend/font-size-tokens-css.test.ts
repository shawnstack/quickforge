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
const composerCss = readStyle('chat/composer.css')
const emptyStateCss = readStyle('chat/empty-state.css')

/** Every `font-size:` value declared in a stylesheet, excluding comments. */
function fontSizes(css: string): string[] {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/font-size\s*:\s*([^;]+);/g)].map((match) => match[1].trim())
}

const COMPOSER_FONT_SIZE_TOKEN = 'var(--quickforge-fs-composer)'

describe('font size token contract', () => {
  it('defines the interface font scale on :root as rem ratios of the interface font size', () => {
    const tokens = [...foundationCss.matchAll(/(--quickforge-fs-[a-z0-9]+):\s*([^;]+);/g)].map((match) => [match[1], match[2]] as const)

    expect(tokens.map(([name]) => name)).toEqual([
      '--quickforge-fs-2xs',
      '--quickforge-fs-xs',
      '--quickforge-fs-sm',
      '--quickforge-fs-md',
      '--quickforge-fs-base',
      '--quickforge-fs-lg',
      '--quickforge-fs-xl',
      '--quickforge-fs-2xl',
      '--quickforge-fs-3xl',
      '--quickforge-fs-4xl',
      '--quickforge-fs-composer',
    ])
    for (const [, value] of tokens) expect(value, value).toMatch(/^\d*\.?\d+rem$/)
    expect(tokens.find(([name]) => name === '--quickforge-fs-composer')?.[1]).toBe('0.95rem')

    const rootBlock = foundationCss.slice(0, foundationCss.indexOf('}', foundationCss.indexOf('--quickforge-fs-2xs')))
    expect(rootBlock).toMatch(/:root\s*\{[^{}]*$/)
  })

  it('scales the interface font monotonically', () => {
    const toRem = (name: string) => Number(foundationCss.match(new RegExp(`${name}:\\s*([\\d.]+)rem;`))?.[1])
    const scale = ['--quickforge-fs-2xs', '--quickforge-fs-xs', '--quickforge-fs-sm', '--quickforge-fs-md', '--quickforge-fs-base', '--quickforge-fs-lg', '--quickforge-fs-xl', '--quickforge-fs-2xl', '--quickforge-fs-3xl', '--quickforge-fs-4xl']
      .map(toRem)

    expect(scale.every(Number.isFinite)).toBe(true)
    expect(scale).toEqual([...scale].sort((a, b) => a - b))
    expect(new Set(scale).size).toBe(scale.length)
  })
})

describe('composer font size contract', () => {
  it('sizes the composer textarea and its placeholder from the shared token in both the conversation and the empty state', () => {
    expect(ruleBody(composerCss, '.quickforge-composer textarea')).toContain(`font-size: ${COMPOSER_FONT_SIZE_TOKEN};`)
    expect(ruleBody(emptyStateCss, '.quickforge-chat-panel-empty-host .quickforge-composer textarea')).toContain(`font-size: ${COMPOSER_FONT_SIZE_TOKEN};`)
  })

  it('lets the placeholder inherit the textarea size instead of declaring its own', () => {
    const placeholderRule = ruleBody(composerCss, '.quickforge-composer textarea::placeholder')
    const emptyPlaceholderRule = ruleBody(emptyStateCss, '.quickforge-chat-panel-empty-host .quickforge-composer textarea::placeholder')

    expect(placeholderRule).toContain('color:')
    expect(placeholderRule).not.toContain('font-size')
    expect(emptyPlaceholderRule).toContain('color:')
    expect(emptyPlaceholderRule).not.toContain('font-size')
  })

  it('keeps every font size in composer.css on the token scale', () => {
    const sizes = fontSizes(composerCss)

    expect(sizes.length).toBeGreaterThan(0)
    for (const size of sizes) expect(size, size).toMatch(/^var\(--quickforge-fs-[a-z0-9]+\)$/)
    expect(sizes).toContain(COMPOSER_FONT_SIZE_TOKEN)
  })

  it('resolves the composer token to a ratio of the interface font size rather than the message font size', () => {
    const composerRule = ruleBody(composerCss, '.quickforge-composer textarea')

    expect(composerRule).not.toContain('--quickforge-message-font-size')
    expect(foundationCss).not.toMatch(/--quickforge-fs-[a-z0-9]+:\s*[^;]*--quickforge-message-font-size/)
  })
})
