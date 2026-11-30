# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## 上翻一页的加载反馈：顶部指示器 + 新行淡入（2026-11-30）

- 现象（用户报）：对话记录向上翻页「过度不自然」——到顶后内容整块凭空出现，没有任何加载反馈；需要请求服务端时更是完全静默。诉求是「上面有一个加载 icon，加载完再丝滑地展示上面的内容」。
- 定位（只读）：向上翻页有两条路径，都在 `ChatSurface`。①本地还有未渲染的轮：`windowController.loadMore()` 同步扩窗（`WINDOW_PAGE_TURNS`=3 轮），一次 commit 把新行挂到视口上方，`scroll-owner` 在同一次提交里补阅读锚点。②本地数据到头：`agent.loadOlderMessages` 网络取页。两条路径都只有 `olderPageInFlightRef` 这类防重入引用，**没有 React 可见状态**，所以界面上不可能有加载反馈；再加上新行没有进入动画，观感就是「硬插一截」。
- 已改：
  - 新增 `src/components/chat/surface/OlderMessagesLoader.tsx`：`position: absolute` + `pointer-events: none`，挂在 `.qf-chat-panel` 顶部（面板补 `relative`），**不进文档流**——出现/消失都不改 `scrollHeight`，不与阅读锚点抢滚动位置。做成 `MessageList` 首行会把内容整体下推一次再被锚点补回来，那正是「上翻时抖一下」。
  - `pageOlderInNextFrame`：本地扩窗先 `showOlderLoading()`，再用 rAF 把窗口提交推到下一帧。同一任务里的 `setState` 不会产生中间画面（绘制发生在任务结束之后），跨帧才做得到「先看到加载、再看到内容」；一帧 ≈16ms，对滚动无体感影响，而重轮次（工具卡 / 长 Markdown）的挂载恰好落在指示器上屏之后。
  - 网络取页（`loadOlderPageIntoWindow`）从请求开始亮到插入提交；`applied === false`（到头 / 失败）立刻收，不留假的加载尾巴。
  - `hideOlderLoading` 保留 `OLDER_LOADING_MIN_VISIBLE_MS`(240ms) 最短可见窗口：快速连翻多页时指示器持续亮着，而不是每页闪一下。
  - 新挂载的老消息淡入：`publishWindow` 用窗口起点前移量算出 `freshRowCount`（起点后移则清零），`MessageList` 给这些行打 `.qf-message-row-fresh`（opacity 0→1、`--quickforge-dur-base`、`prefers-reduced-motion` 关闭）。只淡入不位移，避免被滚动容器裁切。
- 有意保留的边界：
  - 向前翻页（`loadNewerMessages`）、轮次导航跳转（`showMessageIndex`）、填满视口守卫都不亮指示器：前两者方向相反，守卫发生在首屏、读者没有动作；守卫仍直接 `windowController.loadMore()`，不跨帧（首屏不多等一帧）。
  - 指示器最短可见 240ms 与动画刻度 `--quickforge-dur-base`(180ms) 不成比例：它只决定「亮多久」，不参与动效 token；要调节改这一处即可。
- 测试：新增 `tests/frontend/chat-surface-older-loading.test.ts` 4 例（指示器早于内容一帧 + 只对新行淡入 + 最短可见；网络取页在飞时亮着、`applied:false` 立刻收；向前翻页不亮；样式不进文档流 + reduced-motion 降级）。变异验证三条，均为「恰 1 红、其余 3 绿」：改回直接 `runWindowTransaction` → 跨帧那例红；`remaining = -1`（去掉最短可见）→ 那例红；`fresh = false`（去掉淡入标记）→ 新行数为 0 那例红。
- 测试调整：`tests/frontend/chat-surface-fill-guard.test.ts` 里 `loadMoreMessages` 的等待从 `setTimeout 0` 改为 60ms，并在注释里说明提交现在排在下一帧（原写法在修复该文件既有红之后会互相等待）。
- 文档：`docs/wiki/src/components/README.md` 窗口化条目补「上翻一页的可见反馈」；`docs/wiki/src/lib/README.md` 的 `i18n.ts` 行数声明同步为 4989。
- 验证：新增 + 相关前端测试 `npx vitest run tests/frontend/chat-surface-older-loading.test.ts tests/frontend/chat-surface-fill-guard.test.ts` → 6 passed / fill-guard 5 红（既有「布局盒唤醒」未落地，见 Notes）；改动文件 eslint 通过；`npx tsc -b` 通过；`npx vite build --outDir .build-check` 全量构建成功（5843 modules，21s）。`npm run build` 的 `dist/assets` 批量删除被本机 safe-delete 守卫拦下（`SAFE_DELETE_BULK_CONFIRM_REQUIRED`，不是代码错误）。`npm run check:wiki` 无新增 DRIFT。
- 未提交、未发布；未触碰 `dist/`、`package-dist/`、`package-offline/`（临时 `.build-check` 已删除）。

## Notes

- 与本 feature 无关的在途改动未处理。
- 数据层暂不逐出：要封顶内存，逐出尾部必须和「下一次 append 遇到 gap」一起设计（现在会走整段重拉）。
- `docs/architecture/render-memory-and-attachment-boundary.zh-CN.md` §3 曾写「2026-11-27 起已落地 + 逐出」，但那一版实现不在本工作区；本轮按现状重写该节。
- 工作区另有若干测试编码了未落地的设计（fill-guard 的布局盒唤醒、turn index、`loadMoreMessages` 返回类型），本轮未处理，避免扩大范围。
- 轮次导航只处理了后台命令通知；goal 续跑提示（`metadata.quickforgeGoalRun`）仍占一格（它仍渲染、只是 CSS 隐藏）。用户这次只报 `<task-notification>`，要一并处理改同一处加 `isGoalInternalUserMessage` 即可。
- 全量 `vitest run` 在本工作区是**大面积红**（2026-11-30 实测 59 文件 / 119 例，独占跑也一样），绝大多数在 `tests/server/**`（agent-manager 按需分页、goal、backup、routes、storage 等，属别的在途线）。本轮只动前端，不改这些文件；抽样单独跑能证实与负载/本改动无关：`tests/server/routes/session-view.test.mjs`、`tests/server/routes/bots.test.mjs` 单独跑全绿，`tests/server/agent-manager.lazy-materialize.test.mjs` 单独跑仍 9 红。判断「有没有新增红」请按文件抽样对比，别整体看总数。
