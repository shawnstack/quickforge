# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：Bot 对话净化 · 执行过程移入侧栏 tab（2026-12-18，已实现）

> **从这里接**：用户确认 v4 设计后要求「执行功能实现」——已完成实现与全量验证，并已提交 `71b1888b feat(bot): bot 对话过程移入右侧 bot-process 页签（每轮独立、互不合并）`（分支 `bot-ui`，未推送）。设计稿 `docs/design/bot-process-panel.html` 一并入库。

- **当前目标**：bot 对话只留纯净对话；回复底部「查看过程」→ 右侧 `WorkspaceInspector` 新开 `bot-process` 页签，只放本轮执行过程，不同轮互不合并。
- **改动文件**：
  - 过程模型：`src/components/chat/panel-decoration/process-folding/state.ts`（`ProcessDisplayMode` 加 `bot-panel`）、`src/components/chat/surface/process-turn-model.ts`（placement 加 `panel`）
  - 对话区：`src/components/chat/surface/AssistantMessage.tsx`、`MessageActionBar.tsx`（`kind: 'open-panel'` → `data-quickforge-action="open-bot-process"`）、`message-actions-context.ts`（`onOpenBotProcess`）
  - 透传：`src/App.tsx`（`openBotProcess`）、`src/components/app/app-view-props.ts`、`src/components/app/AppMain.tsx`、`src/components/chat/ChatPanelHost.tsx`、`panel-host/types.ts`、`panel-host/surface-props.ts`
  - 侧栏 tab：`src/components/workspace/workspace-types.ts`、`workspace-inspector-tabs.ts`（`upsertBotProcessTab` 按 `turnKey` 去重、不落盘）、`useInspectorTabs.ts`、`WorkspaceInspector.tsx`、`workspace-panel-tabs.ts`、`WorkspaceTabStrip.tsx`、`useInspectorLayout.ts`、新增 `src/components/workspace/BotProcessTabContent.tsx` 与 `src/lib/bot-process-turn.ts`
  - 文案/样式：`src/lib/i18n.ts`（`botProcessTurnLabel` / `botProcessUnavailable`）、`src/styles/chat/markdown-content.css`
  - 测试：新增 `tests/frontend/bot-process-panel.test.ts`；改 `tests/frontend/bot-result-first-process.test.ts` 的 AppMain 契约断言（`'result-first'` → `'bot-panel'`）
  - 文档：`docs/wiki/server/bots.md` §7/§8、`docs/wiki/src/components/README.md`（新增「Bot 过程页签」小节）、三处行数声明（App.tsx 496 / ChatPanelHost.tsx 512 / i18n.ts 5904）
- **验证**：`tsc -b` 通过；全量 `vitest run` 783 文件全绿；`eslint .` 通过；`npm run build` 通过；`node scripts/check-wiki-line-claims.mjs` → bad=0。**已提交 `71b1888b`**（34 文件，1833 增 / 68 删，分支 `bot-ui`，未推送远端）。
- **环境**：worktree 没有 `node_modules`，用 `mklink /J node_modules C:\Users\20159\IdeaProjects\quickforge\node_modules` 做了本地目录联接（不受版本控制）。
- **下一步（可选）**：用户在真实 app 里试一下；如需隐藏 bot 模式顶栏「对话 / 轨迹」切换、或把入口也加到「正在回复」那行、或改成单 tab 替换，都是一句话的事。
- **blocker**：无。

