# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：模型调用统一无损自动重试（2026-12-28）

- 当前目标：评审并落地 QuickForge 调用模型链路的无损自动重试，消除 HTTP 200 后首包前 SSE 错/断流未重试、双层重试乘法叠加、SDK 退避不可取消、429 余额耗尽误重试与辅助调用吞错/空输出问题。
- 后端改动：`server/ai-stream-retry.mjs`（新增）、`server/ai-http-log-recorder.mjs`（新增）、`server/ai-http-logger.mjs`、`server/ai-provider-options.mjs`、`server/conversation-compaction.mjs`、`server/routes/agent-profiles.mjs`、`server/scheduled-task-instruction-parser.mjs`、`server/routes/workspace-git-service.mjs`、`server/session-utils.mjs`。
- 测试与文档：`tests/server/ai-stream-retry.test.mjs`（新增）、`tests/server/ai-http-logger.retry.test.mjs`（新增）、`tests/server/ai-http-logger.test.mjs`、`tests/server/conversation-compaction.test.mjs`、`tests/server/routes/ai-timeout-budgets.test.mjs`；同步更新 `docs/wiki/server/README.md` 与 `docs/wiki/server/routes/README.md`。
- 顺手修复：补齐 `tests/server/subagent-failure-handoff.test.mjs` 与 `tests/server/routes/agent.goal.test.mjs` 的 `logger.child` mock；更新 `tests/frontend/focus-ring-invariant.test.ts` 中 `WebPreviewToolbar.tsx` 的 URL 输入框豁免路径；将 `src/components/preview/{AgentBrowserSnapshotStage,BrowserActionHistoryPanel,WebPreviewContent,WebPreviewToolbar}.tsx` 中 12 处透明度语义色类名收敛到白名单。
- 验证状态：全量 `npm run test` **809 / 809** 测试文件、**7760** 项测试全部通过（2 skipped）；全部改动/新增文件 `eslint` 0 errors / 0 warnings；`npx tsc -b` 通过；`npm run check:wiki:strict` 通过（0 bad / 0 unresolved）。
- 未提交事项：所有改动保留在工作区（工作区同时包含上一轮未提交的 AI 浏览器持久化改动与本轮模型重试改动），尚未执行 git commit。
- 下一步：如需提交可按需分批或整批 commit；如需继续扩展到有损/策略性恢复（如 Context Overflow 自动压缩重发 1 次，或已输出部分内容后重置草稿重连），需另行确认产品策略再实施。
