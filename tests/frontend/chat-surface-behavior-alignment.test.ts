import { readFileSync } from 'node:fs'
import { readAppSource } from './helpers/app-source'
import { describe, expect, it, vi } from 'vitest'
import { readAgentSnapshot } from '../../src/components/chat/surface/ChatSurface'
import type { Agent, AgentMessage } from '../../src/components/chat/surface/ChatTypes'

const chatSurfaceSource = readFileSync(new URL('../../src/components/chat/surface/ChatSurface.tsx', import.meta.url), 'utf8')
const messageEditorSource = readFileSync(new URL('../../src/components/chat/surface/MessageEditor.tsx', import.meta.url), 'utf8')
const hostSource = readFileSync(new URL('../../src/components/chat/ChatPanelHost.tsx', import.meta.url), 'utf8')

function fakeAgent(messages: AgentMessage[], model: { id: string; provider: string }): Agent {
  return {
    state: {
      systemPrompt: '',
      model,
      thinkingLevel: 'off',
      tools: [],
      messages,
      isStreaming: false,
      pendingToolCalls: new Set<string>(),
    },
    subscribe: vi.fn(() => () => {}),
    abort: vi.fn(),
    prompt: vi.fn(async () => {}),
  } as unknown as Agent
}

describe('model refresh through chatPanelRevision', () => {
  it('re-reads the live agent state, so an in-place model switch lands in the next snapshot', () => {
    const agent = fakeAgent([{ role: 'user', content: 'hi', timestamp: 1 }], { id: 'old-model', provider: 'anthropic' })
    expect(readAgentSnapshot(agent).model?.id).toBe('old-model')

    agent.state.model = { id: 'new-model', provider: 'openai' }
    expect(readAgentSnapshot(agent).model?.id).toBe('new-model')
  })

  it('wires the host revision into a snapshot-refresh effect on the surface', () => {
    expect(hostSource).toContain('chatPanelRevision={revision}')
    expect(chatSurfaceSource).toContain('if (!agent || chatPanelRevision === undefined) return')
    expect(chatSurfaceSource).toContain('}, [chatPanelRevision, agent, syncSnapshot])')
    expect(chatSurfaceSource).toContain('if (!isSnapshotRefreshEvent(event.type)) return')
    expect(chatSurfaceSource).toContain('if (isStreamingDeltaEvent(event.type)) {')
    expect(chatSurfaceSource).toContain('scheduleStreamSync()')
    expect(chatSurfaceSource).toContain('flushStreamSync()')
  })
})

describe('composer mount autofocus', () => {
  it('focuses the textarea once on mount (legacy firstUpdated), never per render', () => {
    expect(messageEditorSource).toMatch(/useEffect\(\(\) => \{\s*textareaRef\.current\?\.focus\(\)\s*\}, \[\]\)/)
  })
})

describe('onInitialRenderReady barrier', () => {
  it('initializes after the surface paint settles (updateComplete + afterPaint semantics)', () => {
    expect(hostSource).toMatch(/const initializePanel = new Promise<void>\(\(resolve\) => \{\s*window\.requestAnimationFrame\(\(\) => \{\s*window\.requestAnimationFrame\(\(\) => resolve\(\)\)\s*\}\)\s*\}\)/)
    expect(hostSource).not.toContain('const initializePanel = Promise.resolve()')
    expect(hostSource).toContain('scheduleAfterPaint(() => {')
  })
})

describe('auto-scroll ownership', () => {
  it('does not keep a ChatSurface scroll listener; host scroll-sync owns follow', () => {
    expect(chatSurfaceSource).not.toContain('distanceFromBottom < 10')
    expect(chatSurfaceSource).not.toContain('lastScrollTopRef')
    expect(chatSurfaceSource).toContain("scrollOwnerRef.current?.apply({ kind: 'tail' })")
    expect(chatSurfaceSource).not.toContain('messageWindow.atTail &&')
  })

  it('lets the surface own the follow flag and the tail edge', () => {
    expect(chatSurfaceSource).toContain('isFollowing: () => autoScrollRef.current')
    expect(chatSurfaceSource).toContain('coversTail: () => windowController.coversTail()')
    expect(hostSource).toContain('getFollowing: () => surfaceRef.current?.isFollowing() ?? true')
    expect(hostSource).toContain('canFollowTail: () => surfaceRef.current?.coversTail() ?? true')
  })
})

describe('message windowing is on by default', () => {
  it('constructs the controller with its default (windowing) configuration', () => {
    expect(chatSurfaceSource).toContain('createMessageWindow()')
    expect(chatSurfaceSource).not.toContain('createMessageWindow({ enabled: false })')
    expect(chatSurfaceSource).toContain('getWindowMessages: () => committedWindowRef.current.messages')
    expect(chatSurfaceSource).toContain('getWindowStart: () => committedWindowRef.current.start')
  })

  it('replaces turn-navigation DOM lookups with a window move before measuring', () => {
    const turnNavigationSource = readFileSync(
      new URL('../../src/components/chat/turn-navigation.ts', import.meta.url),
      'utf8',
    )
    expect(turnNavigationSource).toMatch(
      /if \(showMessageIndex\) void showMessageIndex\(turn\.messageIndex\)\.then\(finish, finishProgrammaticScroll\)/,
    )
  })
})

