import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

const harness = vi.hoisted(() => ({ states: [] as unknown[], refs: [] as { current: unknown }[], cursor: 0, refCursor: 0 }))
const shareClient = vi.hoisted(() => ({
  unlockSharedConversation: vi.fn(),
  loadSharedConversationMeta: vi.fn(),
  loadSharedModelProviders: vi.fn(),
}))
const shared = vi.hoisted(() => {
  const agent = {
    permission: 'operate' as const,
    sessionId: 'sid',
    state: { permission: 'operate', messages: [{ role: 'user', content: 'hi' }], isStreaming: false },
    rollback: vi.fn(),
    dispose: vi.fn(),
  }
  const Ctor = Object.assign(vi.fn(function SharedServerAgent() { return agent }), { loadState: vi.fn() })
  return { agent, Ctor }
})

vi.mock('react', () => ({
  useEffect: () => undefined,
  useRef: (initial: unknown) => {
    const index = harness.refCursor++
    if (!(index in harness.refs)) harness.refs[index] = { current: initial }
    return harness.refs[index]
  },
  useCallback: <T>(fn: T) => fn,
  useState: (initial: unknown) => {
    const index = harness.cursor++
    if (!(index in harness.states)) harness.states[index] = typeof initial === 'function' ? initial() : initial
    return [harness.states[index], (value: unknown) => { harness.states[index] = typeof value === 'function' ? value(harness.states[index]) : value }]
  },
}))
vi.mock('lucide-react', () => ({ AlertTriangle: () => null, Copy: () => null }))
vi.mock('@/storage', () => ({
  AppStorage: class {},
  CustomProvidersStore: class { setBackend() {} },
  ProviderKeysStore: class { setBackend() {} },
  SessionsStore: class { setBackend() {} },
  SettingsStore: class { setBackend() {} },
  setAppStorage: vi.fn(),
}))
vi.mock('@/components/ui/confirm-dialog', () => ({ showAlert: vi.fn() }))
vi.mock('@/components/ui/button', () => ({ Button: (props: unknown) => ({ type: 'Button', props }) }))
vi.mock('@/components/chat/ChatPanelHost', () => ({ ChatPanelHost: (props: unknown) => ({ type: 'ChatPanelHost', props }) }))
vi.mock('@/lib/http-storage-backend', () => ({ HttpStorageBackend: class {} }))
vi.mock('@/components/chat/surface/attachment-client', () => ({ resolveAttachmentsForDraft: vi.fn(async (attachments: unknown) => attachments) }))
vi.mock('@/lib/share-client', () => ({ ...shareClient }))
vi.mock('@/lib/pi-chat', () => ({ defaultThinkingLevelForModel: () => 'off' }))
vi.mock('@/lib/model-visibility', () => ({ filterSelectableModels: (models: unknown) => models }))
vi.mock('@/lib/model-identity', () => ({ includeCurrentModel: (models: unknown) => models }))
vi.mock('@/lib/custom-model-selector', () => ({ openCustomOnlyModelSelector: vi.fn() }))
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))
vi.mock('@/lib/shared-server-agent', () => ({ SharedServerAgent: shared.Ctor }))

import { SharedConversationPage } from '../../src/components/share/SharedConversationPage'
import { Button } from '@/components/ui/button'
import { ChatPanelHost } from '@/components/chat/ChatPanelHost'
import { readFileSync } from 'node:fs'
import { applyAppLanguageFromSnapshot } from '../../src/lib/i18n'
import { SHARED_CONVERSATION_CHAT_CAPABILITIES } from '../../src/lib/chat-capabilities'

