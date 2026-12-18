import { describe, expect, it } from 'vitest'
import { appTranslations } from '../../src/lib/i18n'
import { sidebarModule } from './helpers/sidebar-module'

const sidebarSource = sidebarModule.chatSidebar
const sectionsSource = [
  sidebarModule.pinnedSection,
  sidebarModule.projectsSection,
  sidebarModule.conversationsSection,
].join('\n')
const classesSource = sidebarModule.classes
const rowSource = sidebarModule.sessionRow

function countOccurrences(haystack: string, needle: string) {
  return haystack.split(needle).length - 1
}

describe('sidebar session action alignment', () => {
  it('resting rows render no pin affordance: pinned sessions live only in the pinned section', () => {
    expect(sidebarSource).not.toContain('pinnedSessionButtonClass')
    expect(countOccurrences(rowSource, '<span className="size-6 shrink-0" aria-hidden="true" />')).toBe(0)
  })

  it('hover pin keeps the size-6 slot and fades opacity smoothly', () => {
    const overlayIconButtonLine = classesSource.match(/export const overlayIconButtonClass = `([^`]+)`/)?.[1] ?? ''
    expect(overlayIconButtonLine).toContain('size-6')
    expect(overlayIconButtonLine).toContain('shrink-0')
    expect(overlayIconButtonLine).not.toContain('transition-opacity')
    expect(overlayIconButtonLine).not.toContain('transition-colors')
  })

  it('session time occupies a fixed right-aligned w-11 slot', () => {
    const timeClassLine = classesSource.match(/export const timeClass = '([^']+)'/)?.[1] ?? ''
    expect(timeClassLine).toContain('w-11')
    expect(timeClassLine).toContain('text-right')
  })

  it('overlay mirrors the resting cluster: right-2 anchor, session gap-2, project gap-px, compact size-6 archive button', () => {
    const overlayBaseLine = classesSource.match(/export const actionOverlayBaseClass = '([^']+)'/)?.[1] ?? ''
    expect(overlayBaseLine).toContain('right-2')
    expect(overlayBaseLine).not.toContain('right-1')
    expect(overlayBaseLine).not.toContain('gap-px')

    const overlayClassLine = classesSource.match(/export const actionOverlayClass = `\$\{actionOverlayBaseClass\} ([^`]+)`/)?.[1] ?? ''
    expect(overlayClassLine).toContain('gap-1')

    const sessionButtonClassLine = classesSource.match(/export const sessionButtonClass = '([^']+)'/)?.[1] ?? ''
    expect(sessionButtonClassLine).toContain('gap-1')
    expect(countOccurrences(rowSource, 'className="flex min-w-0 flex-1 items-center gap-1 text-left"')).toBe(1)
    expect(countOccurrences(rowSource, 'className="flex min-w-0 flex-1 items-center gap-2 text-left"')).toBe(0)

    const projectOverlayClassLine = classesSource.match(/export const projectActionOverlayClass = `\$\{actionOverlayBaseClass\} ([^`]+)`/)?.[1] ?? ''
    expect(projectOverlayClassLine).toContain('gap-px')

    const archiveClassLine = classesSource.match(/export const overlayArchiveButtonClass = `([^`]+)`/)?.[1] ?? ''
    expect(archiveClassLine).toContain('size-6')
    expect(archiveClassLine).not.toContain('w-11')
    expect(archiveClassLine).not.toContain('w-9')
    expect(countOccurrences(rowSource, 'className={overlayArchiveButtonClass}')).toBe(1)
  })

  it('running/unread status replaces time inside the fixed w-11 slot in every variant so hover geometry stays stable', () => {
    expect(rowSource).not.toContain('sessionStatusIndicator')
    expect(rowSource).not.toContain('completedSessionIds.has(session.id) ? null : (')
    expect(rowSource).toContain('const timeSlotContent = sessionTimeSlotContent(session, timeText, sessionTaskStatus, completedSessionIds)')
    const slotFn = rowSource.match(/function sessionTimeSlotContent\(([\s\S]*?)\n\}/)?.[1] ?? ''
    expect(slotFn).toContain('Loader2')
    expect(slotFn).toContain('animate-spin')
    expect(slotFn).toContain('bg-emerald-500')
    const loaderClass = slotFn.match(/<Loader2 className="([^"]+)"/)?.[1] ?? ''
    expect(loaderClass).toContain('inline-block')
    const unreadClass = slotFn.match(/<span className="([^"]+)" aria-label=\{t\('sessionUnread'\)\}/)?.[1] ?? ''
    expect(unreadClass).toContain('inline-block')
  })

  it('running/unread status labels are i18n keys with both languages instead of hardcoded Chinese', () => {
    expect(rowSource).toContain("aria-label={t('sessionRunning')}")
    expect(rowSource).toContain("aria-label={t('sessionUnread')}")
    expect(appTranslations.en.sessionRunning).toBe('Running')
    expect(appTranslations.zh.sessionRunning).toBe('运行中')
    expect(appTranslations.en.sessionUnread).toBe('Unread')
    expect(appTranslations.zh.sessionUnread).toBe('未读')
    const code = rowSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    expect(code.match(/[\u4e00-\u9fff]/g)).toBeNull()
  })

  it('pin icons are one size everywhere (size-3.5): list overlays pin, the pinned section unpins', () => {
    expect(countOccurrences(rowSource, '<Pin className="size-3.5" />')).toBe(1)
    expect(countOccurrences(rowSource, '<PinOff className="size-3.5" />')).toBe(1)
    expect(countOccurrences(rowSource, '<Pin className="size-3" />')).toBe(0)
  })

  it('pinned-section overlay unpins (PinOff + unpinSession); list overlays pin (pinSession)', () => {
    expect(countOccurrences(rowSource, "variant === 'pinned' ? t('unpinSession') : t('pinSession')")).toBe(1)
  })

  it('archive icons in session overlays are unified at size-3.5', () => {
    expect(countOccurrences(rowSource, '<Archive className="size-3.5" />')).toBe(1)
    expect(countOccurrences(rowSource, '<Archive className="size-4" />')).toBe(0)
  })

  it('keeps resting rows time-only and overlay order [pin|pinOff][archive] in every session row', () => {
    expect(countOccurrences(sectionsSource, 'formatSessionTime(session.pinnedAt)')).toBe(1)
    expect(countOccurrences(sectionsSource, "formatSessionTime(sessionSortMode === 'createdAt' ? session.createdAt : session.lastModified)")).toBe(3)

    const marqueeIndex = rowSource.indexOf('<SessionTitleMarquee')
    const timeIndex = rowSource.indexOf('!actionsSuppressed && sessionMetaHoverHiddenClass')
    expect(marqueeIndex).toBeGreaterThan(-1)
    expect(timeIndex).toBeGreaterThan(marqueeIndex)
    const restingSource = rowSource.slice(marqueeIndex, timeIndex)
    expect(restingSource).not.toContain('<Pin')

    const overlayStart = rowSource.indexOf('className={cn(actionOverlayClass')
    const overlayEnd = rowSource.indexOf('</div>', overlayStart)
    const overlaySource = rowSource.slice(overlayStart, overlayEnd)
    expect(overlaySource.indexOf('onTogglePin')).toBeLessThan(overlaySource.indexOf('onRequestDelete'))
  })
})
