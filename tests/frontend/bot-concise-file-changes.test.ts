// @vitest-environment jsdom
import { createElement, act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BOT_CHAT_CAPABILITIES,
  QUICKFORGE_CHAT_CAPABILITIES,
  SHARED_CONVERSATION_CHAT_CAPABILITIES,
} from '../../src/lib/chat-capabilities'
import { AssistantArtifactCards } from '../../src/components/chat/surface/AssistantArtifactCards'
import { closeActiveOpenMenu } from '../../src/components/chat/panel-decoration/assistant-artifact-open-menu'
import { syncAssistantArtifactCard } from '../../src/components/chat/panel-decoration/assistant-artifact-card'
import type { TurnArtifactCardPlan } from '../../src/components/chat/surface/artifact-turn-model'
import type { MessageActionsConfig } from '../../src/components/chat/surface/message-actions-context'

function sourceOf(relativePath: string) {
  return readFileSync(`src/${relativePath}`, 'utf8')
}

function turnPlan(): TurnArtifactCardPlan {
  return {
    turnKey: 'u:0',
    presented: [{ source: 'present_files', path: 'notes/report.md', kind: 'markdown', preview: true } as TurnArtifactCardPlan['presented'][number]],
    changed: [{ source: 'write_file', path: 'notes/a.md', kind: 'markdown', addedLines: 3, removedLines: 1 } as TurnArtifactCardPlan['changed'][number]],
    total: { added: 3, removed: 1 },
    hasDiff: true,
    turnIds: ['turn-1'],
    rollbackKey: 'turn-1',
  }
}

function actionsConfig(): MessageActionsConfig {
  return {
    readOnly: false,
    historyActionsDisabled: false,
    allowRollback: false,
    allowRetry: false,
    disableFork: false,
    onCopyAnswer: vi.fn(),
    onRollbackFromMessage: vi.fn(),
    onRetryFromMessage: vi.fn(),
    onForkFromMessage: vi.fn(),
    onOpenFilePreview: vi.fn(),
    onRollbackTurn: vi.fn(),
    onReviewFileChanges: vi.fn(),
    onRevealFile: vi.fn(),
  }
}

function buildArtifactPanel() {
  const panel = document.createElement('div')
  const userElement = document.createElement('div')
  const toolElement = document.createElement('div')
  const presentElement = document.createElement('div')
  const assistantElement = document.createElement('div')
  panel.append(userElement, toolElement, presentElement, assistantElement)
  const messages = [
    { role: 'user', content: '改一下' },
    {
      role: 'toolResult',
      toolName: 'write_file',
      toolCallId: 'call-1',
      content: [],
      details: { path: 'notes/a.md', turnId: 'turn-1', diff: { addedLines: 3, removedLines: 1 } },
    },
    {
      role: 'toolResult',
      toolName: 'present_files',
      toolCallId: 'call-2',
      content: [],
      details: { files: [{ path: 'notes/report.md', kind: 'markdown' }] },
    },
    { role: 'assistant', content: [{ type: 'text', text: '好了' }] },
  ]
  return {
    panel,
    messages,
    displayEntries: messages.map((message) => ({ message })),
    messageElements: [userElement, toolElement, presentElement, assistantElement],
  }
}

