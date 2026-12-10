import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decorateMessages } from '../../src/components/chat/panel-decoration/message-actions'
import { appCss } from '../helpers/app-css'
import {
  type FakeNode,
  buildMessagePanel,
  createAssistantMessageHost,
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

describe('assistant stopped label decoration', () => {
  beforeEach(() => {
    stubMessageActionsDomGlobals()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function stoppedMessageFixture(stopReason?: string) {
    return {
      role: 'assistant',
      content: [{ type: 'text', text: '部分回答' }],
      ...(stopReason ? { stopReason } : {}),
      timestamp: 1_750_000_000_000,
    }
  }

  // 镜像 React AssistantMessage 渲染根：div.qf-assistant-message（span 直接子级）。
  function createAssistantMessageElement() {
    const element = createAssistantMessageHost()
    return { element, root: element }
  }

  function decorateStoppedPanel(
    elements: FakeNode[],
    messages: Record<string, unknown>[],
  ) {
    const { panel } = buildMessagePanel(elements)
    decorateMessages({
      panel: panel as unknown as HTMLElement,
      getMessages: () => messages as never,
      isStreaming: () => false,
      onCopyAnswer: vi.fn(),
      onRollbackFromMessage: vi.fn(),
      onRetryFromMessage: vi.fn(),
      onForkFromMessage: vi.fn(),
      disableFork: false,
    })
  }

  it('rewrites the marked status span to the localized stopped label and stays idempotent', () => {
    const user = createUserMessageElement().element
    const { element, root } = createAssistantMessageElement()
    const span = createFakeElement('span')
    span.className = 'quickforge-message-stopped-label'
    span.textContent = 'Stopped (old locale)'
    span.dataset.quickforgeStoppedLabel = 'Stopped (old locale)'
    root.append(span)
    const messages = [{ role: 'user', content: 'question' }, stoppedMessageFixture('aborted')]

    decorateStoppedPanel([user, element], messages)
    expect(span.textContent).toBe('messageStoppedLabel')
    expect(span.dataset.quickforgeStoppedLabel).toBe('messageStoppedLabel')

    decorateStoppedPanel([user, element], messages)
    expect(span.textContent).toBe('messageStoppedLabel')
  })

  it('leaves the status span untouched when the message was not manually stopped', () => {
    const user = createUserMessageElement().element
    const { element, root } = createAssistantMessageElement()
    const span = createFakeElement('span')
    span.className = 'quickforge-message-stopped-label'
    span.textContent = 'Stopped (old locale)'
    span.dataset.quickforgeStoppedLabel = 'Stopped (old locale)'
    root.append(span)

    decorateStoppedPanel([user, element], [{ role: 'user', content: 'question' }, stoppedMessageFixture()])
    expect(span.textContent).toBe('Stopped (old locale)')
  })

  it('ships the stopped-label rewrite contract: scoped discovery, class swap, and styling', () => {
    const source = readFileSync(new URL('../../src/components/chat/panel-decoration/message-actions.ts', import.meta.url), 'utf8')
    expect(source).toContain("querySelectorAll<HTMLElement>('span.text-sm.text-destructive.italic')")
    expect(source).toContain('candidate.parentElement === element || candidate.parentElement?.parentElement === element')
    expect(source).toContain("classList.remove('text-destructive', 'italic')")
    expect(source).toContain('span.dataset.quickforgeStoppedLabel === label')
    expect(source).toMatch(/decorateAssistantStoppedText\(element, entry\.message\)/)

    const css = appCss
    expect(css).toContain('.quickforge-message-stopped-label')
    expect(css).toMatch(/\.quickforge-message-stopped-label \{[\s\S]*?padding: 0 1rem;/)
    expect(css).toMatch(/\.quickforge-message-stopped-label \{[\s\S]*?color: var\(--muted-foreground\)/)
  })
})
