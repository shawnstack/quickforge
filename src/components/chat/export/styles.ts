import markdown from '@/styles/markdown.css?raw'
import highlight from '@/styles/highlight.css?raw'
import math from '@/styles/chat/math.css?raw'
import cards from 'simple-intelligent-ui/styles.css?raw'
import cardTheme from '../inline-cards/inline-cards.css?raw'
import layout from './transcript.css?raw'
import katex from 'katex/dist/katex.min.css?raw'

const fonts = import.meta.glob<string>('/node_modules/katex/dist/fonts/*.woff2', { query: '?inline', import: 'default', eager: true })

function mathStyles() {
  const css = katex.replace(/src:url\(fonts\/(KaTeX_[\w-]+\.woff2)\)[^}]+/g, (_, name) => {
    const file = fonts[`/node_modules/katex/dist/fonts/${name}`]
    if (!file?.startsWith('data:')) throw new Error('Missing math font')
    return `src:url("${file}") format("woff2")`
  })
  if (!css.includes('data:font/woff2') || /url\(fonts/.test(css)) throw new Error('Incomplete math fonts')
  return css
}

export function exportStyles(withMath: boolean, withCards: boolean) {
  const theme = getComputedStyle(document.documentElement)
  const tokens = ['background', 'foreground', 'card', 'muted', 'muted-foreground', 'accent', 'primary', 'primary-foreground', 'border', 'success', 'warning', 'destructive', 'info', 'quickforge-message-font-size', 'quickforge-message-line-height', 'quickforge-chat-content-max-width']
  const values = tokens.map(key => {
    const value = theme.getPropertyValue(`--${key}`).trim()
    return value && /^[\w#%.(), +/-]+$/.test(value) && !/url|image|var\(/i.test(value) ? `--${key}:${value};` : ''
  }).join('')
  return [markdown, highlight, math, withMath ? mathStyles() : '', withCards ? cards + cardTheme : '', layout, `:root{${values}}`].join('\n')
}
