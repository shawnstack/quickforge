// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerAgentPendingAsk } from '@/lib/server-agent'
import {
  injectAskUserCard,
  removeAskUserCard,
  submitAskTextToPendingAsk,
} from '../../src/components/chat/panel-decoration/ask-user-card'
import { deferred, flushPromises } from './helpers/hook-lifecycle'

vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))

const options = [{ label: 'A' }, { label: 'B' }]
const choice = { question: '方案？', options }
const free = { question: '项目名称？' }

function mount(questions: ServerAgentPendingAsk['questions'] = [choice]) {
  const panel = document.createElement('div')
  panel.innerHTML = '<div class="qf-message-list"></div>'
  document.body.append(panel)
  const ask = { askId: 'ask-1', questions }
  const onSubmit = vi.fn()
  const onSkip = vi.fn()
  const sync = (disabled: boolean) => injectAskUserCard({ panel, onSubmit, onSkip, disabled, disabledReason: '只读' }, ask)
  sync(false)
  const get = <T extends HTMLElement = HTMLElement>(name: string) => panel.querySelector<T>('.quickforge-ask-' + name)!
  const fill = (text: string) => submitAskTextToPendingAsk(panel, text)
  const select = (index: number) => panel.querySelectorAll<HTMLInputElement>('.quickforge-ask-check')[index].click()
  const primary = get<HTMLButtonElement>('button--primary')
  const next = () => primary.click()
  const input = () => get<HTMLTextAreaElement>('custom-input')
  const type = (value: string, target = input()) => {
    target.value = value
    target.dispatchEvent(new Event('input', { bubbles: true }))
  }
  return { panel, get, fill, select, primary, next, type, input, onSubmit, onSkip, sync }
}

