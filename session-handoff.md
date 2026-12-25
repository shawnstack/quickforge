# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：Bot 对话流运行中「运行详情」小口入口（2026-12-25）

- 当前分支：`dev`（已合并 `origin/dev` `cacced3b` 与 `23b72d4b`；本轮改动已归档并随本轮提交至 `dev`，未触碰本地截图 `windows-titlebar-comparison.png`）。
- 改动文件：
  - 新增 `src/components/chat/surface/bot-live-process.ts`、`src/components/chat/surface/BotLiveProcessAnchor.tsx`、`tests/frontend/bot-live-process-anchor.test.ts`；
  - 修改 `src/components/chat/surface/MessageList.tsx`、`src/components/chat/surface/AssistantMessage.tsx`、`src/components/chat/surface/MessageActionBar.tsx`、`src/components/workspace/BotProcessTabContent.tsx`、`src/components/workspace/workspace-inspector-tabs.ts`、`src/lib/i18n.ts`、`src/styles/chat/process.css`、`docs/wiki/server/bots.md`、`docs/wiki/src/lib/README.md`。
- 验证：定向前端测试 5 文件 63/63 通过、`npx tsc -b` 通过、改动文件 `eslint` 通过、`npm run check:wiki:strict` 通过。
- 下一步：用户验收 Bot 对话运行中点击小口打开右侧实时运行详情的视觉与交互；如需调整文案/样式再做微调。
