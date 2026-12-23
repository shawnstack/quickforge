# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：子 Agent 与 Workflow 异常成果交接（2026-12-23）

- 最新要求：异常交接上限 50000 字符，短段给长段让额；脚本正常返回的 JSON 不占交接段预算。修改 `failure-handoff.mjs`、`trace-summary.mjs`、子任务 runner、两组 handoff 测试和 Wiki。追加验证 90/90、改动文件 ESLint、Wiki 严格检查及 192 步边界通过。与异常交接修复一起提交到 dev。

- 目标达成：子任务按模型真实终态判定，异常正文交接已有证据，Workflow 保留 null 和结果 JSON。失败、超时、父取消及提前返回统一停止调度，有界收尾，不自动恢复用户取消的运行。
- 改动：`server/agent-{subagent,workflow}-runner.mjs`、`server/subagent/{failure-handoff,progress-report}.mjs`、`server/workflow/trace-summary.mjs`、共用脱敏 `server/utils/redact-sensitive-text.mjs` 与 `server/dreaming/collect.mjs`、两组新增 handoff 测试及 `docs/wiki/server/README.md`。
- 验证：定向 33 个测试文件 333/333 通过，改动文件 ESLint、`npm run check:wiki:strict` 通过；未跑全量构建、未重启。后续加载新版服务端后可用真实任务观察；交接按字符预算取摘录，超过 250ms 的迟到终态不再修改快照。其他会话的默认值调整不纳入本次提交。

