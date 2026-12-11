import { memo } from 'react'
import {
  buildGoalIterationDivider,
  goalIterationIcon,
  readGoalIterationMarker,
} from '../panel-decoration/goal-iteration-divider'

/**
 * React 原生 Goal 轮次分隔线：直接复用 `goal-iteration-divider.ts` 的校验与文案规则，
 * 随 `UserMessage` / `AssistantMessage` 同帧渲染并配合 CSS `order: 3` 位于消息行末尾。
 */
export const GoalIterationDivider = memo(function GoalIterationDivider({ details }: { details: unknown }) {
  const marker = readGoalIterationMarker(details)
  if (!marker) return null
  const { text, warning } = buildGoalIterationDivider(marker)
  const icon = goalIterationIcon(warning)
  return (
    <div className="quickforge-goal-iteration-divider" data-qf-react-goal-divider="true">
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: icon.circle + icon.mark }}
      />
      <span>{text}</span>
    </div>
  )
})
