# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：bot 模式隐藏文件变更类界面（2026-12-19）

> **从这里接**：用户说「bot 模式下不需要显示文件变更之类的，bot 模式要简洁」。评审 → 用户拍板 4 项 → 已落地：对话区只藏「N 个文件已更改」变更卡（保留 `present_files` 单文件卡）、右侧检查器隐藏 Files/Review 页签、bot 项目不自动弹预览。已提交并推送 `08e83aaa`（dev → origin/dev）。

- 改动文件：`src/lib/chat-capabilities.ts`（新能力位 `fileChanges`，`BOT_CHAT_CAPABILITIES` 置 false）、`src/components/chat/surface/message-actions-context.ts`、`src/components/chat/panel-host/surface-props.ts`、`src/components/chat/surface/AssistantArtifactCards.tsx`、`src/components/chat/panel-host/composer-controllers.ts`、`src/components/chat/panel-decoration/message-actions.ts`、`src/components/chat/panel-decoration/assistant-artifact-card.ts`、`src/components/workspace/WorkspaceInspector.tsx`、`src/components/workspace/useInspectorTabs.ts`、`src/components/app/app-view-props.ts`、`src/components/chat/ChatPanelHost.tsx`、`src/hooks/useArtifactPreviewActions.ts`；测试 `tests/frontend/bot-concise-file-changes.test.ts`（新，8 例）+ `chat-capabilities.test.ts` / `bot-chat-capabilities-wiring.test.ts` / `inspector-tabs-hooks.test.ts`；文档 `docs/wiki/server/bots.md`、`docs/wiki/src/lib/README.md`、`docs/wiki/src/components/README.md`、`docs/wiki/src/hooks/README.md`、`docs/architecture/single-bot-workspace-ui.zh-CN.md`。
- 验证：定向 60 文件 623 例绿；`npx tsc -b` 通过；改动文件 eslint 0 error；全量 `npm run lint` 0 error；`npm run build` 通过；全量 `npm run test` 789 文件 / 7720 passed / 2 skipped / 0 failed；`npm run check:wiki` bad=0；变异验证两轮（撤守卫 → 4 例红）。
- blocker：无。
- 下一步：「查看过程」的 `bot-process` 页签里的工具卡 ±/diff 未动（用户主动钻取，评审建议保留）；若要「bot 模式完全不提文件变更」再评估。
- 已提交并推送 `08e83aaa`（dev → origin/dev；该提交同批带入了工作区里其它会话此前未提交的改动）。

