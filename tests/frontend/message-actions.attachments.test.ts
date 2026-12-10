import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decorateMessages } from '../../src/components/chat/panel-decoration/message-actions'
import {
  type FakeNode,
  buildMessagePanel,
  createFakeElement,
  createUserMessageElement,
  stubMessageActionsDomGlobals,
} from './helpers/message-actions-test-helpers'

vi.mock('@/lib/i18n', () => ({
  t: (key: string) => key,
}))

vi.mock('../../src/components/chat/chat-utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/components/chat/chat-utils')>()
  return { ...actual, replaceSvg: vi.fn() }
})

vi.mock('@/lib/input-clamp', () => ({
  decorateUserMessageInputClamp: vi.fn(),
}))

vi.mock('../../src/components/chat/panel-decoration/process-folding', () => ({
  decorateProcessBlocks: vi.fn(),
}))

vi.mock('../../src/components/chat/panel-decoration/local-file-path-links', () => ({
  decorateLocalFilePathLinks: vi.fn(),
}))

describe('text attachment tile decoration', () => {
  beforeEach(() => {
    stubMessageActionsDomGlobals()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function createUserMessageWithTiles(tileCount: number) {
    const { element } = createUserMessageElement()
    const tiles = Array.from({ length: tileCount }, () => {
      const tile = createFakeElement('div')
      tile.className = 'qf-attachment-tile'
      element.append(tile)
      return tile
    })
    return { element, tiles }
  }

  function decorateAttachmentPanel(element: FakeNode, message: Record<string, unknown>, onOpenLocalFilePath: ReturnType<typeof vi.fn>) {
    const { panel } = buildMessagePanel([element])
    decorateMessages({
      panel: panel as unknown as HTMLElement,
      getMessages: () => [message] as never,
      isStreaming: () => false,
      onCopyAnswer: vi.fn(),
      onRollbackFromMessage: vi.fn(),
      onRetryFromMessage: vi.fn(),
      onForkFromMessage: vi.fn(),
      disableFork: false,
      historyActionsDisabled: false,
      onOpenLocalFilePath,
    })
  }

  function clickTile(tile: FakeNode) {
    for (const listener of [...(tile.listeners.click ?? [])]) {
      listener({ stopPropagation: vi.fn() })
    }
  }

  it('binds the open handler to the matching tile with the path only in the hover title', () => {
    const onOpenLocalFilePath = vi.fn()
    const attachmentPath = 'C:\\Users\\demo\\.quickforge\\cache\\global\\tmp\\conversations\\s1\\pasted-content.txt'
    const { element, tiles } = createUserMessageWithTiles(1)

    decorateAttachmentPanel(element, {
      role: 'user-with-attachments',
      content: 'see attachment',
      attachments: [{ path: attachmentPath }],
    }, onOpenLocalFilePath)

    expect(element.querySelectorAll('.quickforge-text-attachment-path')).toHaveLength(0)
    expect(tiles[0].getAttribute('title')).toBe(`openAttachmentInFileManagerHint：${attachmentPath}`)

    clickTile(tiles[0])
    expect(onOpenLocalFilePath).toHaveBeenCalledTimes(1)
    expect(onOpenLocalFilePath).toHaveBeenCalledWith(attachmentPath)
  })

  it('is idempotent across repeated decoration cycles, keeps clicks working, and removes stale path rows', () => {
    const onOpenLocalFilePath = vi.fn()
    const attachmentPath = 'C:\\qf\\cache\\global\\tmp\\conversations\\s2\\pasted-content.txt'
    const { element, tiles } = createUserMessageWithTiles(1)
    const message = { role: 'user-with-attachments', content: '', attachments: [{ path: attachmentPath }] }
    const staleRow = createFakeElement('div')
    staleRow.className = 'quickforge-text-attachment-path'
    staleRow.textContent = attachmentPath
    element.append(staleRow)

    decorateAttachmentPanel(element, message, onOpenLocalFilePath)
    decorateAttachmentPanel(element, message, onOpenLocalFilePath)

    expect(element.querySelectorAll('.quickforge-text-attachment-path')).toHaveLength(0)

    clickTile(tiles[0])
    expect(onOpenLocalFilePath).toHaveBeenCalledTimes(1)
    clickTile(tiles[0])
    expect(onOpenLocalFilePath).toHaveBeenCalledTimes(2)
  })

  it('aligns multiple attachments to their own tiles and follows path changes', () => {
    const onOpenLocalFilePath = vi.fn()
    const { element, tiles } = createUserMessageWithTiles(2)
    const firstPath = 'C:\\tmp\\a.txt'
    const secondPath = 'C:\\tmp\\b.txt'

    decorateAttachmentPanel(element, {
      role: 'user-with-attachments',
      content: '',
      attachments: [{ path: firstPath }, { path: secondPath }],
    }, onOpenLocalFilePath)

    clickTile(tiles[0])
    expect(onOpenLocalFilePath).toHaveBeenLastCalledWith(firstPath)
    clickTile(tiles[1])
    expect(onOpenLocalFilePath).toHaveBeenLastCalledWith(secondPath)

    const changedPath = 'C:\\tmp\\c.txt'
    decorateAttachmentPanel(element, {
      role: 'user-with-attachments',
      content: '',
      attachments: [{ path: firstPath }, { path: changedPath }],
    }, onOpenLocalFilePath)

    clickTile(tiles[1])
    expect(onOpenLocalFilePath).toHaveBeenLastCalledWith(changedPath)
    expect(onOpenLocalFilePath).toHaveBeenCalledTimes(3)
    clickTile(tiles[0])
    expect(onOpenLocalFilePath).toHaveBeenLastCalledWith(firstPath)
    expect(onOpenLocalFilePath).toHaveBeenCalledTimes(4)
  })
})
