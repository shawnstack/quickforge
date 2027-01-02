import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decorateMessages, decorateUserContextChips } from '../../src/components/chat/panel-decoration/message-actions'
import { parseSlashInvocationPrefix, planSlashChipText } from '../../src/components/chat/slash-invocation-chip'
import {
  type FakeNode,
  buildMessagePanel,
  createAssistantMessageHost,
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

function decorateSingleUserMessage(
  element: FakeNode,
  message: Record<string, unknown>,
  onCopyAnswer = vi.fn(),
  historyActionsDisabled = false,
) {
  const { panel, messageList } = buildMessagePanel([element])
  decorateMessages({
    panel: panel as unknown as HTMLElement,
    getMessages: () => [message] as never,
    isStreaming: () => false,
    onCopyAnswer,
    onRollbackFromMessage: vi.fn(),
    onRetryFromMessage: vi.fn(),
    onForkFromMessage: vi.fn(),
    disableFork: false,
    historyActionsDisabled,
  })
  return { panel, messageList }
}

describe('user message context chip decoration', () => {
  beforeEach(() => {
    stubMessageActionsDomGlobals()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('executes mixed DOM decoration with plugins before files, no history remove button, and idempotent replacement', () => {
    const { element, container } = createUserMessageElement()
    const message = {
      role: 'user',
      content: 'original body',
      details: {
        selectedCapabilities: [{ type: 'plugin', pluginName: 'documents', name: 'documents', label: 'Documents' }],
        contextReferences: [{ type: 'file', projectId: 'project-1', path: 'src/app.ts' }],
      },
    } as never

    decorateUserContextChips(element as unknown as HTMLElement, message)
    const row = container.querySelector('.quickforge-message-context-references')
    expect(row?.getAttribute('aria-label')).toBe('selectedPluginsAndFiles')
    expect(row?.children.map((child) => child.className)).toEqual([
      'quickforge-context-chip quickforge-capability-chip',
      'quickforge-context-chip quickforge-file-reference-chip',
    ])
    expect(row?.querySelector('.quickforge-context-chip-remove')).toBeNull()

    const firstChildren = [...(row?.children ?? [])]
    decorateUserContextChips(element as unknown as HTMLElement, message)
    const repeated = container.querySelector('.quickforge-message-context-references')
    expect(repeated).toBe(row)
    expect(repeated?.children).toHaveLength(2)
    expect(repeated?.children).not.toEqual(firstChildren)
  })

  it.each([
    ['plugin only', {
      selectedCapabilities: [{ type: 'plugin', pluginName: 'documents', name: 'documents', label: 'Documents' }],
    }, 'selectedCapabilities'],
    ['file only', {
      contextReferences: [{ type: 'file', projectId: 'project-1', path: 'src/app.ts' }],
    }, 'fileReferences'],
    ['mixed', {
      selectedCapabilities: [{ type: 'plugin', pluginName: 'documents', name: 'documents', label: 'Documents' }],
      contextReferences: [{ type: 'file', projectId: 'project-1', path: 'src/app.ts' }],
    }, 'selectedPluginsAndFiles'],
  ])('sets the %s aria label', (_name, details, label) => {
    const { element, container } = createUserMessageElement()
    decorateUserContextChips(element as unknown as HTMLElement, { role: 'user', content: 'body', details } as never)
    expect(container.querySelector('.quickforge-message-context-references')?.getAttribute('aria-label')).toBe(label)
  })

  it('removes the shared row when mixed history changes to empty', () => {
    const { element, container } = createUserMessageElement()
    decorateUserContextChips(element as unknown as HTMLElement, {
      role: 'user',
      content: 'body',
      details: {
        selectedCapabilities: [{ type: 'plugin', pluginName: 'documents', name: 'documents', label: 'Documents' }],
        contextReferences: [{ type: 'file', projectId: 'project-1', path: 'src/app.ts' }],
      },
    } as never)
    expect(container.querySelector('.quickforge-message-context-references')).not.toBeNull()

    decorateUserContextChips(element as unknown as HTMLElement, { role: 'user', content: 'body', details: {} } as never)
    expect(container.querySelector('.quickforge-message-context-references')).toBeNull()
  })

  it('copies the original user body after real decorateMessages adds context chips', async () => {
    const { element } = createUserMessageElement()
    const onCopyAnswer = vi.fn()
    decorateSingleUserMessage(element, {
      role: 'user-with-attachments',
      content: 'original body',
      details: {
        selectedCapabilities: [{ type: 'plugin', pluginName: 'documents', name: 'documents', label: 'Documents' }],
        contextReferences: [{ type: 'file', projectId: 'project-1', path: 'src/app.ts' }],
      },
    }, onCopyAnswer)

    const copyButton = element.querySelector('button[data-quickforge-action="copy"]')
    expect(copyButton).not.toBeNull()
    copyButton?.onclick?.({ stopPropagation() {} })
    await vi.waitFor(() => expect(onCopyAnswer).toHaveBeenCalledWith('original body'))
  })

  it('copies the rendered row text from a windowed message slice', async () => {
    const firstRow = createUserMessageElement().element
    const secondRow = createUserMessageElement().element
    const assistantRow = createAssistantMessageHost()
    const { panel } = buildMessagePanel([firstRow, secondRow, assistantRow])
    const windowMessages = [
      { role: 'user', content: 'window first question' },
      { role: 'toolResult', content: 'tool output' },
      { role: 'user', content: 'window second question' },
      { role: 'assistant', content: [{ type: 'text', text: 'window answer' }] },
    ]
    const onCopyAnswer = vi.fn()
    decorateMessages({
      panel: panel as unknown as HTMLElement,
      getMessages: () => windowMessages as never,
      messageIndexOffset: 2,
      isStreaming: () => false,
      onCopyAnswer,
      onRollbackFromMessage: vi.fn(),
      onRetryFromMessage: vi.fn(),
      onForkFromMessage: vi.fn(),
      disableFork: false,
    })

    const copyOf = (row: FakeNode) => row.querySelector('button[data-quickforge-action="copy"]')

    copyOf(firstRow)?.onclick?.({ stopPropagation() {} })
    await vi.waitFor(() => expect(onCopyAnswer).toHaveBeenLastCalledWith('window first question'))

    copyOf(secondRow)?.onclick?.({ stopPropagation() {} })
    await vi.waitFor(() => expect(onCopyAnswer).toHaveBeenLastCalledWith('window second question'))

    copyOf(assistantRow)?.onclick?.({ stopPropagation() {} })
    await vi.waitFor(() => expect(onCopyAnswer).toHaveBeenLastCalledWith('window answer'))
  })
})

describe('user message slash invocation chip decoration', () => {
  it('parses message prefixes for the chip decoration', () => {
    expect(parseSlashInvocationPrefix('/agent explore ship the release')).toEqual({
      kind: 'agent',
      name: 'explore',
      cmd: '/agent explore',
    })
    expect(parseSlashInvocationPrefix('/skill patch-release run the checks')).toEqual({
      kind: 'skill',
      name: 'patch-release',
      cmd: '/skill patch-release',
    })
    expect(parseSlashInvocationPrefix('帮我把发布流程梳理一遍')).toBeNull()
    expect(parseSlashInvocationPrefix('/init the project')).toBeNull()
  })

  it('plans the first text node strip (prefix includes exactly one trailing space)', () => {
    expect(planSlashChipText('/agent explore ship it')).toEqual({
      invocation: { kind: 'agent', name: 'explore', cmd: '/agent explore' },
      prefix: '/agent explore ',
      rest: 'ship it',
    })
    expect(planSlashChipText('/agent explore')).toEqual({
      invocation: { kind: 'agent', name: 'explore', cmd: '/agent explore' },
      prefix: '/agent explore',
      rest: '',
    })
    expect(planSlashChipText('plain task')).toBeNull()
  })
})
