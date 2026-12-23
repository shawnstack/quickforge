/* eslint-disable react-refresh/only-export-components -- static HTML serializer, never mounted by React */
import { Fragment, isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Bot, UserRound } from 'lucide-react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { CardElement } from 'simple-intelligent-ui'
import { CardView, DEFAULT_CARD_MESSAGES, ZH_CARD_MESSAGES } from 'simple-intelligent-ui/react'
import { getAppLanguage, t } from '@/lib/i18n'
import { parseSafeInlineCardReply } from '@/lib/inline-cards-parser'
import { stripNextIntentsTrailer } from '@/lib/next-intents-parser'
import { preprocessLatexDelimiters, rehypeQfMath } from '@/lib/chat-math'
import { highlightCode, HIGHLIGHT_TOKEN_CLASSES } from '@/lib/code-highlight'
import { KatexMath } from '../surface/KatexMath'
import type { ExportPart, ExportRow } from './history'

const markdownParts = {
  'qf-math': KatexMath,
  a: ({ children }) => <span>{children}</span>,
  img: ({ alt, src }) => <img alt={alt ?? ''} src={src || undefined} loading="lazy" />,
  table: ({ children }) => <div className="table-scroll"><table>{children}</table></div>,
  pre: ({ children }) => {
    if (!isValidElement<{ className?: string; children?: ReactNode }>(children)) return <pre>{children}</pre>
    const language = children.props.className?.match(/language-([\w#+.-]+)/)?.[1] ?? 'text'
    const source = String(children.props.children ?? '').replace(/\n$/, '')
    return <pre><code className={`language-${language}`}>{highlightCode(source, language, { cache: false }).map((s, i) =>
      s.token === 'plain' ? s.text : <span className={HIGHLIGHT_TOKEN_CLASSES[s.token]} key={i}>{s.text}</span>,
    )}</code></pre>
  },
} as Components

function Markdown({ text }: { text: string }) {
  const { content, tokens } = preprocessLatexDelimiters(text, false)
  return <div className="qf-markdown-block"><ReactMarkdown
    components={markdownParts} remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeQfMath, { tokens }]]}
    urlTransform={(value, key) => key === 'src' && raster.test(value) ? value : ''}
  >{content}</ReactMarkdown></div>
}

function staticElements(elements: CardElement[]): CardElement[] {
  return elements.flatMap<CardElement>(item => {
    switch (item.tag) {
      case 'tabs': return item.tabs.map(tab => ({ tag: 'collapsible_panel', header: { title: tab.label }, elements: tab.elements, expanded: true }))
      case 'steps': return item.steps.map(step => ({ tag: 'collapsible_panel', header: { title: step.title }, elements: step.elements, expanded: true }))
      case 'flashcards': return item.cards.map(card => ({ tag: 'collapsible_panel', header: { title: card.front }, elements: [{ tag: 'markdown', content: card.back }] }))
      case 'carousel': return item.slides.map(slide => ({ ...item, slides: [slide] }))
      case 'form': return { ...item, paged: false, elements: staticElements(item.elements) }
      case 'column_set': return { ...item, columns: item.columns.map(c => ({ ...c, elements: staticElements(c.elements) })) }
      case 'interactive_container': case 'collapsible_panel': return { ...item, elements: staticElements(item.elements) }
      case 'input': return { ...item, default_value: undefined }
      default: return item
    }
  })
}

function AssistantText({ text }: { text: string }) {
  const reply = parseSafeInlineCardReply(text)
  return <>{reply.segments.map((segment, index) => {
    if (segment.type === 'text') return <Markdown key={index} text={segment.text} />
    const card = { ...segment.card, body: { elements: staticElements(segment.card.body.elements) } }
    return <div className="qf-inline-card-host" key={index}>
      <CardView card={card} readOnly messages={getAppLanguage() === 'zh' ? ZH_CARD_MESSAGES : DEFAULT_CARD_MESSAGES}
        renderMarkdown={({ text, inline, className }) => inline ? <span className={className}>{text}</span> : <div className="hc-md"><Markdown text={text} /></div>} />
    </div>
  })}{reply.issues.length || reply.pending ? <small className="missing">{t('exportCardWarning')}</small> : null}</>
}

function Tool({ name, timestamp, status }: { name?: string; timestamp?: number; status: string }) {
  return <details className="tool"><summary>{name} · {status}</summary><Time value={timestamp} /> {t('exportToolPrivacy')}</details>
}

function Time({ value }: { value?: number }) {
  if (!Number.isFinite(value)) return null
  const date = new Date(value!)
  return Number.isNaN(date.valueOf()) ? null : <time dateTime={date.toISOString()}>{date.toLocaleString()}</time>
}

