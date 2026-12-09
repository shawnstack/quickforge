import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const newChatStateSource = readFileSync(new URL('../../src/hooks/useNewChatEmptyState.ts', import.meta.url), 'utf8')

describe('new chat empty state', () => {
  it('requires the absence of a session, not just an empty message list', () => {
    const start = newChatStateSource.indexOf('const showNewChatEmptyState =')
    expect(start).toBeGreaterThan(-1)

    const declaration = newChatStateSource.slice(start, start + 600)

    expect(declaration).toContain('(agent?.state.messages.length ?? 0) === 0')
    expect(declaration).toContain('!currentSessionId')
  })
})
