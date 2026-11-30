# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## 后台命令通知不占轮次导航刻度（2026-11-30）

- 现象（用户报）：会话里的 `<task-notification>`（后台命令退出通知）也出现在对话区左侧的定位列表里，占一格、悬停预览是一段标签文本。
- 根因：定位列表就是左侧轮次导航（`turn-navigation.ts`），条目来自 `turn-navigation-data.ts` 的 `buildConversationTurns`，它只按 `role === 'user'` 开轮；后台通知是 `role: 'user'` 的 followUp 消息，渲染层虽然不画气泡（`MessageList` 用 `isBackgroundCommandMessage` 跳过），导航投影没有复用这个判定。
- 已改：`buildConversationTurns` 在「开一轮」之前跳过 `isBackgroundCommandMessage(message)`（判据 `details.quickforgeBackgroundCommand`）。跳过只发生在**起点**：终答扫描仍按 `isTurnUserMessage` 停下，所以通知之后那段 assistant 输出不会被并进上一轮的 Final Answer。
- 口径变化：rail 的 5 轮门槛现在按真实轮次数算（通知不再凑数）。
- 测试：`tests/frontend/turn-navigation.test.ts` 新增 2 例（通知不产生刻度且不吞上一轮终答；只有 4 条真实提问时 rail 不显示）。变异验证：禁用过滤 → 恰 2 红、其余 13 绿；把判定挪进 `isTurnUserMessage` → 终答被通知后输出顶掉那 1 例红。
- 文档：`docs/wiki/src/components/README.md` 轮次导航条目同步（哪些消息生成刻度、通知为什么被跳过）。
- 验证：`npx vitest run tests/frontend/turn-navigation.test.ts tests/frontend/chat-surface-message-list.test.ts` → 34 passed；改动文件 eslint 通过；`npx tsc -b` 通过；`npm run check:wiki` 无新增 DRIFT（既有 23 处 DRIFT / 2 处 unresolved 均为本工作区在途改动）。
- 已提交并推送到 `origin/dev`（`a93389f1`）；未触碰 `dist/`、`package-dist/`、`package-offline/`。

## Notes

- 与本 feature 无关的在途改动未处理。
- 数据层暂不逐出：要封顶内存，逐出尾部必须和「下一次 append 遇到 gap」一起设计（现在会走整段重拉）。
- `docs/architecture/render-memory-and-attachment-boundary.zh-CN.md` §3 曾写「2026-11-27 起已落地 + 逐出」，但那一版实现不在本工作区；本轮按现状重写该节。
- 工作区另有若干测试编码了未落地的设计（fill-guard 的布局盒唤醒、turn index、`loadMoreMessages` 返回类型），本轮未处理，避免扩大范围。
- 轮次导航只处理了后台命令通知；goal 续跑提示（`metadata.quickforgeGoalRun`）仍占一格（它仍渲染、只是 CSS 隐藏）。用户这次只报 `<task-notification>`，要一并处理改同一处加 `isGoalInternalUserMessage` 即可。
