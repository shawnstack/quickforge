# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## 回滚聊天按需分页与上翻加载（2026-12-01）

- 用户目标：把「会话按需分页 + 上翻一页加载反馈」整条线撤回去，方式用 `git revert` 保留历史（不做 reset、不丢 v2.5.0 之后的 bug 修复）。
- 回滚范围 = 工作区在途的滚动改动 + `fb225b44`（按需分页 + 上翻反馈）+ `8682e535`（距顶 1.5 屏预加载）。
- 工作区先分三份 stash 保留（可恢复）：`rollback: chat-scroll-in-progress-2026-12-01`（13 个已跟踪的源码/测试）、`rollback: chat-scroll-untracked-2026-12-01`（`scroll-settle.ts` + 5 个新测试）、`rollback: harness-docs-2026-12-01`（progress/session-handoff/wiki/archive 的旧记录）。
- revert 从新到旧：`git revert --no-commit fb225b44 8682e535`。唯一冲突在 `docs/wiki/src/components/README.md`：取 HEAD 侧（保住 `a93389f1` 的「后台通知不占刻度」等后续修复），再把 `8682e535` 引入的两处改回——「向上滚动接近顶部（距顶约 1.5 屏，见 …PRELOAD_TOP_VIEWPORTS）」改为「向上滚动到顶」；`scroll-sync.ts (609 行)` 两处改回 `(543 行)`（回滚后实测 543 行）。
- 连带撤掉只为分页写的测试（实现已随 revert 删除，留着必红）：
  - `tests/frontend/server-agent.test.ts`：删掉 `loadOlderMessages (paging older history on demand)` 整个 describe（20 例），剩 138 条。
  - `tests/frontend/chat-surface-behavior-alignment.test.ts`：删 5 条分页用例，以及宿主侧 `beginProgrammaticScroll()` / `beforeApply` 两行断言。
  - `tests/frontend/conversation-trace-contract.test.ts`：AppMain 断言改回 `hideTurnNavigation={botMode || conversationView === 'trace'}`（`7261dd3f` 的 bot 事实，revert 把它退成了旧形式）。
- 验证：`npx tsc -b` 通过（33s）；`npx vite build --outDir .build-check` 通过（5841 modules，9.3s，临时目录已删，`npm run build` 仍受本机 safe-delete 守卫限制）；相关前端 10 个文件跑下来 9 条红全是本工作区既有红（fill-guard 布局盒唤醒 5、tool-message 1、server-agent 的 `loadTurnIndex` 3），另 2 条修正后复跑 46 passed；改动文件 eslint 通过。
- 恢复路径：`git stash list` 里的三份 `rollback:*`；或 `git revert <本次提交>` 直接把分页恢复回来。

## Notes

- 与本 feature 无关的在途改动未处理。
- 数据层暂不逐出：要封顶内存，逐出尾部必须和「下一次 append 遇到 gap」一起设计（现在会走整段重拉）。
- `docs/architecture/render-memory-and-attachment-boundary.zh-CN.md` §3 曾写「2026-11-27 起已落地 + 逐出」，但那一版实现不在本工作区；本轮按现状重写该节。
- 工作区另有若干测试编码了未落地的设计（fill-guard 的布局盒唤醒、turn index、`loadMoreMessages` 返回类型），本轮未处理，避免扩大范围。
- 轮次导航只处理了后台命令通知；goal 续跑提示（`metadata.quickforgeGoalRun`）仍占一格（它仍渲染、只是 CSS 隐藏）。用户这次只报 `<task-notification>`，要一并处理改同一处加 `isGoalInternalUserMessage` 即可。