describe('bot 模式不显示文件变更产物卡', () => {
  it('bot 档关掉 fileChanges，普通对话与分享页保持开启', () => {
    expect(BOT_CHAT_CAPABILITIES.fileChanges).toBe(false)
    expect(QUICKFORGE_CHAT_CAPABILITIES.fileChanges).toBe(true)
    expect(SHARED_CONVERSATION_CHAT_CAPABILITIES.fileChanges).toBe(true)
  })

  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      closeActiveOpenMenu()
    })
    act(() => root.unmount())
    container.remove()
    vi.restoreAllMocks()
  })

  function renderRow(node: ReactNode) {
    act(() => { root.render(node) })
  }

  it('fileChanges=false 时只留 present_files 单文件卡，文件变更卡与撤销/审查入口消失', () => {
    renderRow(createElement(AssistantArtifactCards, {
      scopeKey: 'bot-card',
      plan: turnPlan(),
      rolledBack: false,
      config: { ...actionsConfig(), fileChanges: false },
    }))
    expect(container.querySelector('[data-quickforge-artifact-card="file"]')).not.toBeNull()
    expect(container.querySelector('[data-quickforge-artifact-card="changed"]')).toBeNull()
    expect(container.querySelector('[data-quickforge-action="rollback"]')).toBeNull()
    expect(container.querySelector('.quickforge-assistant-artifact-card-review')).toBeNull()
    expect(container.textContent).not.toContain('file(s) changed')
  })

  it('普通对话（fileChanges 缺省）仍渲染文件变更卡与撤销入口', () => {
    renderRow(createElement(AssistantArtifactCards, {
      scopeKey: 'standard-card',
      plan: turnPlan(),
      rolledBack: false,
      config: actionsConfig(),
    }))
    expect(container.querySelector('[data-quickforge-artifact-card="file"]')).not.toBeNull()
    expect(container.querySelector('[data-quickforge-artifact-card="changed"]')).not.toBeNull()
    expect(container.textContent).toContain('file(s) changed')
    expect(container.querySelector('[data-quickforge-action="rollback"]')).not.toBeNull()
  })

  it('DOM 兜底路径 hideFileChanges 时不插变更卡，present_files 单文件卡照常插', () => {
    const hidden = buildArtifactPanel()
    syncAssistantArtifactCard({
      panel: hidden.panel,
      displayEntries: hidden.displayEntries as never,
      messageElements: hidden.messageElements,
      messages: hidden.messages as never,
      streaming: false,
      hideFileChanges: true,
    })
    expect(hidden.panel.querySelector('[data-quickforge-artifact-card="changed"]')).toBeNull()
    expect(hidden.panel.querySelector('[data-quickforge-artifact-card="file"]')).not.toBeNull()

    const shown = buildArtifactPanel()
    syncAssistantArtifactCard({
      panel: shown.panel,
      displayEntries: shown.displayEntries as never,
      messageElements: shown.messageElements,
      messages: shown.messages as never,
      streaming: false,
    })
    expect(shown.panel.querySelector('[data-quickforge-artifact-card="changed"]')).not.toBeNull()
    expect(shown.panel.querySelector('[data-quickforge-artifact-card="file"]')).not.toBeNull()
  })
})

describe('bot 模式文件变更收敛的接线', () => {
  it('能力位经 surface-props 进 MessageActionsConfig，产物卡组件按它跳过变更卡', () => {
    expect(sourceOf('components/chat/panel-host/surface-props.ts')).toContain('fileChanges: effectiveCapabilities.fileChanges')
    expect(sourceOf('components/chat/surface/message-actions-context.ts')).toContain('fileChanges?: boolean')
    const cards = sourceOf('components/chat/surface/AssistantArtifactCards.tsx')
    expect(cards).toContain('const showFileChanges = config.fileChanges !== false')
    expect(cards).toContain('{showFileChanges && plan.changed.length > 0 ? (')
  })

  it('DOM 兜底路径拿同一个能力位', () => {
    expect(sourceOf('components/chat/panel-host/composer-controllers.ts')).toContain('hideFileChanges: !props.capabilities.fileChanges')
    expect(sourceOf('components/chat/panel-decoration/message-actions.ts')).toContain('hideFileChanges = false')
    expect(sourceOf('components/chat/panel-decoration/message-actions.ts')).toMatch(/syncAssistantArtifactCard\(\{[\s\S]*?hideFileChanges,/)
    expect(sourceOf('components/chat/panel-decoration/assistant-artifact-card.ts')).toContain('deps.hideFileChanges')
  })

  it('bot 语境下右侧检查器隐藏 files/review，并忽略 review 请求', () => {
    const inspector = sourceOf('components/workspace/WorkspaceInspector.tsx')
    expect(inspector).toContain("(!hideFileChanges || (item.kind !== 'files' && item.kind !== 'review'))")
    expect(inspector).toContain('useInspectorTabsState({ project, sessionId, canUseTerminal, hideFileChanges, sideChatEnabled })')
    expect(inspector).toContain("if (request.kind === 'review' && !hideFileChanges) {")
    expect(inspector).toContain("!(hideFileChanges && (request.kind === 'review' || request.kind === 'files'))")
    const viewProps = sourceOf('components/app/app-view-props.ts')
    expect(viewProps).toContain('const hideFileChanges = botMode || isBotProject(agentManager.currentToolProject)')
    expect(viewProps).toContain('hideFileChanges,')
    expect(viewProps).toContain('titleGitStatus: hideFileChanges ? undefined : gitState.titleGitStatus')
  })

  it('bot 语境下不自动弹右侧预览、不拉 composer 分支', () => {
    expect(sourceOf('hooks/useArtifactPreviewActions.ts')).toContain('if (!projectId || isBotProject(project) || !sessionId || sessionId !== currentSessionId) return')
    expect(sourceOf('components/chat/ChatPanelHost.tsx')).toContain('if (sideChatMode || botProject) {')
  })
})
