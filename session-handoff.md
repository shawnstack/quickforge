# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：清理仓库无用脚本与本地临时残留（2026-12-15）

> **从这里接**：已按确认清单移除 6 个已跟踪无用/遗留文件及本地临时残留（释放约 665 MB），并同步更新 wiki 与架构文档引用；本次改动尚未提交（工作区另有在途 `workbench` 相关改动，未触碰）。

- **改动**：删除 `tests/frontend/__probe-trace.test.ts`、`docs/design/chat-error-display/_shot-{dark,light}.png`、`deploy.bat`、`scripts/session-index-query-benchmark.mjs`、`scripts/sqlite-synchronous-benchmark.mjs`；本地清理 20 个临时日志、5 个 `.tmp-scheduled-commands-*`、`.playwright-mcp/`、`desktop-dist-next/`、`docs/design/bot-mascot/__pycache__/`；同步更新 `docs/wiki/root-config.md`、`docs/wiki/scripts/README.md`、`docs/architecture/{sqlite-storage-foundation,session-index-query-migration}.zh-CN.md`。
- **验证**：`tests/scripts/prepare-patch-release.test.mjs` + `tests/server/session-message-benchmark.test.mjs` + `tests/server/sqlite-compatibility-spike.test.mjs`（3 files / 7 tests 全过）、`npm run check:wiki`（`unresolved=0`）、`npx tsc -b` 通过。
- **下一步**：按需提交本次清理改动，或继续推进 `feature_list.json` 中的待办项。
- **blocker**：无。

