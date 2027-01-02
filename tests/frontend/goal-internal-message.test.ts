import { expect, it } from 'vitest'
import { isGoalInternalUserMessage } from '../../src/components/chat/panel-decoration/goal-internal-message'

it.each(['execution', 'planning'])('recognizes durable %s metadata after history restore', (kind) => {
  const message = { role: 'user', content: 'arbitrary text', metadata: { quickforgeGoalRun: kind } }
  expect(isGoalInternalUserMessage(JSON.parse(JSON.stringify(message)))).toBe(true)
})

it.each([undefined, null, {}, [], 'execution', { quickforgeGoalRun: 'unknown' }, { quickforgeGoalRun: true }])('does not hide missing or malformed metadata %j', (metadata) => {
  expect(isGoalInternalUserMessage({ role: 'user', content: '继续执行目标（第 2/8 轮）', metadata })).toBe(false)
})

it.each(['assistant', 'toolResult', 'user-with-attachments'])('never hides non-internal role %s', (role) => {
  expect(isGoalInternalUserMessage({ role, metadata: { quickforgeGoalRun: 'execution' } })).toBe(false)
})
