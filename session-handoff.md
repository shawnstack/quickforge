# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：后台命令通知不占轮次导航刻度（2026-11-30）

- 用户目标：会话里出现的 `<task-notification>`（后台命令退出通知）不要展示在对话区左侧的定位列表（左侧轮次导航 rail）里。
- 结论：定位列表的条目来自 `src/components/chat/turn-navigation-data.ts` 的 `buildConversationTurns`，原来只按 `role === 'user'` 开轮（通知就是 `role: 'user'` 的 followUp）。改成在开轮前跳过 `isBackgroundCommandMessage(message)`（`details.quickforgeBackgroundCommand`，与渲染层同一个判定），rail 上因此不再有这一格。
- 边界（有意保留）：跳过只作用于「起点」。终答扫描仍以 `isTurnUserMessage` 为边界，所以通知之后那段 assistant 输出不会被并进上一轮的 Final Answer 预览；rail 的 5 轮门槛也随之按真实轮次数算。
- 改动文件：`src/components/chat/turn-navigation-data.ts`、`tests/frontend/turn-navigation.test.ts`（新增 2 例）、`docs/wiki/src/components/README.md`（轮次导航条目口径）、`progress.md`。
- 判据：禁用过滤 → 新增 2 例红、既有 13 例绿；把判定挪进 `isTurnUserMessage` → 1 例红（终答被通知后输出顶掉）；还原后 15 例全绿。
- 验证：定向 vitest（turn-navigation + chat-surface-message-list）34 passed；改动文件 eslint 无问题；`npx tsc -b` 通过；`npm run check:wiki` 无新增 DRIFT。
- 已提交并推送到 `origin/dev`（`a93389f1`）；未触碰 `dist/`、`package-dist/`、`package-offline/`、`feature_list.json`（无对应 feature，已为空）。
- blocker：无。工作区仍有前几轮未提交改动（聊天/bot 按需分页等），本轮未处理。
- 下一步：在一段含后台命令通知的真实会话里看一眼 rail 是否干净；若也想隐藏 goal 续跑提示那一格，在同一处加 `isGoalInternalUserMessage` 并补一条同形态用例。
