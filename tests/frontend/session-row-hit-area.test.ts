import { describe, expect, it } from 'vitest'
import { sidebarModule } from './helpers/sidebar-module'

const interactionsSource = sidebarModule.useSidebarInteractions
const rowSource = sidebarModule.sessionRow

describe('ChatSidebar session row hit area', () => {
  it('binds session loading to the whole row container in all four session lists', () => {
    expect(interactionsSource).toContain('loading: loadingSessionId === session.id')
    expect(interactionsSource).toContain('onHoverTipEnter: showSessionHoverTip')
    expect(interactionsSource).toContain('onHoverTipHide: hideSessionHoverTip')
    expect(interactionsSource).toContain('onRowMouseLeave: handleSessionRowMouseLeave')

    const containerStart = rowSource.indexOf('onMouseEnter={(event) => onHoverTipEnter')
    const overlayStart = rowSource.indexOf('className={cn(actionOverlayClass')
    expect(containerStart).toBeGreaterThan(-1)
    expect(overlayStart).toBeGreaterThan(containerStart)
    const rowContainerSource = rowSource.slice(containerStart, overlayStart)
    expect(rowContainerSource).toContain('onMouseEnter={(event) => onHoverTipEnter(event, session.id)}')
    expect(rowContainerSource).toContain('onClickCapture={() => onHoverTipHide(session.id)}')
    expect(rowContainerSource).toContain('onMouseLeave={() => onRowMouseLeave(session.id, deleting)}')
    expect(rowContainerSource).toContain('onClick={() => onLoadSession(session.id)}')
  })

  it('keeps the inner title elements click-free so taps bubble to the row', () => {
    const interactiveStart = rowSource.indexOf("variant === 'pinned' ? (")
    const overlayStart = rowSource.indexOf('className={cn(actionOverlayClass')
    expect(interactiveStart).toBeGreaterThan(-1)
    expect(overlayStart).toBeGreaterThan(interactiveStart)
    const innerSource = rowSource.slice(interactiveStart, overlayStart)
    expect(innerSource).toContain('aria-busy={loading}')
    expect(innerSource).not.toContain('onClick')

    const pinnedBranch = innerSource.slice(0, innerSource.indexOf(') : ('))
    expect(pinnedBranch).toContain('role="button"')
    expect(pinnedBranch).toContain('tabIndex={0}')
    expect(pinnedBranch).toContain('onKeyDown={(event) => {')
    expect(pinnedBranch).toContain('onLoadSession(session.id)')
  })

  it('stops every overlay action click from bubbling into the row loader', () => {
    const pinHandler = interactionsSource.match(
      /const toggleSessionPinFromActions = \(event: React\.MouseEvent<HTMLButtonElement>, sessionId: string\) => \{[\s\S]*?\n {2}\}/,
    )?.[0]
    expect(pinHandler).toContain('event.stopPropagation()')
    expect(pinHandler).toContain('onTogglePinSession(sessionId)')

    const requestDeleteHandler = interactionsSource.match(
      /const requestDeleteSession = \(event: React\.MouseEvent<HTMLButtonElement>, sessionId: string\) => \{[\s\S]*?\n {2}\}/,
    )?.[0]
    expect(requestDeleteHandler).toContain('event.stopPropagation()')

    const confirmDeleteHandler = interactionsSource.match(
      /const confirmDeleteSession = \(event: React\.MouseEvent<HTMLButtonElement>, sessionId: string\) => \{[\s\S]*?\n {2}\}/,
    )?.[0]
    expect(confirmDeleteHandler).toContain('event.stopPropagation()')

    const overlaySource = rowSource.slice(rowSource.indexOf('className={cn(actionOverlayClass'))
    expect(overlaySource).toContain('onConfirmDelete(event, session.id)')
    expect(overlaySource).toContain('onTogglePin(event, session.id)')
    expect(overlaySource).toContain('onRequestDelete(event, session.id)')
    expect(interactionsSource).toContain('onTogglePin: toggleSessionPinFromActions')
    expect(interactionsSource).toContain('onRequestDelete: requestDeleteSession')
    expect(interactionsSource).toContain('onConfirmDelete: confirmDeleteSession')
  })

  it('needs no drag-suppression guard: session rows are outside every sortable context', () => {
    expect(sidebarModule.chatSidebar).not.toContain('suppressSessionRowClickRef')
    expect(interactionsSource).not.toContain('suppressSessionRowClickRef')
    expect(rowSource).not.toContain('suppressSessionRowClickRef')
  })
})
