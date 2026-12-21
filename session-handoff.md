# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：Bot 私有自省首版（2026-12-21）

- 已接入 `server/bot-reflection*.mjs`、`bots.mjs`、`bot-runner.mjs`、`agent-run-orchestration.mjs`、`global-memory.mjs`、`routes/bots.mjs`、`src/components/bots/`、i18n、5 份测试及 Wiki。独立配置、定时/手动、分析、建议、确认、忽略和恢复，细节在 `docs/wiki/server/bots.md` §4.4。
- 相关 41 文件 407 例通过，tsc -b、全量 ESLint、Wiki 严格检查、差异检查通过。仅使用模拟模型，未动真实 Bot、未重启服务。与前一轮心跳详情固定高度和 `docs/design/bot-reflection-cycle.svg` 一并提交至 dev。
- 下一步：加载新版服务与前端后，可由用户选一个 Bot 在「仅建议」模式手动试用。首版报告只在设置中查看；事件触发、自动重写脚本/心跳、跨 Bot 分享、吉祥物动画等未纳入。报告与快照在服务端单独留存，不纳入现有 Bot 备份。

