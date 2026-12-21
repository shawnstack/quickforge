# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：Bot 专属置顶摘要接入（2026-12-21）

- `app-view-props`、`WindowToolbar`、`GitToolsPinnedSummary` 和胶囊接入 `BotPinnedSummary` 与 `bot-pinned-summary`；`usePinnedSummaryModel`、`useBotAwaySince` 提供实时消息快照与离开/返回边界。`ChatSurface`、`MessageList`、`chat-surface-types`、`bot-summary-navigation` 支持跨窗口回看，`useBotReflectionTimeline` 与聊天共享。已同步组件及 hooks Wiki。
- 新增 bot-pinned-summary、bot-away-since、bot-summary-navigation 三组测试，相关前端 48 文件 515 例、TypeScript、改动文件 ESLint、Wiki 和差异检查通过。提交前独立验证自省快照，合并后复跑 15 文件 113 例通过。自省和侧栏/摘要分两笔提交至 dev。未重建当前运行版本；下一步加载新版前后端后可实机验收五态、切换及回看，无需启动真实心跳。