describe('streaming code-block gate', () => {
  const messageListSource = readFileSync(new URL('../../src/components/chat/surface/MessageList.tsx', import.meta.url), 'utf8')
  const assistantMessageSource = readFileSync(new URL('../../src/components/chat/surface/AssistantMessage.tsx', import.meta.url), 'utf8')

  it('renders the streaming row as the same keyed list child its committed form becomes', () => {
    expect(messageListSource).toContain('createRenderKeyIndex(messages)')
    expect(messageListSource).toContain('renderKeys.appendKey(streamingAssistant)')
    expect(messageListSource).toContain('...committedRows')
    expect(messageListSource).toContain('key={streamingRowKey}')
    expect(messageListSource).not.toContain('AssistantStreamingContext')
  })

  it('marks the streaming row from inside AssistantMessage instead of a row wrapper', () => {
    expect(assistantMessageSource).toContain('const surfaceStreaming = useAssistantStreaming()')
    expect(assistantMessageSource).toContain('<AssistantStreamingContext.Provider value={surfaceStreaming || isStreaming}>')
    expect(chatSurfaceSource).toContain('className="qf-streaming-message mb-3 flex flex-col gap-3"')
    expect(chatSurfaceSource).toContain('streamingAssistant={rendersStreamingRow ? streamingAssistant : undefined}')
  })
})

describe('stable surface key across Deferred→Real promotion', () => {
  const appSource = readAppSource()

  it('keys the surface by runtime scope id so promotion updates in place', () => {
    expect(hostSource).toContain('key={agentRuntimeScopeId ?? agent.sessionId}')
    expect(hostSource).not.toContain('key={agent.sessionId}')
    expect(appSource).toContain('agentRuntimeScopeId={agentManager.currentRuntimeScopeId}')
  })
})

describe('reading anchor across background history hydration', () => {
  it('captures the anchor at replace time, not at request time', () => {
    const serverAgentSource = readFileSync(new URL('../../src/lib/server-agent/history-reconcile.ts', import.meta.url), 'utf8')
    expect(serverAgentSource).toContain('async function hydrateFullHistory(core: ServerAgentCore, beforeReplace?')
    expect(serverAgentSource).toContain('const cancelAnchor = beforeReplace?.()')
    const callbackIndex = serverAgentSource.indexOf('const cancelAnchor = beforeReplace?.()')
    const swapIndex = serverAgentSource.indexOf("core.applyLog({ kind: 'snapshot', baseSeq: 0, messages: all })", callbackIndex)
    expect(swapIndex).toBeGreaterThan(callbackIndex)
  })

  it('measures the anchor delta against the viewport offset captured before the prepend', () => {
    const anchorSource = readFileSync(new URL('../../src/components/chat/scroll-anchor.ts', import.meta.url), 'utf8')
    expect(anchorSource).toContain('offsetFromTop: matchedTop - containerTop')
    expect(anchorSource).toContain('const delta = (retained.getBoundingClientRect().top - containerTop) - anchor.offsetFromTop')
    const scrollOwnerSource = readFileSync(new URL('../../src/components/chat/scroll-owner.ts', import.meta.url), 'utf8')
    expect(scrollOwnerSource).toContain('anchoredScrollTop(container, anchor, { requireMessageIndex: true })')
    expect(scrollOwnerSource).toContain('if (!retained) return \'blocked\'')
    expect(scrollOwnerSource).toContain('if (anchor.messageIndex !== undefined && !indexedRow) return \'blocked\'')
    expect(chatSurfaceSource).toContain("apply({ kind: 'anchor', anchor })")
    expect(chatSurfaceSource).not.toContain('container.scrollHeight - heightBefore')
  })

  it('identifies the anchor by absolute message index, falling back to ordinal', () => {
    const anchorSource = readFileSync(new URL('../../src/components/chat/scroll-anchor.ts', import.meta.url), 'utf8')
    expect(anchorSource).toContain('messageIndex: anchor.dataset.messageIndex')
    expect(anchorSource).toContain('ordinal: matchedIndex')
    expect(anchorSource).toContain('if (byIndex) return byIndex')
  })

  it('captures the reading anchor right before the older page lands, not at request time', () => {
    expect(hostSource).toContain('captureScrollAnchor')
    expect(hostSource).toContain('surfaceRef.current?.captureScrollAnchor()')
    const surfaceSource = readFileSync(new URL('../../src/components/chat/surface/ChatSurface.tsx', import.meta.url), 'utf8')
    expect(surfaceSource).toContain('pendingAnchorRef.current = captured')
  })

  it('guards the deferred anchor release for non-DOM consumers', () => {
    const serverAgentSource = readFileSync(new URL('../../src/lib/server-agent/history-reconcile.ts', import.meta.url), 'utf8')
    expect(serverAgentSource).toContain("typeof window !== 'undefined'")
  })
})

describe('readiness is republished on view reactivation', () => {
  it('publishes readiness from exactly one place, called by mount and by reactivation', () => {
    expect(hostSource).toContain('const publishViewReady = () => {')
    expect(hostSource.match(/onInitialRenderReady\?\.\(sessionId\)/g)).toHaveLength(1)
    expect(hostSource.match(/scheduleAfterPaint\(/g)).toHaveLength(1)
    expect(hostSource).toMatch(/decorateFnRef\.current\?\.\(\)[\s\S]{0,600}?publishViewReady\(\)\s*\n\s*\},/)
  })

})

describe('structural release ownership (no pre-release outside the boundary)', () => {
  it('lets ProcessGroupReleaseBoundary own messages_replaced releases with same-commit re-fold', () => {
    expect(hostSource).not.toMatch(/releaseStreamingProcessGroups\s*\(/)
    expect(hostSource).toContain('onProcessGroupsReleased={requestSurfaceDecorateNow}')
    expect(chatSurfaceSource).toContain('if (released) this.props.onReleased?.()')
  })
})
