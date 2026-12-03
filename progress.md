# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## 对话窗口 v2 设计定稿（像素目标 + 轮粒度）（2026-12-03）

- 用户诉求演进：先要求审查「虚拟窗口翻页」→ 优化 P1 → 报「对话很多时往上翻一页就自动在那里加载」→ 要求重新对齐架构、给图过设计 → 要求「不允许止血、一次重构到位」→ 自审后要求调整到最佳设计 → 先不执行、记录后压缩上下文再执行。
- 现象定位（有实测）：上翻第 3 页起窗口恒定 18 轮（36 条），顶部 +6 轮、底部同时裁 6 轮，`scrollHeight` 不变 → 每次补偿只给「一页」余量，用户滚过这一页就又触顶；`scroll-sync` 判触顶只看 `scrollTop <= 0`，没有手势概念，于是「一次手势 N 页」。40 轮会话探针实测：6→18→30→36→36→36 条。归档里 `docs/archive/handoffs/2026-11.md:2037` 证明 2026-11-27 那版有「在飞锁 / 边缘锁 / 方向令牌 / 被动 scroll 不连续加载」，2026-12-01 撤回按需分页时这套护栏丢了 —— 是回归，不是新设计。
- v1 设计（`chat-window-paging-review.html`）给的是「手势三态 + 补页量按像素」。自审发现两处会让它失效：①估算高度进了控制回路 → 窗口震荡；②扩进来的一轮可能同帧被裁 → 热循环。根因是「必须先预测还要扩几轮」。
- v2 定稿（`chat-window-redesign.html`）：删掉估算器，改成「扩 8 轮 → 测 → 不够再扩」。窗口层从「f(输入) 的纯函数」改成「纯 reducer（expand / trim / focus / reset）」，状态是「已经扩到哪」而不是「应该扩到哪」。三条硬规则：扩页原子性（protected 不可裁）、裁剪只用真实高度、余量用 O(1) 标量。总原则改成「目标用像素，粒度用轮」——旧设计的错不是用了轮，而是把轮当成了目标。
- 同时修正了 v1 的三处错误陈述：①「补页不需要触发器」是假的（滚动不改 React state，仍需 scroll 监听 + rAF，只是判据从「到边」换成「余量不足」）；②`lastWrite` 只靠值匹配会误吞（补偿被 clamp 成原值时不派发 scroll 事件，标记残留），必须「一次性 + 一帧失效」；③矮轮次首屏分帧会复现用户抱怨的「一点点长出来」，改成首屏不限 pass。
- 复杂度净账：v1 是「纯函数 + 估算器 + 滞回 + focus」四个机制，v2 是「reducer + focus」两个 —— 估算器与滞回是被结构性删掉的，不是压参数。
- 改动文件：新增 `docs/design/chat-window-redesign.html`（v2，5 张图）、`docs/design/chat-window-redesign-plan.md`（五步执行清单）、`docs/design/chat-window-paging-review.html`（v1 评审图，已过时）；`session-handoff.md`、本文件。上一轮 P1 的代码改动（`windowed-messages.ts` 的 `trimFollowedTail`、`ChatSurface.tsx` 的提交后重报 viewport、3 条新测试、两处文档）一并提交。
- 验证：本轮只产出设计文档与状态记录，未跑测试（未动实现代码）；上一轮 P1 的验证结论仍然有效（定向 9 文件 142 例 → 137 passed / 5 failed 既有基线；`tsc -b` 通过；改动文件 eslint 0；两条「删掉就红」实测）。
- 下一步：压缩上下文后直接按 plan 执行第 1 步；第 3、4 步同批发布；`chat-surface-fill-guard` 5 条既有红必须转绿。

## Notes

- 与本 feature 无关的在途改动未处理。
- 数据层暂不逐出：要封顶内存，逐出尾部必须和「下一次 append 遇到 gap」一起设计（现在会走整段重拉）。
- `docs/architecture/render-memory-and-attachment-boundary.zh-CN.md` §3 曾写「2026-11-27 起已落地 + 逐出」，但那一版实现不在本工作区；本轮按现状重写该节。
- 工作区另有若干测试编码了未落地的设计（fill-guard 的布局盒唤醒、turn index、`loadMoreMessages` 返回类型），本轮未处理，避免扩大范围。
- 轮次导航只处理了后台命令通知；goal 续跑提示（`metadata.quickforgeGoalRun`）仍占一格（它仍渲染、只是 CSS 隐藏）。用户这次只报 `<task-notification>`，要一并处理改同一处加 `isGoalInternalUserMessage` 即可。
- 回滚完整性核查（2026-12-01，用户追问「都回滚了么」）：聊天区分页与上翻反馈**无残留**——`older-page.ts`、`OlderMessagesLoader.tsx` 已删，`loadOlderMessages`/`hasOlderMessages`/`olderExhausted`/`olderMessagesLoading`/`.qf-message-row-fresh` 在 `src` 全无命中，`server/` 也无分页端点（只剩重试用的 `fromSeq`，属另一功能）。四处非本次范围的残留，均不影响聊天行为：① `ConversationTraceView.tsx` 的 `hasOlderMessages`/`onLoadOlderPage`/`messageOffset` 属轨迹视图（`ab31b218`）预留接口，`AppMain` 从未传过（`git log -S onLoadOlderPage -- AppMain.tsx` 无结果），按钮一直不显示——**2026-12-01 经用户确认已作为死代码清掉**（连同 `loadingOlder`/`loadOlder`、按钮 JSX、i18n 死键 `trace.loadEarlierMessages`）；② `windowed-messages.ts` 的 eviction/`restoreEviction()` 是 v2.5.0 就有的窗口预算裁剪，不是分页；③ `chat-surface-fill-guard.test.ts`、`server-agent-rollback-adoption.test.ts` 里留着分页时代的夹具与 `agent.hasOlderMessages` 断言——用 `git worktree` 在 `fb225b44` 上跑同一批是**完全相同的 8 条红**，与回滚无关（属「布局盒唤醒」「回滚偏移采纳」两条未落地线）；④ `docs/wiki/src/hooks/README.md` 仍写「按需分页后…换算只经 `src/lib/message-coordinates.ts`」，而该文件已不存在，是更早就过时的描述（`check:wiki` 既有 DRIFT）。本条记录未提交。

