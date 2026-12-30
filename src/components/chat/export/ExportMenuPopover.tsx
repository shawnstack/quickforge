import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, Download, FileText, Loader2, MessageSquareText } from 'lucide-react'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'

function positionPopover(trigger: HTMLElement, menu: HTMLElement, align: 'start' | 'end', margin = 6) {
  const rect = trigger.getBoundingClientRect()
  const viewportWidth = window.innerWidth || document.documentElement.clientWidth
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight
  const width = menu.offsetWidth
  const height = menu.offsetHeight
  const preferredLeft = align === 'start' ? rect.left : rect.right - width
  const left = Math.min(Math.max(preferredLeft, 8), Math.max(8, viewportWidth - width - 8))
  let top = rect.bottom + margin
  let flipped = false
  if (top + height > viewportHeight - 8 && rect.top - margin - height >= 8) {
    top = rect.top - margin - height
    flipped = true
  } else {
    top = Math.min(top, Math.max(8, viewportHeight - height - 8))
  }
  menu.style.left = `${Math.round(left)}px`
  menu.style.top = `${Math.round(top)}px`
  menu.style.transformOrigin = `${flipped ? 'bottom' : 'top'} ${align === 'start' ? 'left' : 'right'}`
}

type ExportOptionsPopoverProps = {
  open: boolean
  anchorRef: RefObject<HTMLElement | null>
  align?: 'start' | 'end'
  ariaLabel: string
  onClose: () => void
  onSelect: (includeQuestions: boolean) => void
}

/** 轻量导出范围选择浮层（提问与回答 / 仅回答），用于消息底部与侧边聊天顶栏的导出图标。 */
export function ExportOptionsPopover({
  open,
  anchorRef,
  align = 'start',
  ariaLabel,
  onClose,
  onSelect,
}: ExportOptionsPopoverProps) {
  const menuRef = useRef<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    if (!open || !anchorRef.current || !menuRef.current) return
    positionPopover(anchorRef.current, menuRef.current, align)
  }, [open, anchorRef, align])

  useEffect(() => {
    if (!open) return undefined
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (menuRef.current?.contains(target) || anchorRef.current?.contains(target)) return
      onClose()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onClose()
      anchorRef.current?.focus()
    }
    const handleViewportChange = () => onClose()

    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('scroll', handleViewportChange, true)
    window.addEventListener('resize', handleViewportChange)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('scroll', handleViewportChange, true)
      window.removeEventListener('resize', handleViewportChange)
    }
  }, [open, anchorRef, onClose])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={ariaLabel}
      className="quickforge-menu-in fixed z-50 min-w-[168px] overflow-hidden rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-quickforge"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        role="menuitem"
        data-quickforge-export-mode="with-questions"
        className="flex h-8 w-full items-center gap-2 whitespace-nowrap rounded-lg px-2.5 text-left text-[13px] text-popover-foreground transition-colors hover:bg-muted"
        onClick={() => {
          onClose()
          onSelect(true)
        }}
      >
        <MessageSquareText className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.9} />
        <span>{t('exportWithQuestions')}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        data-quickforge-export-mode="answers-only"
        className="flex h-8 w-full items-center gap-2 whitespace-nowrap rounded-lg px-2.5 text-left text-[13px] text-popover-foreground transition-colors hover:bg-muted"
        onClick={() => {
          onClose()
          onSelect(false)
        }}
      >
        <FileText className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.9} />
        <span>{t('exportAnswersOnly')}</span>
      </button>
    </div>,
    document.body,
  )
}

/** 菜单/底部抽屉内的「导出离线 HTML」折叠行，点击原地展开「导出提问与回答 / 仅导出回答」。 */
export function ExportMenuAccordionItem({
  exporting = false,
  mobile = false,
  onSelect,
}: {
  exporting?: boolean
  mobile?: boolean
  onSelect: (includeQuestions: boolean) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const triggerClass = mobile
    ? 'quickforge-mobile-sheet-action flex min-h-12 w-full items-center gap-3 px-3.5 text-left text-sm font-medium text-foreground disabled:opacity-40'
    : 'flex h-10 w-full items-center gap-2 whitespace-nowrap rounded-md px-2 text-left text-sm transition-colors hover:bg-muted disabled:opacity-40'
  const iconClass = mobile ? 'size-[18px] shrink-0 text-muted-foreground' : 'size-[18px] shrink-0'

  return (
    <div>
      <button
        type="button"
        role="menuitem"
        data-quickforge-action="export-html"
        aria-expanded={expanded}
        className={triggerClass}
        onClick={() => setExpanded((value) => !value)}
        disabled={exporting}
      >
        {exporting ? <Loader2 className={cn(iconClass, 'animate-spin')} /> : <Download className={iconClass} />}
        <span className="min-w-0 flex-1 truncate">{exporting ? t('exportBusy') : t('exportHtml')}</span>
        <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out)', expanded && 'rotate-90')} />
      </button>
      {expanded && !exporting ? (
        <ExportMenuSubOptions
          mobile={mobile}
          disabled={exporting}
          onSelect={(includeQuestions) => {
            setExpanded(false)
            onSelect(includeQuestions)
          }}
        />
      ) : null}
    </div>
  )
}
function ExportMenuSubOptions({
  disabled,
  mobile = false,
  onSelect,
}: {
  disabled?: boolean
  mobile?: boolean
  onSelect: (includeQuestions: boolean) => void
}) {
  const itemClass = mobile
    ? 'quickforge-mobile-sheet-action flex min-h-11 w-full items-center gap-3 pl-9 pr-3.5 text-left text-sm text-foreground disabled:opacity-40'
    : 'flex h-9 w-full items-center gap-2 whitespace-nowrap rounded-md pl-7 pr-2 text-left text-[13px] text-foreground transition-colors hover:bg-muted disabled:opacity-40'
  return (
    <div className={cn('flex flex-col', mobile ? 'gap-1' : 'gap-0.5 py-0.5')}>
      <button
        type="button"
        role="menuitem"
        data-quickforge-export-mode="with-questions"
        className={itemClass}
        disabled={disabled}
        onClick={() => onSelect(true)}
      >
        <MessageSquareText className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.9} />
        <span>{t('exportWithQuestions')}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        data-quickforge-export-mode="answers-only"
        className={itemClass}
        disabled={disabled}
        onClick={() => onSelect(false)}
      >
        <FileText className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.9} />
        <span>{t('exportAnswersOnly')}</span>
      </button>
    </div>
  )
}
