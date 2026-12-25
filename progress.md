# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## Bot 运行详情入口接线（2026-12-25）

- 完成：修复 `useAppViewProps` 未将 `onOpenBotProcess` 传给 `WindowToolbar` 的问题；恢复工作区检查器 scope setter 的 props 接线，保留当前轮最近 user 消息作为 Bot process anchor。
- 完成：Bot 运行中的 `message_start` / `message_update` 仍会刷新已打开的 `bot-process` Inspector，不需等本轮结束。
- 回归：Bot 详情入口与运行中刷新相关测试 20/20 通过；定向 ESLint、`npx tsc -b --pretty false`、代码差异空白检查通过。
- 注意：工作区仍有其它并行 Browser/Bot/Goal v2 改动，本轮未处理、未提交，也未触碰生成产物目录。

## Notes

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。新的段落加在最上面（时间倒序）。

## Notes

- 2026-12-23 设置合批：全量测试 7934 通过、2 跳过、9 失败。`chat-performance-optimizations`、`focus-ring-invariant`（2 项）、`git-tools-pinned-summary`、`monaco-local`、`semantic-color-class-parity` 共 6 项在干净基线 `c21b0463` 上同样失败，未扩大修复范围。另有 3 项 Git 测试在全量并行时超过 15 秒，原超时配置下单独复测均通过。本次修改的 9 个测试文件 108/108 通过，Wiki 严格检查通过。

- 全量 `npm run test` 两次均为 2 个既有失败：`composer-inline-prediction.test.ts` 的 jsdom `matchMedia().addEventListener` 测试环境兼容问题，以及 `semantic-color-class-parity.test.ts` 发现并行会话已有的 `WorkspaceReaderPanel.tsx:375 text-foreground/80`；本 feature 改动相关测试均通过，未扩大范围。

