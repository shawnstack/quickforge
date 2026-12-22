# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：QuickForge API 子会话协作可靠性（2026-12-22）

- 改动 `skills/quickforge-api` 命令、预览、帮助和使用说明，新增 `scripts/lib/session-result.mjs`；`server/routes/session-view.mjs` 冷读后复查内存。覆盖 `tests/skills/qf-api-{cli,collab}.test.mjs` 和 `tests/server/routes/session-view.test.mjs`，同步两处 Wiki。
- 34 + 76 例、类型检查、改动文件 ESLint 和 Wiki 严格校验通过。无实施阻塞，未提交、未运行真实模型或实际部署；后续由派发方复核。最新轮定位依赖已有消息序号与时间，不是永久 ID；超长尾窗无法确定边界时不报成功。详见 `.bot/inbox-from-agents/20261221-collab-2305.md`（Git 忽略）。

