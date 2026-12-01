# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## 后台命令回调消息在对话里显示（2026-12-01）

- 用户目标：AI 对话过程中，`run_command` 后台运行的命令退出时服务端回调的那条消息，界面上要能看到。先定位、给方案，再按方案 A（对话内一行系统提示）实现，不做无关改动。
- 定位（结论）：`server/tools/run-command.mjs:384` 的 `notifyBackgroundExit` 生成 `<task-notification>` 正文 → `server/agent-background-commands.mjs:62` 的 `deliverBackgroundCommandNotification` 按「流式中 followUp / 活跃 Goal 暂存 / 空闲 prompt」投递，并另发一个前端**无人监听**的 `task-notification` SSE 帧；消息本身 `role: 'user'` + `details.quickforgeBackgroundCommand`。前端 `conversation-message-visibility.ts:38` 认得出它，但 `content-parts.ts` 的 `isRenderableMessage` 把它整行滤掉，所以对话里完全没有它——用户只能在工具卡和 Inspector「后台任务」面板看到终态。
- 改动（不碰服务端、不改数据结构）：新增 `surface/background-command-notice.ts`（纯投影：标记读取、状态归一、命令/退出码/耗时取同 `toolCallId` 的终态 toolResult、原文提取）与 `surface/BackgroundCommandNotice.tsx`（一行弱化摘要 + 展开服务端原文，视觉沿用 `BotHeartbeatMessage`）；`MessageList` 在 user 分支之前分派它；`isRenderableMessage` 不再排除它（行序号、等待气泡行号、折叠组释放门读的都是「真正渲染的行」，必须对齐）；i18n 新增 5 个状态键（en/zh）。
- 关键约束（改这里前先读）：这一行是**真正的消息行**——带 `.qf-user-message`、照常拿 `data-message-index`。原因有两条：① 过程折叠（`decorateProcessBlocks`）按 user 行切轮，漏掉这个 class 会把回调之后的 assistant 输出并进上一轮；② 装饰层（`panel-decoration/message-rows.ts`）与 `message-actions` 的 `displayEntries` 必须一一配对，摘掉行或只摘一侧都会让后面每行的绝对下标错一格（2026-11 修过同族缺陷）。它不挂动作，是因为 `message-actions` 在动作创建前按 `data-quickforge-background-command` 提前返回（同心跳/压缩行），并且 `lastUserDisplayIndex` 跳过它。轮次导航不为它开格子的既有行为保持不变。
- 验证：新增 `tests/frontend/background-command-notice.test.ts`（行渲染、状态回退、绝对下标配对）9 例全过；相关 9 个前端文件 132 例全过；`npx tsc -b` 通过（25s）；改动文件 eslint 通过。
- 全量 `npm run test`（两轮各跑一次）：33 红 / 6758 绿 → 32 红 / 6761 绿。红全部落在本工作区既有的未落地线（fill-guard 5、tool-message 1、server-agent `loadTurnIndex` 3、positioned-actions 5、rollback-adoption 3、lazy-materialize 9、workbench 文案 3、`__probe-trace` 偶发、server 侧 3），与本改动无关：这些文件都不 import 本次改动的模块（两条 workbench 文案用例只断言 i18n 源文件里与后台命令无关的既有字符串）。
- 追加（用户报「可能被分类到上一轮正常对话里」，核实成立）：过程折叠 `decorateProcessBlocks` 按 `isProcessNodeKind(message,'user-message')` 切轮，而第一版这一行**刻意不带 `.qf-user-message`**，于是回调之后的 assistant 输出被并进上一轮、折进上一轮的过程组，上一轮的「最终回复」也会被重算到新输出上。修法：把它当真正的消息行（带 `.qf-user-message`、照常拿 `data-message-index`），同时把 `message-actions` 的 `displayEntries` 恢复为「role 决定」、在动作创建前按 `data-quickforge-background-command` 提前返回（同心跳/压缩行），并把 `lastUserDisplayIndex` 跳过它（否则会话最后一条非 assistant 消息是它时，重试/回滚会指错轮）。关键约束变成：**DOM 行枚举与消息投影必须一一对应**——摘掉行或只摘一侧都会错位。
- 追加验证：`process-folding-final-reply.test.ts` 新增「回调行切轮」用例（两轮 → 两个过程组；把该行的 `qf-user-message` 摘掉立刻变 1 组并变红）；`message-actions.test.ts` 新增「回调行是轮次边界且不挂动作」用例（把 `displayEntries` 过滤改回去立刻变红）。相关 18 个前端文件 269 例全过；`tsc -b` 通过（24s）；改动文件 eslint 通过。
- 文档：`docs/wiki/src/components/README.md`（surface 文件树 + MessageList 构建规则 + 一条行为说明，均按「这一行必须带 `.qf-user-message`」的最终结论改写）、`docs/wiki/src/lib/README.md`（i18n.ts 行数声明 4957→4995）。`npm run check:wiki` bad 从 21 降到 19，余下 DRIFT 全是既有。未提交。

## Notes

- 与本 feature 无关的在途改动未处理。
- 数据层暂不逐出：要封顶内存，逐出尾部必须和「下一次 append 遇到 gap」一起设计（现在会走整段重拉）。
- `docs/architecture/render-memory-and-attachment-boundary.zh-CN.md` §3 曾写「2026-11-27 起已落地 + 逐出」，但那一版实现不在本工作区；本轮按现状重写该节。
- 工作区另有若干测试编码了未落地的设计（fill-guard 的布局盒唤醒、turn index、`loadMoreMessages` 返回类型），本轮未处理，避免扩大范围。
- 轮次导航只处理了后台命令通知；goal 续跑提示（`metadata.quickforgeGoalRun`）仍占一格（它仍渲染、只是 CSS 隐藏）。用户这次只报 `<task-notification>`，要一并处理改同一处加 `isGoalInternalUserMessage` 即可。
- 回滚完整性核查（2026-12-01，用户追问「都回滚了么」）：聊天区分页与上翻反馈**无残留**——`older-page.ts`、`OlderMessagesLoader.tsx` 已删，`loadOlderMessages`/`hasOlderMessages`/`olderExhausted`/`olderMessagesLoading`/`.qf-message-row-fresh` 在 `src` 全无命中，`server/` 也无分页端点（只剩重试用的 `fromSeq`，属另一功能）。四处非本次范围的残留，均不影响聊天行为：① `ConversationTraceView.tsx` 的 `hasOlderMessages`/`onLoadOlderPage`/`messageOffset` 属轨迹视图（`ab31b218`）预留接口，`AppMain` 从未传过（`git log -S onLoadOlderPage -- AppMain.tsx` 无结果），按钮一直不显示——**2026-12-01 经用户确认已作为死代码清掉**（连同 `loadingOlder`/`loadOlder`、按钮 JSX、i18n 死键 `trace.loadEarlierMessages`）；② `windowed-messages.ts` 的 eviction/`restoreEviction()` 是 v2.5.0 就有的窗口预算裁剪，不是分页；③ `chat-surface-fill-guard.test.ts`、`server-agent-rollback-adoption.test.ts` 里留着分页时代的夹具与 `agent.hasOlderMessages` 断言——用 `git worktree` 在 `fb225b44` 上跑同一批是**完全相同的 8 条红**，与回滚无关（属「布局盒唤醒」「回滚偏移采纳」两条未落地线）；④ `docs/wiki/src/hooks/README.md` 仍写「按需分页后…换算只经 `src/lib/message-coordinates.ts`」，而该文件已不存在，是更早就过时的描述（`check:wiki` 既有 DRIFT）。本条记录未提交。

