import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { harness, nodes, text } from './settings-react-harness'

vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), ...(await import('./settings-react-harness')).hooks }))

import { ApiKeyPromptDialog } from '../../src/components/chat/surface/ApiKeyPromptDialog'
import { applyAppLanguageFromSnapshot } from '../../src/lib/i18n'
import { setAppStorage, type AppStorage } from '../../src/storage'

beforeEach(() => {
  harness.reset()
  applyAppLanguageFromSnapshot('en')
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ models: [] }) })))
  setAppStorage({ customProviders: { getAll: async () => [] } } as unknown as AppStorage)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function render() {
  harness.begin()
  return nodes(
    ApiKeyPromptDialog({
      provider: 'acme',
      getKey: async () => null,
      saveKey: async () => {
        throw new Error('boom')
      },
      onResolve: () => {},
    }),
  )
}

const hasText = (value: string) => render().some((node) => text(node).includes(value))

function typeKey(value: string) {
  render().find((node) => typeof node.props.onKeyDown === 'function')!.props.onChange({ currentTarget: { value } })
}

function clickSave() {
  render().find((node) => typeof node.props.onClick === 'function' && text(node) === 'Save')!.props.onClick()
}

describe('ApiKeyPromptDialog 错误文案跟随语言切换', () => {
  it('保存失败后切语言，错误句跟着换成新语言', async () => {
    typeKey('sk-test')
    clickSave()

    await vi.waitFor(() => expect(hasText('Failed to save API key: Error: boom')).toBe(true))

    applyAppLanguageFromSnapshot('zh')
    expect(hasText('保存 API Key 失败：Error: boom')).toBe(true)
    expect(hasText('Failed to save API key')).toBe(false)
  })

  it('无效 Key 的提示同样跟随语言', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ models: [{ id: 'm1', provider: 'acme', api: 'openai-completions', baseUrl: 'https://example.test/v1' }] }) })),
    )
    typeKey('sk-bad')
    clickSave()

    await vi.waitFor(() => expect(hasText('✗ Invalid')).toBe(true))

    applyAppLanguageFromSnapshot('zh')
    expect(hasText('✗ 无效')).toBe(true)
    expect(hasText('✗ Invalid')).toBe(false)
  })
})
