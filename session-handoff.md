# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：`run_command` 评审、P1 + 选定 P2 修复与双层超时加固（2026-12-14）

> **从这里接**：已完成命令执行工具全链路评审，并落地全部 P1（#5~#10）、4 项 P2（精简 `commonDetails`、统一进程树终止并清 `once` 监听器残留、跨分片 UTF-8/Windows GB18030 解码与增量 `\r` 预览缓冲、清理函数体内注释），以及终端/命令执行超时专项加固（`timeoutMs` 空值/非正数防误落 1s、前台双层超时：默认 10m 总超时 + 默认开启 5m 无输出空闲超时 `idleTimeoutMs`、Windows `taskkill /T` 拒绝跳过宽限立即强杀、Workflow `tool()` 识别超时/中止失败、PTY `RECONNECT_GRACE_MS` 防 `NaN`、Hook POSIX `detached: true`）。评审中的 P0（#1~#4）未在本次范围内修改，尚未提交 Git。

- **改动**：服务端修改 `server/tools/{run-command.mjs,definitions.mjs,process-control.mjs,file-search.mjs}`、`server/utils/process-tree.mjs`、`server/tool-wiring.mjs`、`server/agent-session-lifecycle.mjs`、`server/agent-subagent-runner.mjs`、`server/agent-workflow-tools.mjs`、`server/terminal/terminal-manager.mjs`、`server/hooks/hook-executor.mjs`、`server/routes/{tools.mjs,workspace-request-control.mjs}`，新增 `server/tools/run-command-output.mjs`；前端修改 `src/lib/tool-renderers/shared/helpers.ts`、`src/lib/tool-renderers/local-workspace-tool-renderer.tsx`、`src/components/workspace/BackgroundTasksTabContent.tsx`；同步更新 `docs/wiki/server/{tools,utils,routes}/README.md`；新增 `tests/server/tools/run-command-hardening.test.mjs`、`tests/server/routes/tools.run-command.test.mjs` 并补充 5 个既有测试文件。
- **验证**：超时专项定向测试 10 文件 96/96 通过 + 前序核心/跨模块回归全绿、`npx tsc -b` 0 错误、全部改动/新增文件 ESLint 0 error / 0 warning、改动涉及的 wiki 行数校验 0 DRIFT。未触碰 `dist/`、`package-dist/`、`package-offline/`。
- **下一步**：如用户后续需要，可继续推进评审中的 P0（#1 后台命令解绑单轮 `runtime.signal`、#2 `pendingBackgroundCommandNotices` 消费、#3 `readCommandLog` 默认尾部读取、#4 `abort-tool`/`command-log` 跨会话归属校验），或直接提交当前改动。
- **blocker**：无。