describe('ask_user in-place answers and explicit submission', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    if (!globalThis.CSS?.escape) vi.stubGlobal('CSS', { escape: (value: string) => value })
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn()
      return () => { Reflect.deleteProperty(Element.prototype, 'scrollIntoView') }
    }
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  it('keeps a single choice editable, allows a note and submits without review', () => {
    const { get, select, type, next, onSubmit, primary } = mount()
    expect(get('progress').hidden).toBe(true)
    expect(get<HTMLInputElement>('check').type).toBe('radio')
    expect(primary.textContent).toBe('askUserSubmit')
    next()
    expect(get('message').textContent).toBe('askUserNeedAnswer')
    select(0)
    vi.advanceTimersByTime(500)
    expect(get('review')).toBeNull()
    expect(get('message').hidden).toBe(true)
    get('custom-toggle').click()
    type('兼容旧接口')
    get('custom-toggle').click()
    expect(get('custom-filled')).not.toBeNull()
    select(1)
    expect(onSubmit).not.toHaveBeenCalled()
    next()
    expect(onSubmit).toHaveBeenCalledWith([{ choices: ['B'], custom: '兼容旧接口' }], undefined)
  })

  it('lets a custom answer replace a radio selection without losing a partially typed note', () => {
    const { get, select, type, next, onSubmit, input } = mount()
    select(0)
    get('custom-toggle').click()
    type('还是采用 C')
    get('clear').click()
    expect(get<HTMLInputElement>('check').checked).toBe(false)
    expect(input().value).toBe('还是采用 C')
    expect(input().placeholder).toBe('askUserTextPlaceholder')
    next()
    expect(onSubmit).toHaveBeenCalledWith([{ custom: '还是采用 C' }], undefined)
  })

  it('renders a text question directly and never submits on Enter, including IME confirmation', () => {
    const { input, get, type, next, onSubmit } = mount([free])
    expect(get('custom').hidden).toBe(false)
    expect(get('custom-toggle')).toBeNull()
    expect(get('chip')).toBeNull()
    expect(input().placeholder).toBe('askUserTextPlaceholder')
    type('一行\n二行')
    for (const init of [{}, { shiftKey: true }, { isComposing: true }, { keyCode: 229 }]) {
      const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true, ...init })
      input().dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
    }
    expect(onSubmit).not.toHaveBeenCalled()
    next()
    expect(onSubmit).toHaveBeenCalledWith([{ custom: '一行\n二行' }], undefined)
  })

  it('uses checkboxes, matches labels without duplicating and retains typed and rapid composer additions', () => {
    const { get, select, fill, type, next, onSubmit, input } = mount([{ ...choice, multiSelect: true }])
    expect(get<HTMLInputElement>('check').type).toBe('checkbox')
    select(0)
    get('custom-toggle').click()
    type('尚未写完…')
    expect(fill(' b ')).toBe(true)
    expect(fill('B')).toBe(true)
    expect(fill('第二句')).toBe(true)
    expect(fill('第三句')).toBe(true)
    expect(input().value).toBe('尚未写完…\n第二句\n第三句')
    expect(onSubmit).not.toHaveBeenCalled()
    next()
    expect(onSubmit).toHaveBeenCalledWith([{ choices: ['A', 'B'], custom: '尚未写完…\n第二句\n第三句' }], undefined)
  })

  it('rejects non-matching text for a restricted question and preserves its separate note', () => {
    const { fill, get, type, onSubmit, next } = mount([{ ...choice, allowCustom: false }])
    type('不要改生产库', get<HTMLTextAreaElement>('remark-input'))
    expect(fill('随便写点什么')).toBe(false)
    expect(get('message').textContent).toBe('askUserOptionRequired')
    expect(fill(' a ')).toBe(true)
    expect(get('message').hidden).toBe(true)
    next()
    expect(onSubmit).toHaveBeenCalledWith([{ choices: ['A'] }], '不要改生产库')
  })

  it('advances only on explicit clicks, edits the first question and returns directly to review', () => {
    const { get, fill, select, primary, next, onSubmit, input } = mount([choice, free, { ...choice, allowCustom: false }])
    select(0)
    fill('第一题补充')
    vi.advanceTimersByTime(500)
    expect(primary.textContent).toBe('askUserNext')
    next()
    expect(input().value).toBe('')
    fill('项目名称')
    next()
    expect(primary.textContent).toBe('askUserReviewTitle')
    select(1)
    next()
    primary.dispatchEvent(new MouseEvent('click', { detail: 2 }))
    expect(onSubmit).not.toHaveBeenCalled()
    expect(get('review').textContent).toContain('项目名称')
    expect(get('review').textContent).not.toContain('askUserNoChoiceLabel')
    fill('整组备注')
    get('review-edit').click()
    expect(input().value).toBe('第一题补充')
    expect(primary.textContent).toBe('askUserSaveEdit')
    select(1)
    next()
    expect(get('progress').textContent).toBe('askUserReviewTitle')
    expect(get<HTMLTextAreaElement>('remark-input').value).toBe('整组备注')
    next()
    expect(onSubmit).toHaveBeenCalledWith([{ choices: ['B'], custom: '第一题补充' }, { custom: '项目名称' }, { choices: ['B'] }], '整组备注')
  })

  it('keeps the step, answers and note when a mounted card becomes read-only and writable again', () => {
    const { get, fill, next, sync, primary, onSubmit } = mount([free, free])
    const card = get('card')
    fill('一')
    next()
    fill('二')
    next()
    fill('备注')
    sync(true)
    expect(get('card')).toBe(card)
    expect(get('message').textContent).toBe('只读')
    expect(primary.disabled).toBe(true)
    expect(get<HTMLButtonElement>('review-edit').disabled).toBe(true)
    expect(fill('不能填入')).toBe(false)
    sync(false)
    expect(get('message').hidden).toBe(true)
    expect(primary.disabled).toBe(false)
    next()
    expect(onSubmit).toHaveBeenCalledWith([{ custom: '一' }, { custom: '二' }], '备注')
  })

  it('locks all paths during submit and accepts corrections only after a failed request', async () => {
    const { get, fill, next, onSubmit } = mount([free, free])
    const request = deferred<void>()
    onSubmit.mockReturnValueOnce(request.promise)
    fill('一')
    next()
    fill('二')
    next()
    fill('原备注')
    next()
    expect(fill('迟到文字')).toBe(false)
    expect(get<HTMLButtonElement>('review-edit').disabled).toBe(true)
    next()
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(get<HTMLTextAreaElement>('remark-input').value).toBe('原备注')
    request.reject(new Error('offline'))
    await flushPromises()
    expect(get('message').textContent).toBe('askUserFailed')
    expect(fill('追加')).toBe(true)
    next()
    expect(onSubmit).toHaveBeenLastCalledWith([{ custom: '一' }, { custom: '二' }], '原备注\n追加')
  })

  it('never discards text at the server limit, including the separator or review note', () => {
    const { get, type, input, fill, next, onSubmit } = mount([free, free])
    const limit = 'a'.repeat(4000)
    type(limit + 'b')
    next()
    expect(get('message').textContent).toBe('askUserTooLong')
    expect(input().value).toBe(limit + 'b')
    type(limit)
    expect(fill('更多')).toBe(false)
    expect(input().value).toBe(limit)
    next()
    fill('二')
    next()
    fill(limit)
    expect(fill('更多')).toBe(false)
    next()
    expect(onSubmit).toHaveBeenCalledWith([{ custom: limit }, { custom: '二' }], limit)
  })

  it('disarms skip on input, selection, expiry and unmount; rejects stale targets', () => {
    const { panel, fill, get, select, type, onSkip } = mount([{ ...choice, multiSelect: true }])
    const skip = get('skip')
    skip.click()
    select(0)
    skip.click()
    fill('文字')
    skip.click()
    type('修改')
    skip.click()
    vi.advanceTimersByTime(5000)
    skip.click()
    expect(skip.textContent).toBe('askUserSkipConfirm')
    expect(onSkip).not.toHaveBeenCalled()
    expect(submitAskTextToPendingAsk(panel, '另一张卡', 'ask-2')).toBe(false)
    removeAskUserCard(panel)
    expect(vi.getTimerCount()).toBe(0)
    expect(fill('无卡')).toBe(false)
  })
})
