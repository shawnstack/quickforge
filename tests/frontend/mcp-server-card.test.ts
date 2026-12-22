import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { McpServerCard } from '../../src/components/mcp/mcp-server-card'
import { applyAppLanguageFromSnapshot, t } from '../../src/lib/i18n'
import type { McpServer } from '../../src/lib/types/mcp'

const confirm = vi.hoisted(() => vi.fn())
vi.mock('../../src/components/ui/confirm-dialog', () => ({ showConfirm: confirm }))

type NodeProps = {
  children?: ReactNode
  onClick?: () => void
  onChange?: () => void
  role?: string
  disabled?: boolean
  'aria-label'?: string
}
function elements(node: ReactNode): ReactElement<NodeProps>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<NodeProps>(node)) return []
  return [node, ...elements(node.props.children)]
}
function props(builtin = true) {
  const server: McpServer = { name: builtin ? 'playwright' : 'custom', builtin, enabled: true, transport: 'stdio', command: 'npx', args: [], status: 'error' }
  return { server, toggling: false, reconnecting: false, onToggle: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn(), onReconnect: vi.fn() }
}

describe('MCP builtin card', () => {
  it.each(['zh', 'en'] as const)('renders builtin badge with a disabled delete button in %s', (language) => {
    applyAppLanguageFromSnapshot(language)
    const html = renderToStaticMarkup(createElement(McpServerCard, props()))
    expect(html).toContain(t('mcpBuiltIn'))
    expect(html).toContain('quickforge-settings-badge-muted')
    expect(html).toContain('quickforge-settings-badge-danger')
    expect(html).toContain(`aria-label="${t('mcpBuiltinNoDelete')}"`)
    expect(html).toContain('disabled=""')
    expect(html).toContain(`aria-label="${t('editTask')}"`)
    expect(html).toContain('quickforge-settings-switch')
    expect(html).toContain(`aria-label="${t('mcpEnabledSwitchLabel', { name: 'playwright' })}"`)
    expect(html).toContain(`aria-label="${t('mcpReconnectServer')}"`)
    expect(html).toContain('quickforge-settings-icon-action')
  })
  it.each(['zh', 'en'] as const)('requires confirmation before enabling Windows desktop access, never on disable (%s)', async (language) => {
    applyAppLanguageFromSnapshot(language)
    const p = props()
    Object.assign(p.server, { name: 'windows-mcp', enabled: false, command: 'uvx' })
    const toggle = () => elements(McpServerCard(p)).find((n) => n.props.onChange)!.props.onChange!()
    confirm.mockReset().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    await toggle()
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining('Ctrl+Alt+Shift+Backspace'), variant: 'destructive' }))
    expect(p.onToggle).not.toHaveBeenCalled()
    await toggle()
    expect(p.onToggle).toHaveBeenCalledOnce()
    p.server.enabled = true
    await toggle()
    expect(p.onToggle).toHaveBeenCalledTimes(2)
    expect(confirm).toHaveBeenCalledTimes(2)
  })
  it('keeps actual edit, toggle and reconnect handlers for builtin services', () => {
    const p = props()
    const nodes = elements(McpServerCard(p))
    nodes.find((n) => n.props['aria-label'] === t('mcpEnabledSwitchLabel', { name: 'playwright' }))!.props.onChange!()
    nodes.find((n) => n.props['aria-label'] === t('editTask'))!.props.onClick!()
    nodes.find((n) => n.props['aria-label'] === t('mcpReconnectServer'))!.props.onClick!()
    expect(p.onToggle).toHaveBeenCalledWith(p.server)
    expect(p.onEdit).toHaveBeenCalledWith(p.server)
    expect(p.onReconnect).toHaveBeenCalledWith('playwright')
    expect(p.onDelete).not.toHaveBeenCalled()
    expect(nodes.find((n) => n.props['aria-label'] === t('mcpBuiltinNoDelete'))!.props.disabled).toBe(true)
  })
  it('keeps the delete button enabled with its handler for ordinary services', () => {
    const p = props(false)
    const html = renderToStaticMarkup(createElement(McpServerCard, p))
    expect(html).not.toContain(t('mcpBuiltIn'))
    expect(html).toContain(`aria-label="${t('delete')}"`)
    expect(html).not.toContain(`aria-label="${t('mcpBuiltinNoDelete')}"`)
    expect(html).toContain('quickforge-settings-icon-action-danger')
    const deleteButton = elements(McpServerCard(p)).find((n) => n.props['aria-label'] === t('delete'))!
    expect(deleteButton.props.disabled).toBe(false)
    deleteButton.props.onClick!()
    expect(p.onDelete).toHaveBeenCalledWith('custom')
  })
  it('uses muted badge for connected and disabled statuses', () => {
    for (const status of ['connected', 'disabled', 'connecting']) {
      const p = props()
      p.server.status = status
      const html = renderToStaticMarkup(createElement(McpServerCard, p))
      expect(html).toContain('quickforge-settings-badge-muted')
      if (status === 'connected') expect(html).toContain('quickforge-settings-badge-success')
      else expect(html).not.toContain('quickforge-settings-badge-success')
    }
  })
  it.each([{ enabled: false, status: 'disabled' }, { enabled: true, status: 'connected' }])('retains reconnect visibility conditions: $status', (state) => {
    const p = props()
    Object.assign(p.server, state)
    expect(renderToStaticMarkup(createElement(McpServerCard, p))).not.toContain(`aria-label="${t('mcpReconnectServer')}"`)
  })
})