function partView(part: ExportPart, user: boolean, timestamp?: number) {
  switch (part.type) {
    case 'text': {
      const text = user ? part.text : stripNextIntentsTrailer(part.text)
      if (!text.trim()) return null
      return user ? <Markdown text={text} /> : <AssistantText text={text} />
    }
    case 'image': return <>
      <img loading="lazy" src={`data:${part.mimeType};base64,${part.data}`} alt={part.name ?? ''} />
      {part.preview && <small className="missing">{t('exportPreviewOnly')}</small>}
    </>
    case 'missing': return <div className="missing">{part.name} · {t('exportMediaUnavailable')}</div>
    case 'tool': return <Tool name={part.name} timestamp={timestamp} status={t('exportToolCall')} />
    case 'error': return <small className="missing">{t('errorLinePrefix')}</small>
    default: throw new Error('Unknown transcript part')
  }
}

export function renderRow(row: ExportRow) {
  if (row.role === 'skip') return ''
  if (row.role === 'compaction') return renderToStaticMarkup(<p className="missing">{t('exportCompaction')}</p>)
  if (row.role === 'background' || row.role === 'toolResult') {
    return renderToStaticMarkup(<Tool timestamp={row.timestamp} name={row.name} status={row.role === 'background' ? t('exportBackground') : row.failed ? t('exportToolFailed') : t('exportToolDone')} />)
  }
  if ((row.role !== 'assistant' && row.role !== 'user') || !Array.isArray(row.parts)) throw new Error('Invalid transcript row')
  const user = row.role === 'user'
  const Avatar = user ? UserRound : Bot
  const parts = row.parts.map(part => partView(part, user, row.timestamp)).filter(Boolean)
  if (!parts.length) return ''
  return renderToStaticMarkup(<article className={`qf-${row.role}-message`}>
    <header><Avatar size={26} />{user ? t('exportUser') : 'QuickForge'}<Time value={row.timestamp} /></header>
    <div className={user ? 'user-message-container' : undefined}>{parts.map((part, i) => <Fragment key={i}>{part}</Fragment>)}</div>
  </article>, { identifierPrefix: `msg${row.seq}-` })
}

const raster = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,[a-z\d+/]+={0,2}$/i

/** Work only on inert template contents, never mount chat components into the application. */
export async function freezeMarkup(markup: string) {
  const template = document.createElement('template')
  template.innerHTML = markup
  const root = template.content
  root.querySelectorAll('script,style,link,meta,base,iframe,frame,object,embed,video,audio,source,track,canvas,template,foreignObject,image,use,animate,animateMotion,animateTransform,set').forEach(el => el.remove())
  root.querySelectorAll('.disclosure').forEach(el => {
    const button = el.querySelector(':scope > .disclosure-row')
    const body = el.querySelector(':scope > .expand')
    if (!button || !body) return
    const details = template.ownerDocument.createElement('details')
    const summary = template.ownerDocument.createElement('summary')
    details.className = el.className
    details.open = button.getAttribute('aria-expanded') === 'true'
    summary.className = button.className
    summary.append(...button.childNodes)
    details.append(summary, ...body.childNodes)
    el.replaceWith(details)
  })
  root.querySelectorAll('a,form').forEach(el => el.replaceWith(...el.childNodes))
  root.querySelectorAll('button,input,select,textarea').forEach(el => el.setAttribute('disabled', ''))
  for (const el of root.querySelectorAll('img')) {
    const src = el.getAttribute('src') ?? ''
    try {
      if (!raster.test(src)) throw new Error('Unsupported image')
      const image = new Image()
      image.src = src
      await image.decode()
    } catch {
      const missing = template.ownerDocument.createElement('span')
      missing.className = 'missing'
      missing.textContent = `${el.alt ?? ''} [${t('exportMediaUnavailable')}]`
      el.replaceWith(missing)
    }
  }
  for (const el of root.querySelectorAll('*')) {
    for (const attr of Array.from(el.attributes)) {
      const key = attr.name.toLowerCase()
      if (key === 'src' && el.localName === 'img') continue
      if (key === 'data-count' && /^\d+$/.test(attr.value)) continue
      if (/^(?:on|data-|href|src|xlink:|action|form|target|ping|poster|background|autofocus|contenteditable|tabindex|name|value|download)/.test(key)
        || (key === 'style' || key === 'fill' || key === 'stroke') && /url\s*\(|image-set|@import|\\/i.test(attr.value)) el.removeAttribute(attr.name)
    }
  }
  return { html: template.innerHTML, warnings: root.querySelectorAll('.missing,.katex-error').length, math: !!root.querySelector('.katex'), cards: !!root.querySelector('.hc'), visible: root.querySelectorAll('article').length }
}
