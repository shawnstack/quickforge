# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮补充：后台命令回调消息隐藏（2026-11-30）

- 用户确认范围：只处理 `details.quickforgeBackgroundCommand` 标记的后台命令完成回调消息。
- 已修复：回调消息继续留在消息数组中，但不再渲染为 `UserMessage`；消息动作装饰和等待气泡也跳过它。
- 验证：相关 3 个前端测试文件、85 例通过；`npx tsc -b` 通过；`git diff --check` 通过。
- 未提交、未发布；未扩大到 goal/心跳/压缩消息。

