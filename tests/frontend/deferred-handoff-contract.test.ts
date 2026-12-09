import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const deferredSource = readFileSync(new URL('../../src/lib/deferred-session-agent.ts', import.meta.url), 'utf8')
const agentManagerSource = readFileSync(new URL('../../src/hooks/useAgentManager.ts', import.meta.url), 'utf8')
const serverAgentSource = readFileSync(new URL('../../src/lib/server-agent/prompt-actions.ts', import.meta.url), 'utf8')

describe('deferred session handoff', () => {
  it('hands the optimistic messages to createAgent', () => {
    const ensureRealAgent = deferredSource.slice(deferredSource.indexOf('private async ensureRealAgent()'))

    expect(ensureRealAgent).toContain('handoffMessages: this.state.messages')
  })

  it('asks the real agent to reuse the handed-off message instead of appending it twice', () => {
    expect(deferredSource).toContain('realAgent.prompt(message, { messageAlreadyInState: true })')
  })

  it('loads the handed-off messages into the real agent before it is attached to the view', () => {
    const applyIndex = agentManagerSource.indexOf(
      'nextAgent.state.messages = [...nextAgent.state.messages, ...options.handoffMessages]',
    )

    expect(applyIndex).toBeGreaterThan(agentManagerSource.indexOf('await ServerAgent.create('))
    expect(applyIndex).toBeLessThan(agentManagerSource.indexOf('attachTaskToView(task', applyIndex))
  })

  it('keeps the reuse path in ServerAgent.prompt', () => {
    const promptStart = serverAgentSource.indexOf('export async function serverAgentPrompt(')
    const promptSource = serverAgentSource.slice(promptStart, serverAgentSource.indexOf('core.startStateWatchdog()', promptStart))

    expect(promptSource).toContain('messageAlreadyInState')
    expect(promptSource).toContain('reusesExistingMessage')
    expect(promptSource.indexOf('reusesExistingMessage')).toBeLessThan(promptSource.indexOf('core.state.messages = [...core.state.messages, agentMessage]'))
  })
})
