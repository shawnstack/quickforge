/* eslint-disable react-refresh/only-export-components -- exports the KatexMath component plus the cache-reset helper covered by tests. */
import { memo } from 'react'
import katex from 'katex'
import type { KatexOptions } from 'katex'
import { ContentCache, memoizeContent } from '@/lib/render-cache'
import 'katex/dist/katex.min.css'

type KatexMathProps = {
  latex: string
  display?: boolean
}

const renderOptions = (display: boolean): KatexOptions => ({
  throwOnError: false,
  displayMode: display,
  output: 'html',
})

const katexHtmlCache = new ContentCache<string>(400, 4 * 1024 * 1024)

function renderKatexHtml(latex: string, display: boolean): string {
  return memoizeContent(katexHtmlCache, [display ? '1' : '0', latex], () => katex.renderToString(latex, renderOptions(display)))
}

/** 清空 KaTeX 输出缓存（测试隔离与内存回收）。 */
export function clearKatexHtmlCache(): void {
  katexHtmlCache.clear()
}

/**
 * Renders the `qf-math` hast elements produced by `rehypeQfMath`
 * (src/lib/chat-math.ts) with KaTeX. `throwOnError: false` turns parse
 * errors into a visible `katex-error` span; an unexpected throw falls back
 * to the raw LaTeX in red monospace instead of crashing the message list.
 * Display math is wrapped in a `my-4` block, matching the legacy renderer;
 * the block also carries `quickforge-katex-scroll` so wide formulas scroll
 * inside their own row (hidden scrollbar, touch-friendly) instead of
 * stretching the chat column and surfacing a bottom scrollbar (H5).
 */
export const KatexMath = memo(function KatexMath({ latex, display = false }: KatexMathProps) {
  let html: string
  try {
    html = renderKatexHtml(latex, display)
  } catch {
    return <span className="text-red-500 font-mono">{latex}</span>
  }
  if (display) {
    return <div className="quickforge-katex-scroll my-4" dangerouslySetInnerHTML={{ __html: html }} />
  }
  return <span dangerouslySetInnerHTML={{ __html: html }} />
})
