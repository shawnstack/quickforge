import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const surfaceSource = readFileSync(
  new URL('../../src/components/chat/surface/ChatSurface.tsx', import.meta.url),
  'utf8',
)
const stripSource = readFileSync(
  new URL('../../src/components/chat/surface/GoalControlStrip.tsx', import.meta.url),
  'utf8',
)
const goalCss = readFileSync(
  new URL('../../src/styles/chat/goal-workflow.css', import.meta.url),
  'utf8',
)

describe('goal 控制条不被输入框上方的吉祥物遮挡', () => {
  it('占行判据与 GoalControlStrip 同源：同一个 buildGoalControlStripView', () => {
    expect(surfaceSource).toContain('buildGoalControlStripView(goalState)')
    expect(stripSource).toContain('buildGoalControlStripView(goal)')
  })

  it('吉祥物 wrapper 的 top 随占行切换：Goal 条或下一步意图条占行时上移到条顶，无条时回编辑器顶', () => {
    expect(surfaceSource).toContain("goalStripOccupiesRow || Boolean(visibleNextIntents) ? '-top-[2.375rem]' : 'top-0'")
    expect(surfaceSource).toContain(
      "'pointer-events-none absolute right-4 z-10 -translate-y-[80%] transition-[top]'",
    )
  })

  it('上移量与条的几何保持同步（条高 2rem + 下边距 0.375rem = 2.375rem）', () => {
    expect(goalCss).toContain('height: 2rem;')
    expect(goalCss).toContain('margin: 0 auto 0.375rem;')
    expect(surfaceSource).toContain('-top-[2.375rem]')
  })
})
