import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const surfaceSource = readFileSync(
  new URL('../../src/components/chat/surface/ChatSurface.tsx', import.meta.url),
  'utf8',
)
const mascotControlsSource = readFileSync(
  new URL('../../src/components/chat/surface/ChatComposerControls.tsx', import.meta.url),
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

  it('ChatSurface 将 Goal 行和候选下一步意图状态传给吉祥物 wrapper', () => {
    expect(surfaceSource).toContain('goalStripOccupiesRow = Boolean(')
    expect(surfaceSource).toContain('goalStripOccupiesRow={goalStripOccupiesRow}')
    expect(surfaceSource).toContain('hasCandidateNextIntents={Boolean(candidateNextIntents)}')
  })

  it('吉祥物 wrapper 的 top 随占行切换：Goal 条占行时上移到条顶，否则回编辑器顶', () => {
    expect(mascotControlsSource).toContain(
      "goalStripOccupiesRow ? '-top-[2.375rem]' : 'top-0'",
    )
    expect(mascotControlsSource).toContain(
      "'pointer-events-none absolute right-4 z-10 -translate-y-[80%] transition-[top]'",
    )
  })

  it('下一步意图候选存在时由输入框文字状态决定吉祥物位置', () => {
    expect(mascotControlsSource).toContain('if (!goalStripOccupiesRow && hasCandidateNextIntents)')
    expect(mascotControlsSource).toContain("composerHasText ? 'top-0' : '-top-[2.375rem]'")
  })

  it('上移量与条的几何保持同步（条高 2rem + 下边距 0.375rem = 2.375rem）', () => {
    expect(goalCss).toContain('height: 2rem;')
    expect(goalCss).toContain('margin: 0 auto 0.375rem;')
    expect(mascotControlsSource).toContain('-top-[2.375rem]')
  })
})
