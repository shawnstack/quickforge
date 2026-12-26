// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { showConfirm } from '@/components/ui/confirm-dialog'
import { showPrompt } from '@/components/ui/prompt-dialog'

/** 在 act 中打开命令式弹窗，用对象包装 Promise 避免 async 函数自动解包而死等弹窗关闭。 */
async function openDialog<T>(opener: () => Promise<T>): Promise<{ promise: Promise<T> }> {
  let promise!: Promise<T>
  await act(async () => {
    promise = opener()
  })
  return { promise }
}

/** 在指定目标上派发可冒泡键盘事件，模拟真实按键交互。 */
async function pressKey(target: EventTarget, key: string, init: KeyboardEventInit = {}): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  await act(async () => {
    target.dispatchEvent(event)
  })
  return event
}

/** 按按钮文案查找当前弹窗内的按钮。 */
function findDialogButton(label: string): HTMLButtonElement {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(
    (node) => node.textContent?.trim() === label,
  )
  expect(button).toBeInstanceOf(HTMLButtonElement)
  return button as HTMLButtonElement
}

describe('confirm-dialog and prompt-dialog Enter focus handling', () => {
  let baselineBodyChildren: Element[] = []

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    baselineBodyChildren = Array.from(document.body.children)
  })

  afterEach(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    for (const child of Array.from(document.body.children)) {
      if (!baselineBodyChildren.includes(child)) child.remove()
    }
  })

  it('showConfirm: activates Cancel when focus is on Cancel and Enter is pressed', async () => {
    const { promise } = await openDialog(() => showConfirm({ title: 'T', description: 'D', cancelLabel: 'Cancel', confirmLabel: 'Confirm' }))
    const cancel = findDialogButton('Cancel')
    act(() => cancel.focus())
    expect(document.activeElement).toBe(cancel)

    await pressKey(cancel, 'Enter')
    await expect(promise).resolves.toBe(false)
  })

  it('showConfirm destructive: activates Confirm when focus is moved to Confirm and Enter is pressed', async () => {
    const { promise } = await openDialog(() => showConfirm({
      title: 'Delete',
      description: 'Danger',
      variant: 'destructive',
      cancelLabel: 'Cancel',
      confirmLabel: 'Delete',
    }))
    const confirm = findDialogButton('Delete')
    act(() => confirm.focus())
    expect(document.activeElement).toBe(confirm)

    await pressKey(confirm, 'Enter')
    await expect(promise).resolves.toBe(true)
  })

  it('showConfirm destructive: keeps Cancel as default Enter action when focus is on Cancel', async () => {
    const { promise } = await openDialog(() => showConfirm({
      title: 'Delete',
      description: 'Danger',
      variant: 'destructive',
      cancelLabel: 'Cancel',
      confirmLabel: 'Delete',
    }))
    const cancel = findDialogButton('Cancel')
    expect(document.activeElement).toBe(cancel)

    await pressKey(cancel, 'Enter')
    await expect(promise).resolves.toBe(false)
  })

  it('showConfirm: falls back to primary enter action when focus is not on a dialog button', async () => {
    const { promise } = await openDialog(() => showConfirm({ title: 'T', description: 'D', cancelLabel: 'Cancel', confirmLabel: 'Confirm' }))
    const active = document.activeElement as HTMLElement | null
    act(() => active?.blur())

    await pressKey(document.body, 'Enter')
    await expect(promise).resolves.toBe(true)
  })

  it('showPrompt: activates Cancel when focus is on Cancel and input is non-empty', async () => {
    const { promise } = await openDialog(() => showPrompt({
      title: 'Rename',
      defaultValue: 'new-name',
      cancelLabel: 'Cancel',
      confirmLabel: 'Save',
    }))
    const cancel = findDialogButton('Cancel')
    act(() => cancel.focus())
    expect(document.activeElement).toBe(cancel)

    await pressKey(cancel, 'Enter')
    await expect(promise).resolves.toBeNull()
  })

  it('showPrompt: submits trimmed value when focus is in the input and Enter is pressed', async () => {
    const { promise } = await openDialog(() => showPrompt({
      title: 'Rename',
      defaultValue: '  branch-a  ',
      cancelLabel: 'Cancel',
      confirmLabel: 'Save',
    }))
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!
    expect(document.activeElement).toBe(input)

    await pressKey(input, 'Enter')
    await expect(promise).resolves.toBe('branch-a')
  })

  it('showPrompt: ignores Enter during IME composition', async () => {
    const { promise } = await openDialog(() => showPrompt({
      title: 'Rename',
      defaultValue: 'draft',
      cancelLabel: 'Cancel',
      confirmLabel: 'Save',
    }))
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!

    await pressKey(input, 'Enter', { isComposing: true })
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()

    await pressKey(input, 'Escape')
    await expect(promise).resolves.toBeNull()
  })

  it('showPrompt: resolves once even if Escape and Cancel fire back-to-back', async () => {
    const { promise } = await openDialog(() => showPrompt({
      title: 'Rename',
      defaultValue: 'draft',
      cancelLabel: 'Cancel',
      confirmLabel: 'Save',
    }))
    const cancel = findDialogButton('Cancel')
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      cancel.click()
    })
    await expect(promise).resolves.toBeNull()
  })
})