type Node = ReactElement<{ children?: unknown; className?: string; type?: unknown; onClick?: () => void; [key: string]: unknown }>
function nodes(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes)
  if (!tree || typeof tree !== 'object' || !('props' in tree)) return []
  const node = tree as Node
  return [node, ...nodes(node.props.children)]
}
function text(tree: unknown): string {
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree)
  if (Array.isArray(tree)) return tree.map(text).join('')
  return tree && typeof tree === 'object' && 'props' in tree ? text((tree as Node).props.children) : ''
}
function render() {
  harness.cursor = 0
  harness.refCursor = 0
  return nodes(SharedConversationPage({ shareId: 'share-1' }))
}
function errorText() {
  const node = render().find((item) => typeof item.props.className === 'string' && item.props.className.includes('text-destructive'))
  return node ? text(node) : ''
}
function allTexts() {
  return render().map(text)
}
function propsNamed(name: string) {
  return render().map((node) => node.props[name]).filter((value) => typeof value === 'string') as string[]
}
function remount() {
  harness.states = []
  harness.refs = []
}
async function clickUnlock() {
  const button = render().find((node) => node.type === Button)
  const onClick = button?.props.onClick as (() => void) | undefined
  if (!onClick) throw new Error('unlock button missing')
  onClick()
}
async function unlockExpectingFailure() {
  await clickUnlock()
  await vi.waitFor(() => expect(errorText()).not.toBe(''))
}
async function unlockExpectingSuccess() {
  await clickUnlock()
  await vi.waitFor(() => {
    if (!render().some((node) => node.type === ChatPanelHost)) throw new Error('ChatPanelHost not rendered yet')
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  harness.states = []
  harness.refs = []
  applyAppLanguageFromSnapshot('en')
})
afterEach(() => {
  applyAppLanguageFromSnapshot('en')
})

describe('SharedConversationPage error fallbacks follow i18n', () => {
  it('unlock fallback switches with the language instead of hardcoded English', async () => {
    shareClient.unlockSharedConversation.mockRejectedValue('boom-not-an-error')
    await unlockExpectingFailure()
    expect(errorText()).toBe('Failed to unlock shared conversation')
    applyAppLanguageFromSnapshot('zh')
    expect(errorText()).toBe('解锁分享对话失败。')
  })

  it('rollback fallback switches with the language (reuses rollbackFailed)', async () => {
    shareClient.unlockSharedConversation.mockResolvedValue({ permission: 'operate', title: 'T', share: { titleSnapshot: 'TS' } })
    shared.Ctor.loadState.mockResolvedValue(shared.agent.state)
    shared.agent.rollback.mockRejectedValue('rb-not-an-error')
    await unlockExpectingSuccess()
    const panel = render().find((node) => node.type === ChatPanelHost)!
    const rollback = panel.props.onRollbackFromMessage as (index: number) => Promise<void>
    await rollback(0)
    await vi.waitFor(() => expect(errorText()).toBe('Rollback failed.'))
    applyAppLanguageFromSnapshot('zh')
    expect(errorText()).toBe('回滚失败。')
  })

  it('keeps the server-provided Error message untranslated in both languages', async () => {
    shareClient.unlockSharedConversation.mockRejectedValue(new Error('server said no'))
    await unlockExpectingFailure()
    expect(errorText()).toBe('server said no')
    applyAppLanguageFromSnapshot('zh')
    expect(errorText()).toBe('server said no')
  })

  it('passes the shared capability table so operable pages hide retry and access mode', async () => {
    shareClient.unlockSharedConversation.mockResolvedValue({ permission: 'operate', title: 'T', share: { titleSnapshot: 'TS' } })
    shared.Ctor.loadState.mockResolvedValue(shared.agent.state)
    await unlockExpectingSuccess()
    const panel = render().find((node) => node.type === ChatPanelHost)!
    expect(panel.props.capabilities).toEqual(SHARED_CONVERSATION_CHAT_CAPABILITIES)
    expect(panel.props.capabilities).toMatchObject({ retry: false, accessMode: false })
  })
})

describe('SharedConversationPage copy follows the active language', () => {
  it('locked screen title, hint, placeholder and unlock button switch with the language', () => {
    applyAppLanguageFromSnapshot('en')
    expect(allTexts()).toContain('QuickForge LAN conversation sharing')
    expect(allTexts()).toContain('If the sharer set a password, enter it below. Links without a password open automatically.')
    expect(allTexts()).toContain('Open shared conversation with password')
    expect(propsNamed('placeholder')).toContain('Password')
    remount()
    applyAppLanguageFromSnapshot('zh')
    expect(allTexts()).toContain('QuickForge 局域网对话分享')
    expect(allTexts()).toContain('如果分享者设置了密码，请输入密码。未设置密码的链接会自动打开。')
    expect(allTexts()).toContain('用密码打开分享对话')
    expect(propsNamed('placeholder')).toContain('密码')
  })

  it('default title falls back to the localized title on both languages', async () => {
    shareClient.unlockSharedConversation.mockResolvedValue({ permission: 'operate', title: '', share: { titleSnapshot: '' } })
    shared.Ctor.loadState.mockResolvedValue(shared.agent.state)
    await unlockExpectingSuccess()
    expect(allTexts()).toContain('QuickForge shared conversation')
    remount()
    applyAppLanguageFromSnapshot('zh')
    await unlockExpectingSuccess()
    expect(allTexts()).toContain('QuickForge 分享对话')
  })

  it('operable header badges, status and copy button switch with the language', async () => {
    shareClient.unlockSharedConversation.mockResolvedValue({ permission: 'operate', title: 'T', share: { titleSnapshot: 'TS' } })
    shared.Ctor.loadState.mockResolvedValue(shared.agent.state)
    await unlockExpectingSuccess()
    expect(allTexts()).toContain('High-risk operate')
    expect(allTexts()).toContain('Operating the sharer’s original conversation')
    expect(allTexts()).toContain('Copy high-risk link')
    expect(propsNamed('aria-label')).toContain('Copy high-risk share link')
    expect(propsNamed('title')).toContain('Copy high-risk share link')
    applyAppLanguageFromSnapshot('zh')
    expect(allTexts()).toContain('高危可操作')
    expect(allTexts()).toContain('正在操作分享者的原始对话')
    expect(allTexts()).toContain('复制高危链接')
    expect(propsNamed('aria-label')).toContain('复制高危分享链接')
    expect(propsNamed('title')).toContain('复制高危分享链接')
  })

  it('read-only header badges, layout note and copy button switch with the language', async () => {
    shareClient.unlockSharedConversation.mockResolvedValue({ permission: 'read', title: 'T', share: { titleSnapshot: 'TS' } })
    shared.Ctor.loadState.mockResolvedValue(shared.agent.state)
    await unlockExpectingSuccess()
    expect(allTexts()).toContain('Read-only share')
    expect(allTexts()).toContain('View only — you cannot send or edit')
    expect(allTexts()).toContain('The interface matches a regular conversation')
    expect(allTexts()).toContain('Copy link')
    expect(propsNamed('aria-label')).toContain('Copy share link')
    applyAppLanguageFromSnapshot('zh')
    expect(allTexts()).toContain('只读分享')
    expect(allTexts()).toContain('只能查看，不能发送或修改')
    expect(allTexts()).toContain('界面与正常对话保持一致')
    expect(allTexts()).toContain('复制链接')
    expect(propsNamed('aria-label')).toContain('复制分享链接')
  })

  it('keeps no hardcoded Chinese string outside comments', () => {
    const source = readFileSync(new URL('../../src/components/share/SharedConversationPage.tsx', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
    expect(source.match(/[\u4e00-\u9fff]/g)).toBeNull()
  })
})
