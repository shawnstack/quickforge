import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const agentManagerSource = readFileSync(new URL('../../server/agent-session-lifecycle.mjs', import.meta.url), 'utf8')
const useChatActionsSource = readFileSync(new URL('../../src/hooks/useChatActions.ts', import.meta.url), 'utf8')

function forkBlock() {
  const start = useChatActionsSource.indexOf('const forkFromMessage = useCallback')
  expect(start, 'forkFromMessage must exist').toBeGreaterThan(-1)
  return useChatActionsSource.slice(start, useChatActionsSource.indexOf('const retryFromMessage = useCallback'))
}

/** The end of createAgent: from in-memory registration to the return. Comment
 *  lines are dropped so prose about events can neither satisfy nor violate the
 *  assertions below. */
function createAgentTailCode() {
  const start = agentManagerSource.indexOf('agentSessions.set(sessionId, session)')
  expect(start, 'createAgent must register the session').toBeGreaterThan(-1)
  const tail = agentManagerSource
    .slice(start, start + 2500)
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('//'))
    .join('\n')
  return tail.slice(0, tail.indexOf('return session'))
}

describe('forked session visibility', () => {
  it('persists a preseeded session during create so it reaches the session index', () => {
    const tail = createAgentTailCode()

    expect(tail).toContain('messages.length > 0')
    expect(tail).toContain("typeof config.persistedStateJson !== 'string'")
    expect(tail).toContain('await persistSession(session)')
  })

  it('does not consume a stateVersion or emit an event at creation time', () => {
    expect(createAgentTailCode()).not.toContain('emitSessionEvent')
  })

  it('refreshes the session list after forking, not gated on local storage', () => {
    const block = forkBlock()

    expect(block).toContain('generateForkTitle(messages)')
    expect(block).toContain('refreshSessions({ broadcast: true })')

    expect(block).not.toContain('if (storage)')
    expect(block).not.toContain('storageRef.current')
  })

  it('lets createAgent own the refresh instead of duplicating it in fork', () => {
    expect(forkBlock()).toContain('refreshSessions: false')
  })
})
