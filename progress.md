# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## Bot 对话流运行中「运行详情」小口入口（2026-12-25）

- 在 Bot 对话界面（`processDisplayMode="bot-panel"`）正在回复的位置新增紧凑的「运行详情」小口按钮（`src/components/chat/surface/BotLiveProcessAnchor.tsx`、`src/components/chat/surface/bot-live-process.ts`、`src/styles/chat/process.css`），完整覆盖等首包、心跳唤醒、思考、工具执行、流式正文全阶段，并避免与等待气泡重复或空流式助手行留白。
- 完善右侧 `bot-process` 页签流式衔接：`src/components/workspace/workspace-inspector-tabs.ts` 在流式与完成态 `turnKey` 切换时按 `turnNumber` 复用同一页签；`src/components/workspace/BotProcessTabContent.tsx` 补齐 `message_start`/`message_update` rAF 合帧实时刷新、浅拷贝流式快照与首包前等待态；`src/components/chat/surface/MessageActionBar.tsx` 保证仅工具调用无正文轮次完成后底部「查看过程」入口保持可见。
- 同步 `src/lib/i18n.ts` 中英键与 `docs/wiki/server/bots.md`、`docs/wiki/src/lib/README.md`，新增 `tests/frontend/bot-live-process-anchor.test.ts`（7 例）。
- 验证：定向前端 5 个测试文件 63/63 通过，`npx tsc -b` 通过，改动文件 `eslint` 通过，`npm run check:wiki:strict` 通过（bad=0）。

## Notes

- 2026-12-23 设置合批：全量测试 7934 通过、2 跳过、9 失败。`chat-performance-optimizations`、`focus-ring-invariant`（2 项）、`git-tools-pinned-summary`、`monaco-local`、`semantic-color-class-parity` 共 6 项在干净基线 `c21b0463` 上同样失败，未扩大修复范围。另有 3 项 Git 测试在全量并行时超过 15 秒，原超时配置下单独复测均通过。本次修改的 9 个测试文件 108/108 通过，Wiki 严格检查通过。

- 全量 `npm run test` 两次均为 2 个既有失败：`composer-inline-prediction.test.ts` 的 jsdom `matchMedia().addEventListener` 测试环境兼容问题，以及 `semantic-color-class-parity.test.ts` 发现并行会话已有的 `WorkspaceReaderPanel.tsx:375 text-foreground/80`；本 feature 改动相关测试均通过，未扩大范围。

