import { memo, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import { MarkdownBlock } from './Markdown'
import { emitReadingIntent } from '../scroll-sync'

type ThinkingBlockProps = {
  content: string
  isStreaming?: boolean
}

export function ThinkingBlock({ content, isStreaming = false }: ThinkingBlockProps) {
  const [isExpanded, setIsExpanded] = useState(false)

  return (
    <div className="qf-thinking-block thinking-block">
      <button
        type="button"
        className="thinking-header flex cursor-pointer select-none items-center gap-2 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
        aria-expanded={isExpanded}
        onPointerDown={(event) => {
          setIsExpanded((expanded) => !expanded)
          emitReadingIntent(event.currentTarget)
        }}
        onClick={(event) => {
          if (event.detail > 0) return
          setIsExpanded((expanded) => !expanded)
          emitReadingIntent(event.currentTarget)
        }}
      >
        <ChevronRight className={cn('inline-block size-4 transition-transform', isExpanded && 'rotate-90')} />
        <span
          data-quickforge-thinking-streaming={isStreaming ? 'true' : undefined}
          className={
            isStreaming
              ? 'animate-shimmer bg-gradient-to-r from-muted-foreground via-foreground to-muted-foreground bg-[length:200%_100%] bg-clip-text text-transparent'
              : ''
          }
        >
          {t('thinkingBlockLabel')}
        </span>
      </button>
      {isExpanded ? <MarkdownBlock content={content} isThinking finalized={!isStreaming} /> : null}
    </div>
  )
}

export const MemoThinkingBlock = memo(ThinkingBlock)
