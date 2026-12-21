import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { harness, nodes, text } from './settings-react-harness'

vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), ...(await import('./settings-react-harness')).hooks }))
vi.mock('@/components/ui/info-tip', () => ({ InfoTip: () => null }))
vi.mock('@/components/ui/confirm-dialog', () => ({ showConfirm: vi.fn() }))

import { McpServersPanel } from '../../src/components/mcp-servers-dialog'
import { applyAppLanguageFromSnapshot, t } from '../../src/lib/i18n'

const multiServerText = JSON.stringify(
  {
    mcpServers: {
      a: { command: 'npx', args: ['a'] },
      b: { command: 'npx', args: ['b'] },
    },
  },
  null,
  2,
)

beforeEach(() => {
  harness.reset()
  applyAppLanguageFromSnapshot('en')
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ servers: [] }), { status: 200 })))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function render() {
  harness.begin()
  return nodes(McpServersPanel({ active: true }))
}

const hasText = (value: string) => render().some((node) => text(node).includes(value))

function clickButton(label: string) {
  render().find((node) => node.type === 'button' && text(node) === label)!.props.onClick()
}

describe('McpServersPanel 本地化', () => {
  it('中文入口与管理操作使用连接器，列表直接说明 MCP，配置保留协议名', () => {
    expect(t('mcpServers')).toBe('MCP Servers')
    applyAppLanguageFromSnapshot('zh')
    expect(t('mcpServers')).toBe('连接器')
    expect(hasText('通过 MCP 协议连接外部工具、服务和数据源')).toBe(true)
    expect(hasText('暂无连接器')).toBe(true)
    clickButton('添加连接器')
    expect(hasText('MCP 服务器配置')).toBe(true)
    clickButton('JSON')
    expect(render().find((node) => node.type === 'textarea')?.props['aria-label']).toBe('JSON')
  })

  it('多服务器保存被拦下后切语言，提示跟着换成新语言', async () => {
    clickButton('Add server')
    clickButton('JSON')

    render().find((node) => node.type === 'textarea')!.props.onChange({ target: { value: multiServerText } })

    clickButton('Save')
    await Promise.resolve()

    await vi.waitFor(() => expect(hasText('This config contains 2 servers')).toBe(true))
    expect(hasText('这份配置里有 2 台服务器')).toBe(false)

    applyAppLanguageFromSnapshot('zh')
    expect(hasText('这份配置里有 2 台服务器')).toBe(true)
    expect(hasText('This config contains 2 servers')).toBe(false)
  })
})
