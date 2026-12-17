import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decorateMessages } from '../../src/components/chat/panel-decoration/message-actions'
import { createTurnErrorTracker } from '../../src/components/chat/panel-decoration/turn-error-state'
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

describe('turn error row', () => {
  beforeEach(() => {
    stubMessageActionsDomGlobals()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function errorMessageFixture(overrides: Record<string, unknown> = {}) {
    return {
      role: 'assistant',
      content: [{ type: 'text', text: '' }],
      stopReason: 'error',
      errorMessage: 'AI stream idle timeout after 60000ms',
      timestamp: 1_750_000_000_000,
      ...overrides,
    }
  }

  // 镜像 React AssistantMessage 渲染根：div.qf-assistant-message > 红块（div.bg-destructive/10）。
  function createErrorElement() {
    const element = createAssistantMessageHost()
    const block = createFakeElement('div')
    block.className = 'mx-4 mt-3 p-3 bg-destructive/10 text-destructive rounded-lg text-sm overflow-hidden'
    element.append(block)
    return { element, block }
  }

  function decorateErrorPanel(
    elements: FakeNode[],
    messages: Record<string, unknown>[],
    options: Partial<Parameters<typeof decorateMessages>[0]> = {},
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
      onRetryAfterError: vi.fn(),
      turnErrorTracker: createTurnErrorTracker(),
      ...options,
    })
    return panel
  }

  it('rewrites the red block into the one-line error row with in-place retry and details', () => {
    const user = createUserMessageElement().element
    const { element, block } = createErrorElement()
    decorateErrorPanel([user, element], [{ role: 'user', content: 'question' }, errorMessageFixture()])

    expect(block.className).toContain('bg-destructive/10')
    expect(block.style.display).toBe('none')
    const row = element.querySelector('.quickforge-error-line')
    expect(row).not.toBeNull()
    expect(row?.parentElement).toBe(element)
    expect(row?.querySelector('.quickforge-error-text')?.textContent).toBe('errorLinePrefix · errorAiStreamIdleTimeout')
    const retry = row?.querySelector('button[data-quickforge-action="error-retry"]')
    expect(retry?.getAttribute('aria-label')).toBe('retry')
    expect(retry?.disabled).toBe(false)
    expect(row?.querySelector('button[data-quickforge-action="error-details"]')).not.toBeNull()

    const details = element.querySelector('.quickforge-error-details')
    expect(details?.querySelector('pre')?.textContent).toBe('AI stream idle timeout after 60000ms')
    expect(element.querySelector('.quickforge-error-escalate')).toBeNull()
    expect(element.querySelector('button[data-quickforge-action="continue"]')).toBeNull()
    expect(element.querySelector('.quickforge-message-actions')).toBeNull()
  })

  it('retry click swaps to the retrying presentation and reports the entry with a regenerate fallback', () => {
    const onRetryAfterError = vi.fn()
    const onRetryFromMessage = vi.fn()
    const user = createUserMessageElement().element
    const { element } = createErrorElement()
    const messages = [{ role: 'user', content: 'question' }, errorMessageFixture()]
    decorateErrorPanel([user, element], messages, { onRetryAfterError, onRetryFromMessage })

    const row = element.querySelector('.quickforge-error-line')
    row?.querySelector('button[data-quickforge-action="error-retry"]')?.onclick?.({ stopPropagation() {} })

    expect(row?.className).toContain('quickforge-error-retrying')
    expect(row?.querySelector('.quickforge-error-text')?.textContent).toBe('errorRetryingLabel')
    expect(onRetryAfterError).toHaveBeenCalledTimes(1)
    const [errorEntry, fallbackRetry] = onRetryAfterError.mock.calls[0] as [unknown, () => void]
    expect(errorEntry).toBe(messages.at(-1))
    expect(typeof fallbackRetry).toBe('function')
    fallbackRetry()
    expect(onRetryFromMessage).toHaveBeenCalledWith(0)
  })

  it('escalates after a retried error reappears and wires the switch-model link', () => {
    const onSwitchModel = vi.fn()
    const tracker = createTurnErrorTracker()
    const user = createUserMessageElement().element
    const { element } = createErrorElement()
    const decorate = (errorMessage: Record<string, unknown>) => decorateErrorPanel(
      [user, element],
      [{ role: 'user', content: 'question' }, errorMessage],
      { turnErrorTracker: tracker, onSwitchModel },
    )

    decorate(errorMessageFixture())
    const row = element.querySelector('.quickforge-error-line')
    row?.querySelector('button[data-quickforge-action="error-retry"]')?.onclick?.({ stopPropagation() {} })
    decorate(errorMessageFixture({ timestamp: 1_750_000_100_000 }))

    expect(row?.className).not.toContain('quickforge-error-retrying')
    const escalate = element.querySelector('.quickforge-error-escalate')
    expect(escalate).not.toBeNull()
    expect(escalate?.dataset.quickforgeEscalateText).toContain('errorRetryEscalate')
    escalate?.querySelector('button[data-quickforge-action="error-switch-model"]')?.onclick?.({ stopPropagation() {} })
    expect(onSwitchModel).toHaveBeenCalledTimes(1)
  })

  it('keeps the row idempotent across repeated decoration cycles', () => {
    const user = createUserMessageElement().element
    const { element, block } = createErrorElement()
    const decorate = () => decorateErrorPanel([user, element], [
      { role: 'user', content: 'question' },
      errorMessageFixture(),
    ])

    decorate()
    const row = element.querySelector('.quickforge-error-line')
    const firstChildren = row ? [...row.children] : []
    const reactChildren = [...block.children]
    decorate()
    expect(element.querySelectorAll('.quickforge-error-line')).toEqual([row])
    expect(row?.children).toEqual(firstChildren)
    expect(row?.querySelector('button[data-quickforge-action="error-retry"]')).not.toBeNull()
    expect(block.children).toEqual(reactChildren)
  })

  it('clears companions once the element no longer renders an error message', () => {
    const user = createUserMessageElement().element
    const { element, block } = createErrorElement()
    decorateErrorPanel([user, element], [{ role: 'user', content: 'question' }, errorMessageFixture()])
    expect(element.querySelector('.quickforge-error-details')).not.toBeNull()
    expect(element.querySelector('.quickforge-error-line')).not.toBeNull()

    block.remove()
    decorateErrorPanel([user, element], [
      { role: 'user', content: 'question' },
      { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
    ])
    expect(element.querySelector('.quickforge-error-line')).toBeNull()
    expect(element.querySelector('.quickforge-error-details')).toBeNull()
    expect(element.querySelector('.quickforge-error-escalate')).toBeNull()
  })

  it('rewrites historical errors without action buttons', () => {
    const user = createUserMessageElement().element
    const { element, block } = createErrorElement()
    const trailingUser = createUserMessageElement().element
    decorateErrorPanel([user, element, trailingUser], [
      { role: 'user', content: 'question' },
      errorMessageFixture(),
      { role: 'user', content: 'next' },
    ])

    const row = element.querySelector('.quickforge-error-line')
    expect(row).not.toBeNull()
    expect(row?.querySelector('.quickforge-error-text')).not.toBeNull()
    expect(row?.querySelector('button[data-quickforge-action="error-retry"]')).toBeNull()
    expect(row?.querySelector('button[data-quickforge-action="error-details"]')).toBeNull()
    expect(element.querySelector('.quickforge-error-details')).toBeNull()
    expect(block.style.display).toBe('none')
    expect(block.className).toContain('bg-destructive/10')
  })

  it('shows the raw message inline without a details toggle when no translation rule matches', () => {
    const user = createUserMessageElement().element
    const { element } = createErrorElement()
    decorateErrorPanel([user, element], [
      { role: 'user', content: 'question' },
      errorMessageFixture({ errorMessage: 'Something unexpected happened' }),
    ])

    const row = element.querySelector('.quickforge-error-line')
    expect(row?.querySelector('.quickforge-error-text')?.textContent).toBe('errorLinePrefix · Something unexpected happened')
    expect(row?.querySelector('button[data-quickforge-action="error-details"]')).toBeNull()
    expect(element.querySelector('.quickforge-error-details')).toBeNull()
  })

  it('toggles the details block open and closed in place', () => {
    const user = createUserMessageElement().element
    const { element } = createErrorElement()
    decorateErrorPanel([user, element], [{ role: 'user', content: 'question' }, errorMessageFixture()])

    const toggle = element.querySelector('.quickforge-error-line')
      ?.querySelector('button[data-quickforge-action="error-details"]')
    toggle?.onclick?.({ stopPropagation() {} })
    const details = element.querySelector('.quickforge-error-details')
    expect(details?.className).toContain('quickforge-error-details-open')
    expect(toggle?.getAttribute('aria-expanded')).toBe('true')

    toggle?.onclick?.({ stopPropagation() {} })
    expect(details?.className).not.toContain('quickforge-error-details-open')
    expect(toggle?.getAttribute('aria-expanded')).toBe('false')
  })

  it.each([
    ['retry capability unavailable', { allowRetry: false }],
    ['read-only viewer', { readOnly: true }],
    ['no retry handler', { onRetryAfterError: undefined }],
  ])('hides the retry button when %s', (_name, options) => {
    const user = createUserMessageElement().element
    const { element } = createErrorElement()
    decorateErrorPanel([user, element], [
      { role: 'user', content: 'question' },
      errorMessageFixture(),
    ], options)

    expect(element.querySelector('.quickforge-error-line')?.querySelector('button[data-quickforge-action="error-retry"]')).toBeNull()
  })

  it.each([
    ['streaming', { isStreaming: () => true }],
    ['restricted history actions', { historyActionsDisabled: true }],
  ])('disables the retry button while %s', (_name, options) => {
    const user = createUserMessageElement().element
    const { element } = createErrorElement()
    decorateErrorPanel([user, element], [
      { role: 'user', content: 'question' },
      errorMessageFixture(),
    ], options)

    expect(element.querySelector('.quickforge-error-line')?.querySelector('button[data-quickforge-action="error-retry"]')?.disabled).toBe(true)
  })

  it('exits retrying state and restores the retry button when onRetryAfterError resolves false or rejects', async () => {
    for (const factory of [
      () => Promise.resolve(false),
      () => Promise.reject(new Error('HTTP 409')),
    ]) {
      const tracker = createTurnErrorTracker()
      const onRetryAfterError = vi.fn(factory)
      const user = createUserMessageElement().element
      const { element } = createErrorElement()
      const errorMsg = errorMessageFixture()
      decorateErrorPanel([user, element], [{ role: 'user', content: 'question' }, errorMsg], {
        onRetryAfterError,
        turnErrorTracker: tracker,
      })

      const row = element.querySelector('.quickforge-error-line')
      row?.querySelector('button[data-quickforge-action="error-retry"]')?.onclick?.({ stopPropagation() {} })
      expect(row?.className).toContain('quickforge-error-retrying')

      await Promise.resolve()
      await Promise.resolve()

      expect(row?.className).not.toContain('quickforge-error-retrying')
      expect(row?.querySelector('button[data-quickforge-action="error-retry"]')).not.toBeNull()
      expect(tracker.observe(true, false, `${errorMsg.timestamp}:${errorMsg.errorMessage}`)).toEqual({
        retrying: false,
        escalated: false,
        retryCount: 0,
      })
    }
  })

  it('shows the retry button for a first-message failed prompt even when no user message remains', () => {
    const onRetryAfterError = vi.fn()
    const { element } = createErrorElement()
    const failedFirst = errorMessageFixture({
      quickforgeFailedPrompt: { role: 'user', content: 'first message', timestamp: 1_750_000_000_000 },
    })
    decorateErrorPanel([element], [failedFirst], { onRetryAfterError })

    const retryButton = element.querySelector('.quickforge-error-line')?.querySelector('button[data-quickforge-action="error-retry"]')
    expect(retryButton).not.toBeNull()
    retryButton?.onclick?.({ stopPropagation() {} })
    expect(onRetryAfterError).toHaveBeenCalledTimes(1)
  })

  it('ships the turn-error rewrite contract across wiring, copy, and styles', () => {
    const hostSource = readFileSync(new URL('../../src/components/chat/ChatPanelHost.tsx', import.meta.url), 'utf8')
    expect(hostSource).toContain('onRetryAfterError:')
    expect(hostSource).toContain('retryFailedPrompt')
    expect(hostSource).toContain('fallbackRetry()')
    expect(hostSource).toContain('turnErrorTracker')

    const actionsSource = readFileSync(new URL('../../src/components/chat/panel-decoration/message-actions.ts', import.meta.url), 'utf8')
    expect(actionsSource).not.toContain('errorContinueAction')
    expect(actionsSource).toMatch(/decorateTurnErrorRow\(element, \{/)

    const css = appCss
    for (const selector of [
      '.quickforge-error-line',
      '.quickforge-error-retry',
      '.quickforge-error-details-toggle',
      '.quickforge-error-escalate',
      '.quickforge-error-switch-model',
      '.quickforge-error-details',
      '.quickforge-error-retrying',
    ]) {
      expect(css).toContain(selector)
    }

    const i18nSource = readFileSync(new URL('../../src/lib/i18n.ts', import.meta.url), 'utf8')
    expect(i18nSource).toContain("errorLinePrefix: 'Generation failed'")
    expect(i18nSource).toContain("errorLinePrefix: '生成失败'")
    expect(i18nSource).not.toContain('errorContinueAction')
  })
})
