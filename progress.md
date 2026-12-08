# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## 虚拟窗口容量翻倍 + 首屏 12 轮（2026-12-08）

- 用户诉求：「虚拟窗口的阈值再扩大一倍」→ 追加「首屏也变大到12轮」。
- 改动（`src/components/chat/windowed-messages.ts`）：`WINDOW_PAGE_TURNS` 6→12（上翻一次扩 12 轮）、`WINDOW_MAX_TURNS` 18→36、`WINDOW_MAX_CHARS` 240_000→480_000、`WINDOW_TURNS` 3→12（尾窗与轮次导航跳转窗口同时变宽）。
- **没动的一处及理由**：三个 `WINDOW_ENABLE_*`(6 轮 / 48 条 / 8 万字符) 保持——它们是「超过多少才窗口化」的启用阈值，翻倍等于让窗口化更晚触发（小会话全量挂载更多、窗口反而更小），与「窗口扩大」相反。
- 配套测试调整（`tests/frontend/chat-surface-fill-guard.test.ts`）：首屏从 6 行变 24 行，原夹具（视口 800）会让「尾窗不足一屏」的前提不成立；视口改 1600（24 行 1440px 仍不足），行数断言改用 `WINDOW_TURNS * 2`。
- 涉及文档：`docs/architecture/render-memory-and-attachment-boundary.zh-CN.md` §3、`docs/wiki/src/components/README.md` 窗口段落数值 + 变更记录。
- 验证：`windowed-messages` 33 例全绿（用例走常量）；窗口/渲染相关 7 文件 131 例中 126 绿、5 红全部是 `chat-surface-fill-guard` 的既有红（布局盒唤醒未落地，用 `git stash` 还原本文件复跑基线同样 5 红）；`tsc -b` 通过；改动文件 eslint 0；`check:wiki` 仍 20 处既有漂移、无新增。
- 提醒：本轮工作区里**没有** 12-03 那套「像素目标 + 轮粒度 reducer」的窗口重构（`window-policy` / `window-reducer` / `window-metrics` / `scroll-write-marker` 均不存在，`windowed-messages.ts` 仍是控制器版本）——那批改动在 12-04 之后被还原掉了，`feature_list.json` 的 `chat-transcript-v3-offscreen-rows` 也把「窗口层五步」列为前置未执行。本次调整是在**现有控制器实现**上改的。

## Notes

