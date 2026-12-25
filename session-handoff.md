# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：Bot 运行详情入口接线（2026-12-25）

- 已完成：修复 `useAppViewProps` 未将 `onOpenBotProcess` 传给 `WindowToolbar` 的问题；恢复 `onSetWorkspaceInspectorOpenScopeId` 接线。
- 已保留：Bot 详情入口使用当前轮最近的 user 消息作为 anchor；打开后的 `bot-process` Inspector 订阅 `message_start` / `message_update`，运行中即时刷新。
- 验证：Bot 详情入口与运行中刷新测试 20/20、定向 ESLint、`npx tsc -b --pretty false`、代码差异空白检查通过。
- 注意：工作区仍有其它并行 Browser/Bot/Goal v2 改动，本轮未处理、未提交；未手工修改 `dist/`。
