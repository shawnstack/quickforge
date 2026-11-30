# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：上翻一页的加载反馈（顶部指示器 + 新行淡入）（2026-11-30）

- 用户目标：对话记录向上翻页「过度不自然」——希望上面有一个加载 icon，加载完再丝滑地展示上面的内容（先定位、再实施，两步都已完成）。
- 定位结论：向上翻页的两条路径（`ChatSurface.loadMoreMessages` 的本地扩窗 / `loadOlderPageIntoWindow` 的服务端取页）都只有 `olderPageInFlightRef` 这类防重入引用，没有 React 可见状态，所以界面上不可能有加载反馈；本地扩窗还把新行一次性硬插进视口上方（锚点保证位置不跳，但观感是「凭空多出一截」）。
- 已改：
  - 新组件 `src/components/chat/surface/OlderMessagesLoader.tsx`：绝对定位在 `.qf-chat-panel` 顶部（面板补 `relative`）、`pointer-events: none`、不进文档流，出现/消失不改 `scrollHeight`，不与阅读锚点抢位置。
  - `ChatSurface`：`olderLoading` 状态 + `showOlderLoading`/`hideOlderLoading`（最短可见 `OLDER_LOADING_MIN_VISIBLE_MS`=240ms，「其实没取到」时立刻收）+ `pageOlderInNextFrame`（本地扩窗先亮指示器，用 rAF 把窗口提交推到下一帧）+ `loadOlderPageIntoWindow` 覆盖网络取页 + `publishWindow` 算 `freshRowCount`。
  - `MessageList`：`freshRowCount` 指定的行打 `.qf-message-row-fresh`（opacity 淡入，只淡入不位移）。
  - `src/styles/chat/messages.css`：指示器样式（含 `backdrop-filter`、动效 token、`prefers-reduced-motion` 降级）+ 淡入 keyframes。
  - `src/lib/i18n.ts`：`olderMessagesLoading` 中英双份。
- 改动文件：上面五个 + 新增 `tests/frontend/chat-surface-older-loading.test.ts` + `tests/frontend/chat-surface-fill-guard.test.ts`（等待改成 60ms 一帧）+ `docs/wiki/src/components/README.md`、`docs/wiki/src/lib/README.md`（i18n 行数声明）。
- 判据：三条变异均「恰 1 红、其余 3 绿」——改回直接 `runWindowTransaction`（不跨帧）、`remaining = -1`（去掉最短可见）、`fresh = false`（去掉淡入标记）。
- 验证：新增用例 4 passed；相关前端（fill-guard）只剩既有「布局盒唤醒」红；改动文件 eslint 通过；`npx tsc -b` 通过；`npx vite build --outDir .build-check` 成功（5843 modules，21s，临时目录已删）；`npm run check:wiki` 无新增 DRIFT。`npm run build` 本身被本机 safe-delete 守卫拦住（`dist/assets` 批量删除需要确认），不是代码问题。全量 `vitest run` 在本工作区本就大面积红（59 文件/119 例，几乎全在 `tests/server/**`，属别的在途线）；本轮只动前端，抽样单独跑证实无关联（`routes/session-view`、`routes/bots` 单独绿）。
- blocker：无。
- 下一步：在真实长会话里连翻几页看手感（应看到顶部 pill 亮起 → 上方内容浮现，视口不跳）；若嫌指示器停留久，改 `OLDER_LOADING_MIN_VISIBLE_MS`；若嫌淡入太轻/太重，改 `.qf-message-row-fresh` 的时长。另：`docs/architecture/render-memory-and-attachment-boundary.zh-CN.md` §3 未补这条 UI 反馈（该节只讲内存/附件边界，交互反馈记在 wiki 的窗口化条目里）。
- 未提交、未发布；未触碰 `dist/`、`package-dist/`、`package-offline/`。
