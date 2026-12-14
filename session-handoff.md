# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：`run_command` 评审与 P1 + 选定 P2 修复（2026-12-14）

> **从这里接**：已完成命令执行工具全链路评审，并按用户确认范围落地全部 P1（#5 `isError` 透传与非 0 退出码状态统一、#6 `backgroundTasks` 淘汰不驱逐运行中任务、#7 Subagent 禁后台模式、#8 命令日志防撞名/异步错误回写/关闭防挂起、#9 统一终止收口与 `<task-notification>` 错误字段、#10 直调端点禁后台模式并绑定 HTTP 断连 signal）以及 4 项 P2（移除 `commonDetails` 5 个冗余别名字段、合并重复进程树终止并消除 `once` 监听器残留、跨分片 UTF-8/Windows GB18030 解码与增量 `\r` 预览缓冲、清理函数体内注释）。评审中列出的 P0（#1~#4）未在本次范围内修改，尚未提交 Git。

- **改动**：服务端修改 `server/tools/run-command.mjs`、`server/tools/process-control.mjs`、`server/tools/file-search.mjs`、`server/utils/process-tree.mjs`、`server/tool-wiring.mjs`、`server/agent-session-lifecycle.mjs`、`server/agent-subagent-runner.mjs`、`server/routes/tools.mjs`、`server/routes/workspace-request-control.mjs`，新增 `server/tools/run-command-output.mjs`；前端修改 `src/lib/tool-renderers/shared/helpers.ts`、`src/lib/tool-renderers/local-workspace-tool-renderer.tsx`、`src/components/workspace/BackgroundTasksTabContent.tsx`；同步更新 `docs/wiki/server/{tools,utils,routes}/README.md`；新增 `tests/server/tools/run-command-hardening.test.mjs`、`tests/server/routes/tools.run-command.test.mjs` 并补充 3 个既有测试文件。
- **验证**：定向核心测试 16 文件 182/182 通过 + 跨模块回归测试 4 文件全绿、`npx tsc -b` 0 错误、全部改动/新增 18 文件 ESLint 0 error / 0 warning、改动涉及的 wiki 行数校验 0 DRIFT。未触碰 `dist/`、`package-dist/`、`package-offline/`。
- **下一步**：如用户后续需要，可继续推进评审中的 P0（#1 后台命令解绑单轮 `runtime.signal`、#2 `pendingBackgroundCommandNotices` 消费、#3 `readCommandLog` 默认尾部读取、#4 `abort-tool`/`command-log` 跨会话归属校验），或直接提交当前改动。
- **blocker**：无。

