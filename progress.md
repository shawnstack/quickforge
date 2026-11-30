# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## 后台命令回调消息不显示为用户气泡（2026-11-30）

- 用户确认范围：只处理 `details.quickforgeBackgroundCommand` 标记的后台命令完成回调，不扩展到 goal/心跳/压缩。
- 修复：消息数组继续保留回调消息，但 `content-parts` / `MessageList` 不再将它渲染成 `UserMessage`；消息动作装饰和等待气泡也不再把它当成真实用户消息。
- 验证：后台回调相关 3 个前端测试文件、85 例通过；`npx tsc -b` 通过；`git diff --check` 通过。

