# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：清理历史过期设计稿与废弃计划（2026-12-16）

> **从这里接**：已按用户要求清除 `docs/design/` 下的历史废弃设计稿、提案 HTML 与一次性脚本，并将 `feature_list.json` 中遗留的 `chat-transcript-v3-offscreen-rows` 标记为 `superseded` 归档；同步清除了 `docs/wiki/` 的死链引用，仅保留 `bot-mascot/generate-bot-gif.py`（代码生成脚本）、`bot-mascot/README.md` 与 `per-compaction-records.zh-CN.md`。改动尚未提交（工作区另含此前已删除的 5 个 `docs/prototypes/*.html`）。

- **改动**：清理 `docs/design/` 下废弃文件与目录，更新 `feature_list.json`、`docs/design/bot-mascot/README.md`、`docs/wiki/src/components/README.md`、`docs/wiki/server/bots.md`、`progress.md`、`session-handoff.md` 及归档文件。
- **验证**：`node scripts/archive-harness.mjs` 通过；`bot-mascot` / `windowed-messages` 相关测试全绿。
- **下一步**：如需入库，可将本轮清理与已删的 `docs/prototypes/*.html` 一并提交并推送。
- **blocker**：无。