- **bot 模式与窗口参数（2026-12-08，用户问「bot 模式下也应该保持一样吧」）**：已核实**不需要额外改**——`createMessageWindow()` 全仓唯一调用点在 `ChatSurface.tsx` 且不传覆盖值；`botMode` 只影响能力表 / 侧栏 / 吉祥物，消息区仍是同一个 `ChatPanelHost → ChatSurface`（侧聊、分享页、只读视图同理）；消息列表只有 `MessageList` 一个实现。顺带记录一个既有现象（非本次改动引入）：窗口按 `user` 角色切轮，bot 会话里的心跳、后台命令回调、goal 续跑提示也都是 `user`，每条占一轮——同样「12 轮」在 bot 会话里覆盖的真实问答更少、更容易「轮数到了但屏幕没满」（此时靠填满视口兜底往上补）。若用户觉得 bot 会话翻页偏碎，根因在这里，不在四个窗口常量上。
- **更正一条已过时的记录（2026-12-08，轨迹开关落地时）**：下一条里的 ③「`App.tsx` 传给 `AppMain` 的 props 缺 `showConversationTrace`」不是独立的在途线——那是本会话给 `AppMain.tsx` 加门禁、`App.tsx` 还没接上的**中间瞬间**被另一个并行会话看到了。现已接通（`App.tsx` 订阅并下传），`tsc -b` 全量通过，**不需要任何人去修**。
- **与本 feature 无关、仅记录（2026-12-08 轨迹开关调研时发现）**：① `docs/architecture/conversation-trace.zh-CN.md` 的状态行与 §10 仍描述「Ledger 按 `TRACE_WINDOW_TURNS`（30）窗口化」「时间总览重叠 span 合并为 `data-aggregate` 聚合块」，但 `TRACE_WINDOW_TURNS` / `data-aggregate` 在 `src/` 与 `tests/` **零命中**——应是 `ab31b218` 的分页渲染被 `ba70b057` 回退、`ad1075bd` 清死代码后文档没回滚。i18n 里 `trace.loadEarlierTurns` / `trace.aggregateTitle` 两个键因此成了死键。本轮只校正了 §11 的用例数与覆盖项、补了 §8.1，§10 那两条叙述**未改**（超范围）。② `ConversationTraceView` 此前是静态 import，而 `docs/wiki/src/README.md`、`docs/wiki/src/styles/README.md`、`DESIGN_LANGUAGE.md` 都把它称作「懒加载 surface」——本轮改成真正的 `lazy` 后这句话才成立，无需再改文档。③ `ChatPanelHost` 的上下文用量圆环（`showContextUsage`）仍是渲染期同步读模块缓存，改设置后要面板重建才生效；本轮只给新开关接了订阅，没动它。④ `trace.*` 实际 68 个键，架构文档 §12 原写「64 个」——本轮改成了不带数字的描述。
- **与本 feature 无关、仅记录（2026-12-08 重命名修复时发现）**：① 4 处 `abort-tool` 裸 `fetch`（`App.tsx` / `WindowToolbar.tsx` / `subagent-running-indicator.ts` / `tool-renderers/shared.tsx`）不带租约头，但该路由**没有**守卫，目前不受影响；将来若给 `abort-tool` 加守卫会一起暴露。② `server/agent-persistence.mjs` 的 `persistSession` 在 revision CAS 冲突时是「跳过写入 + 标 `persistDegraded`、不抛错」，而 `updateSessionTitle` 不检查返回值——可能出现「接口 200 但标题没落盘」，与本次 409 是两个独立问题。③ 工作区 `tsc` 有一条既有红：`App.tsx` 传给 `AppMain` 的 props 缺 `showConversationTrace`（`AppMain.tsx:261` 也引用了未定义的该名字），属另一条在途线，本修复未动。
- **既有红清单（2026-12-04 用 `git stash` 在干净 HEAD 上实跑确认，与对话界面 v3 的改动无关）**：`chat-surface-fill-guard` 5、`positioned-actions-window-coordinates` 5、`server-agent-rollback-adoption` 3、`server-agent`（loadTurnIndex）3、`workbench-screensaver` 2、`workbench` 1、`server/agent-manager.lazy-materialize` 9、`server/sqlite/session-state-worker` 1、`server/tools/definitions`（createSkillTools 空数组）1、`server/utils/workspace` 1，共 31 条。前两组属「布局盒唤醒」「回滚偏移采纳」两条未落地的线（窗口层五步落地时应一并转绿）；服务端那批与工作台那批是另外的未落地线。另有两个不稳定文件：`tests/frontend/__probe-trace.test.ts`（已跟踪的遗留探针，来自 `d03077c9`，15s 超时）、`subagent-run-detail-react`（单跑绿、全量并跑偶红）。
- `check:wiki` 既有 DRIFT 19 处（本轮未动这些源文件，不扩大范围）：`server/README.md` 3、`server/routes/README.md` 1、`src/components/README.md` 8（ChatPanelHost 1795→1798、工作台一组）、`src/hooks/README.md` 3、`src/lib/README.md` 4（deferred-session-agent、message-queue、workbench-screensaver-settings）；另有 2 处 SKIP（`Workbench.tsx`、`workbench.css` 路径解析不到）。
- 与本 feature 无关的在途改动未处理。
- 数据层暂不逐出：要封顶内存，逐出尾部必须和「下一次 append 遇到 gap」一起设计（现在会走整段重拉）。
- `docs/architecture/render-memory-and-attachment-boundary.zh-CN.md` §3 曾写「2026-11-27 起已落地 + 逐出」，但那一版实现不在本工作区；本轮按现状重写该节。
- 工作区另有若干测试编码了未落地的设计（fill-guard 的布局盒唤醒、turn index、`loadMoreMessages` 返回类型），本轮未处理，避免扩大范围。
- 轮次导航只处理了后台命令通知；goal 续跑提示（`metadata.quickforgeGoalRun`）仍占一格（它仍渲染、只是 CSS 隐藏）。用户这次只报 `<task-notification>`，要一并处理改同一处加 `isGoalInternalUserMessage` 即可。
- 回滚完整性核查（2026-12-01，用户追问「都回滚了么」）：聊天区分页与上翻反馈**无残留**——`older-page.ts`、`OlderMessagesLoader.tsx` 已删，`loadOlderMessages`/`hasOlderMessages`/`olderExhausted`/`olderMessagesLoading`/`.qf-message-row-fresh` 在 `src` 全无命中，`server/` 也无分页端点（只剩重试用的 `fromSeq`，属另一功能）。四处非本次范围的残留，均不影响聊天行为：① `ConversationTraceView.tsx` 的 `hasOlderMessages`/`onLoadOlderPage`/`messageOffset` 属轨迹视图（`ab31b218`）预留接口，`AppMain` 从未传过（`git log -S onLoadOlderPage -- AppMain.tsx` 无结果），按钮一直不显示——**2026-12-01 经用户确认已作为死代码清掉**（连同 `loadingOlder`/`loadOlder`、按钮 JSX、i18n 死键 `trace.loadEarlierMessages`）；② `windowed-messages.ts` 的 eviction/`restoreEviction()` 是 v2.5.0 就有的窗口预算裁剪，不是分页；③ `chat-surface-fill-guard.test.ts`、`server-agent-rollback-adoption.test.ts` 里留着分页时代的夹具与 `agent.hasOlderMessages` 断言——用 `git worktree` 在 `fb225b44` 上跑同一批是**完全相同的 8 条红**，与回滚无关（属「布局盒唤醒」「回滚偏移采纳」两条未落地线）；④ `docs/wiki/src/hooks/README.md` 仍写「按需分页后…换算只经 `src/lib/message-coordinates.ts`」，而该文件已不存在，是更早就过时的描述（`check:wiki` 既有 DRIFT）。本条记录未提交。

