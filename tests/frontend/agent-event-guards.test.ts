import { describe, expect, it } from 'vitest'
import {
  isBackgroundTaskStatus,
  isBotHeartbeatNotification,
  isScheduledTaskNotification,
  isScheduledTaskStarted,
} from '../../src/lib/agent-event-guards'

describe('isBackgroundTaskStatus', () => {
  it.each(['idle', 'running', 'error', 'aborted'])('accepts the %s status', (status) => {
    expect(isBackgroundTaskStatus(status)).toBe(true)
  })

  it.each(['done', 'RUNNING', '', 'finished', null, undefined, 0, {}])('rejects %s', (value) => {
    expect(isBackgroundTaskStatus(value)).toBe(false)
  })
})

describe('event type guards', () => {
  const cases = [
    ['scheduled_task_notification', isScheduledTaskNotification],
    ['bot_heartbeat_notification', isBotHeartbeatNotification],
    ['scheduled_task_started', isScheduledTaskStarted],
  ] as const

  it.each(cases)('%s only matches its own type', (type, guard) => {
    expect(guard({ type })).toBe(true)
    for (const other of cases) {
      if (other[0] === type) continue
      expect(guard({ type: other[0] })).toBe(false)
    }
  })

  it.each(cases)('%s rejects unrelated shapes', (_type, guard) => {
    expect(guard({})).toBe(false)
    expect(guard({ type: undefined })).toBe(false)
    expect(guard({ type: 'message_end' })).toBe(false)
    expect(guard({ type: 42 })).toBe(false)
  })

  it('does not look at any other field', () => {
    expect(isBotHeartbeatNotification({ type: 'bot_heartbeat_notification', botId: 1, sessionId: 'x', status: 'error' })).toBe(true)
    expect(isBotHeartbeatNotification({ type: 'bot_heartbeat_notification', botId: null })).toBe(true)
  })
})
