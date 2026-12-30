# `src/hooks/` — 自定义 React Hooks

包含 42 个自定义 React Hook，用于封装应用状态管理和业务逻辑。

---

| Hook 文件 | 行数 | 用途 |
|-----------|------|------|
| [useAppBootstrap.ts](../../../../src/hooks/useAppBootstrap.ts) | 260 | 应用启动引导：Settings 快照预应用（SWR）+ Storage 初始化 + 设置校准（含新手引导状态）+ 优先 `startDeferredSession` 启动空态与会话恢复 |
| [useAgentManager.ts](../../../../src/hooks/useAgentManager.ts) | 504 | Agent 生命周期管理：创建、加载、切换会话；可序列化会话域状态（currentSessionId/currentTitle/chatScope/taskStatuses 等 8 项）在 `src/stores/agent-session-store.ts`，agent 实例与全部 ref/副作用（LRU 淘汰、in-flight 去重、事件订阅）留 hook；后台 task 的 `agent_end` 触发该会话排队消息后台续发（正常结束 drain / aborted、error 暂停，仅后台 task） |
| [useChatActions.ts](../../../../src/hooks/useChatActions.ts) | 339 | 聊天操作：发送消息、回滚、分叉、复制、重试；按位置的动作入参是会话绝对 seq |
| [useModelActions.ts](../../../../src/hooks/useModelActions.ts) | 265 | 模型操作：选择模型、预设直达模型设置（`openModelSetupPreset`）、首次激活优先进入延迟空态、切换访问模式 |
| [useSessionActions.ts](../../../../src/hooks/useSessionActions.ts) | 158 | 会话操作：归档、置顶、重命名、刷新 |
| [useSessionPagination.ts](../../../../src/hooks/useSessionPagination.ts) | 416 | 会话分页加载兼容层：四路分页状态与 `globalLoaded` 标记已迁入 `src/stores/sessions-store.ts`（zustand），本 hook 保留请求编排与返回契约；`refreshSessions()` 带 `REFRESH_SESSIONS_MERGE_MS`（250ms）in-flight 合并——窗口内重复调用复用同一轮 Promise，合并进来的 `broadcast` 需求仍在轮尾触发一次广播 |
| [useProject.ts](../../../../src/hooks/useProject.ts) | 265 | 项目域兼容层：activeProject / projects / defaultWorkspace / expandedProjectIds / selectingProject / projectPickerOpen 已迁入 `src/stores/project-store.ts`（zustand，expandedProjectIds 的 localStorage 持久化为 action 内直写），返回结构与签名不变，仅 App.tsx 消费；fetch/api-cache 与 switch/path/create/reorder 等 POST 副作用编排保留在 hook。`applyActiveProject` 是写「当前项目」的唯一出口，拒绝 `kind: 'bot'` 的目录（bot 目录是注册项目，但不是用户的项目）。含 `defaultWorkspace`（全局对话默认工作目录的合成 project，由 `/api/project` 的 `defaultWorkspaceRoot` 构造）与 `createProjectInWorkspace(name)`（`POST /api/project/create`，在默认 workspace 下建目录并激活） |
| [useProjectActions.ts](../../../../src/hooks/useProjectActions.ts) | 59 | 项目操作：切换、添加、删除 |
| [useAgentAccessActions.ts](../../../../src/hooks/useAgentAccessActions.ts) | 67 | Agent 访问模式操作 |
| [useAgentAccessMode.ts](../../../../src/hooks/useAgentAccessMode.ts) | 22 | Agent 访问模式兼容层（状态在 `src/stores/agent-access-mode-store.ts`，initialize 副作用留 hook） |
| [useAppTheme.ts](../../../../src/hooks/useAppTheme.ts) | 22 | 应用主题状态 |
| [useCodeFontMetrics.ts](../../../../src/hooks/useCodeFontMetrics.ts) | 16 | 代码字体尺寸状态 |
| [useCrossTabSync.ts](../../../../src/hooks/useCrossTabSync.ts) | 101 | 跨标签页同步 |
| [useSentinel.ts](../../../../src/hooks/useSentinel.ts) | 52 | 哨兵元素（用于 Infinite Scroll） |
| [useTaskToasts.ts](../../../../src/hooks/useTaskToasts.ts) | 19 | 后台任务 Toast 兼容层（状态在 `src/stores/task-toasts-store.ts`，action 恒定） |
| [useUIState.ts](../../../../src/hooks/useUIState.ts) | 71 | 应用 UI 状态兼容层（16 项状态在 `src/stores/ui-store.ts`；ChatSidebar/ConversationHeader 已直连 store 订阅，其余经 props） |
| [useUpdateCheck.ts](../../../../src/hooks/useUpdateCheck.ts) | 115 | `checkRuntimeUpdates` 统一启动静默检查和关于页手动强制检查，按序号提交结果、时间与错误；`useUpdateActions` 统一侧栏、关于页和重试的版本参数、可用性判断与更新确认。忽略版本只隐藏侧栏提示 |
| [useVisibleRuntimeStatuses.ts](../../../../src/hooks/useVisibleRuntimeStatuses.ts) | 137 | 可见会话的后台任务状态轮询兼容层（statuses 在 `src/stores/runtime-statuses-store.ts`）；刷新 effect 只依赖会话 id 集合内容（`visibleSessionKey`），列表数组身份变化不再重复请求 `/api/agents` |
| [useSidebarOrdering.ts](../../../../src/hooks/useSidebarOrdering.ts) | 23 | 侧栏「区块顺序 + 视图/排序模式」兼容层（状态在 `src/stores/sidebar-ordering-store.ts`，localStorage 持久化），桌面/移动两处 `ChatSidebar` 共享（组件已直连订阅） |
| [useProjectExternalOpen.ts](../../../../src/hooks/useProjectExternalOpen.ts) | 66 | 「在资源管理器 / VS Code / IDEA 中打开项目」：裸请求 + 带 alert 反馈的两层封装 |
| [useDesktopTitlebarMenu.ts](../../../../src/hooks/useDesktopTitlebarMenu.ts) | 46 | 桌面标题栏菜单（关于 / 检查更新 / 退出）开合状态与动作，点击外部/失焦/Esc 自动收起 |
| [useDesktopAutostart.ts](../../../../src/hooks/useDesktopAutostart.ts) | 76 | 「开机自启动」开关状态机：状态真相在系统登录项，前端不缓存也不持久化（每次激活回读）；读与写共用一条请求序号，晚到的旧响应整条丢弃（连点两次时后发的先回、先发的后回），且不做乐观更新——`checked` 只在主进程回读系统状态后才变，写失败时开关停在真实值上并给出 `launchAtStartupFailed` |
| [useAgentApprovalActions.ts](../../../../src/hooks/useAgentApprovalActions.ts) | 58 | 工具审批 / ask_user 应答统一出口（走当前 agent，失败统一抛错）；自动上下文压缩不再需要审批，对应 handler 已删除 |
| [useTurnFileRollback.ts](../../../../src/hooks/useTurnFileRollback.ts) | 64 | 每轮产物卡「撤销本轮」：目标收集、会话切换静默关闭、轮键记账（rolledBackTurns） |
| [useMobileSidebar.ts](../../../../src/hooks/useMobileSidebar.ts) | 212 | 移动端侧栏抽屉（Escape/焦点管理，Tab 循环由 `useDialogFocusTrap` 守住、背景隔离由 `useModalIsolation` 守住）+ 左边缘右滑拉出/跟手左滑收起手势（纵向优先、取消回弹）（`useMobileSidebarEdgeSwipe` / `resolveMobileSidebarSwipeAction`）+ 先收抽屉再转发桌面动作的 `*FromSidebar` 包装；抽屉开合直连 `ui-store` |
| [useMobileViewport.ts](../../../../src/hooks/useMobileViewport.ts) | 40 | 手机窄屏断点（`< 768px`）响应式订阅与触控设备判别：导出 `MOBILE_VIEWPORT_MEDIA_QUERY`、`TOUCH_MOBILE_MEDIA_QUERY`、`isMobileViewportNow()`、`isTouchMobileDevice()`、`useMobileViewport(forceMobile?)`；供 `App.tsx`、`NewChatProjectPicker.tsx`、`ComposerPlusMenu.tsx`、`ComposerAccessControls.tsx`、`MessageEditor.tsx` 消费 |
| [useDialogFocusTrap.ts](../../../../src/hooks/useDialogFocusTrap.ts) | 72 | 弹窗焦点陷阱（从 `ui/confirm-dialog` 内联的键盘 effect 原样搬出，行为逐字等价后才替换）：只在 Tab 上介入，Esc/Enter 仍归调用方；可聚焦集合按固定选择器收集，`offsetParent === null` 视为不可见并跳过（当前焦点除外，否则停在 `position: fixed` 控件上的焦点会被判成不可见而失效）；焦点已在弹窗外时 Tab 落第一个、Shift+Tab 落最后一个并 `preventDefault`；`enabled` 用于受控弹窗关闭态联动，`restoreFocus` 默认 false（开启时在渲染期即时捕获打开前的 `activeElement`，避免弹窗内 `autoFocus` 在 `useEffect` 前改写焦点导致归还失效）；覆盖全仓模态弹窗与抽屉 |
| [useModalIsolation.ts](../../../../src/hooks/useModalIsolation.ts) | 77 | 弹层背景隔离：导出底层函数 `isolateModalAncestors`（供命令式 `mobile-sheet.ts` 复用）与 Hook `useModalIsolation`，共享同一份模块级引用计数表；沿父链把每一级兄弟节点置 `inert`（跳过 `SCRIPT`），嵌套弹层各持一份、卸载时同步摘除并保留兄弟原有 `inert`；不写 `aria-hidden`，Tab 循环与焦点归还仍归 `useDialogFocusTrap`；覆盖全仓模态弹窗、移动端底部弹层（React/命令式）与侧栏抽屉（非模态弹层如 skills 页头路径 popover 与代码块语言菜单不接）。传 ref 时优先取**遮罩层**：遮罩里若有 `inset-0` 关闭热区，用卡片当起点会把那颗按钮一起 `inert`（拦掉点击）；`enabled` 选项供受控弹窗与 `open` / `bot` 联动 |
| [usePinnedSummaryModel.ts](../../../../src/hooks/usePinnedSummaryModel.ts) | 177 | 置顶摘要 view-model：从 agent 快照派生 Todo/Subagent/后台命令/Goal，内部订阅相关 Agent 事件递增 revision，并同步 Goal UI store；Bot 额外跟踪轮次、审批、提问和消息替换，提供带 revision 的消息快照，不按 token 更新。ACP 会话排除 Goal，`invalidate()` 供 Goal 动作后强制刷新 |
| [use-skills-manager.ts](../../../../src/hooks/use-skills-manager.ts) | 282 | Skills 面板数据层（从 skills-dialog 组件抽出）：列表/详情加载竞态守卫、选中集保存的串行队列 + generation/sequence 双版本号乐观更新与失败回滚到 confirmed 集、撤销 toast；保存成功即失效 slash 目录缓存（invalidateSlashCatalog，见 lib/slash-catalog）；HTTP 在 `@/lib/skills-client` |
| [useAgentSessionEvents.ts](../../../../src/hooks/useAgentSessionEvents.ts) | 96 | Agent 事件 → 会话列表联动 / 任务 Toast / 系统通知的统一出口（scheduled_task_started 展开项目并拉会话分页、session_created/title_updated/agent_end/session_forked 同步列表、scheduled_task_notification 与 bot_heartbeat_notification 的 Toast+通知）；事件类型守卫在 `src/lib/agent-event-guards.ts` |
| [useChatFileOpener.ts](../../../../src/hooks/useChatFileOpener.ts) | 179 | 对话内本地文件路径打开规则（原 MainApp 的 openLocalFilePathFromChat）：QuickForge 临时文本附件走 `/open-text-attachment`；工作区内路径支持独立 `line` 参数及路径尾部 `:line` / `:line:col` / `#L行号` 解析，按 `/resolve-path` 归一化后演示文稿走系统打开/下载、PDF/Word/Excel 分流 Document 预览、图片分流 Browser、其余开 Reader tab 并透传目标行定位；项目外或无项目会话中的本机绝对路径（及目录）自动回退 `POST /api/filesystem/open-local` 由本机系统默认程序或文件管理器打开（不绕过 `WORKSPACE_SENSITIVE_PATH`）；全链路带「当前项目 + 请求序号 + inspector scope」三重迟到守卫 |
| [useDeletedProjectRecovery.ts](../../../../src/hooks/useDeletedProjectRecovery.ts) | 90 | 「当前会话的项目已被删除」恢复策略执行：判据来自 `src/lib/deleted-project-recovery.ts`（纯函数），发现项目消失时收起挂在该项目上的瞬态 UI（inspector/预览/终端/产物/请求序号）并按「激活项目或全局」新建空会话兜底，失败清恢复标记等待重试 |
| [useArtifactPreviewActions.ts](../../../../src/hooks/useArtifactPreviewActions.ts) | 149 | 产物预览统一规则：openArtifactPreview 按 Reader/Document/Browser 分流（产物列表与工具卡片同源）；openLivePresentedArtifacts 是自动预览唯一入口（live `tool_execution_end` 事件驱动，非状态差分；bot 项目直接返回、不自动弹面板）；文件卡三动作（预览/审查 diff/外部打开）与工具卡片预览桥接（ui-store 请求信号） |
| [useAppEventBridges.ts](../../../../src/hooks/useAppEventBridges.ts) | 164 | Inspector 子树之外的「意图桥」：view-command-log / background-tasks-open / goal-summary / subagent-run / workflow-run / open-agent-browser 六个窗口事件转 Inspector tab 打开请求；agent 开始驱动 `mcp__browser__*`（兼容 `mcp__desktop-browser__*`）时每轮自动切到右侧统一 `browser` 标签，切换会话时自动清空单轮去重集合避免切回同轮不弹开 |
| [useBotWorkspace.ts](../../../../src/hooks/useBotWorkspace.ts) | 314 | bot 模式工作区状态：bot 列表加载（bot 模式期间 30s 轮询刷新，侧栏「X 分钟前」跟随聊天/心跳更新；刷新带请求序号，先发后到的旧整表响应不覆盖本地新建/删除/改动）/增删改/拖动排序（乐观+失败回滚）/催醒；模式切换（进模式先刷新再自动打开第一个 bot、退模式反向补偿落到新对话空态）；主区吉祥物状态派生与 composer 显示开关 |
| [useSideChatPanel.ts](../../../../src/hooks/useSideChatPanel.ts) | 285 | Workspace Inspector 侧聊宿主状态：按 `sessionId` 隔离的 LRU 实例池（流式运行中的会话不被驱逐）与草稿持久化；切入会话时异步从服务端 SQLite（`/api/side-chat/history`）水合历史并带代次/`mutationVersion` 防覆盖守卫；切换主会话或关闭 Tab 不清空，仅显式清空按钮触发 `reset()` + `DELETE /api/side-chat/history` |
| [useNewChatEmptyState.ts](../../../../src/hooks/useNewChatEmptyState.ts) | 179 | 「新对话」空态判定（真的没有会话，回滚产生的空消息会话不算）与新建会话路由：startNew* 三入口按「默认项目优先、显式全局其次」路由且 bot 项目永不落点；taskLauncher 显式新建意图的世代号可见性跟踪；欢迎语 key 在渲染期按「空态开 / 关」切换并记住上次 key，相邻两次新对话不撞句 |
| [useWorkbenchScreensaver.ts](../../../../src/hooks/useWorkbenchScreensaver.ts) | 125 | 空闲接管屏幕的引擎（工作台待机 / 经典屏保共用）：设置开启后页面无操作达到配置时长（默认 10 分钟，取自 `workbenchScreensaver.idleMinutes`）自动接管全屏，进哪种形态由 `workbenchScreensaver.style` 决定（`idleScreenMode`：工作台 → `idle`、屏保 → `screensaver`）；移动鼠标与滚轮不退出待机或屏保；工作台待机（`idle`）保持完整可操作，点击 / 按键 / 滚轮 / 触摸后平滑唤醒为常规打开的工作台（不关闭）；经典屏保（`screensaver`）与全屏预览（`preview`）由点击 / 按键 / 触摸退出并拦截后续合成 click 防误点；设置里关掉开关时到点画面自动退出（预览不动）；刻意不监听 scroll（流式输出的自动滚动不算有人）；手动打开的工作台不受活动影响；5s 巡检一次；AppStorage 未就绪时每秒重试读配置 |

---

## App 三域编排（phase hooks）

| 模块 | 职责 / 调用阶段 |
|------|----------------|
| [useAppTerminal.ts](../../../../src/hooks/useAppTerminal.ts) | state/ref 独立初始化；原晚期位置订阅 Markdown 命令，保留 remote 拒绝、确认流程、递增 ID 与匹配回执消费、监听清理 |
| [useAppGit.ts](../../../../src/hooks/useAppGit.ts) | 顶栏 Git state、full status 请求与旧结果隔离、0ms 初刷、工具结束 400ms force debounce、checkout/toast；菜单 click/blur 清理由独立晚期 hook 承担；开合与 titleGitStatus 状态在 `src/stores/git-store.ts`（hook 为兼容层） |
| [useAppLoadingTransitions.ts](../../../../src/hooks/useAppLoadingTransitions.ts) | state/minimum/loading effects/actions/exit 分阶段调用；1350ms splash 最短展示、280ms退出与会话淡出、双 RAF 延后加载、token 防旧回调和卸载取消；**另含 10s 过渡看门狗**——遮罩只由面板的 ready 回调下马（单信号），信号一旦丢失就是永久卡死，故到时把 `rendered` 置为当前 `visible`（复用正常 280ms 淡出）并 `logger.warn`。它只是安全网：正常打开在 300ms 量级，绝不走这条 |

这些模块由 `MainApp` 实际调用，不重建 `useAppBootstrap` / `useAgentManager`。拆开 phase 是为了保持与其他 hooks/effects 的原相对顺序，不能为了集中调用而一并移到组件顶部。Git 与聊天文件请求仍共用 App 的 `currentToolProjectIdRef`，跨域 scope invalidation 留 App；URL 恢复/写入仍由既有 Bootstrap/AgentManager 管理，JSX及产品时序不变。

保护测试：`tests/frontend/app-domain-hooks.test.ts` 调用真实 hooks，覆盖命令消费、异步旧结果、定时器/监听清理及过渡时序。`helpers/hook-lifecycle.ts` 提供无 DOM 的同步测试运行器（稳定 setter/ref/callback、commit 后 effects、先 cleanup 后 setup）；不是 React StrictMode、并发或浏览器 E2E 验收。默认 CI 不依赖本地搬迁快照；显式 `QF_APP_BASELINE_TEST=1` 仅用于保存原 App 的本地审计重放。

## 核心 Hooks 说明

### useAppBootstrap.ts (260 行)

应用启动时执行的一次性初始化（含 Settings 快照 stale-while-revalidate 加速）:
1. 发起本地 IndexedDB 设置快照读取（语言/外观/字号/工具展示，`app-settings-cache` store），命中即预应用；异步读取不阻塞后续序列
2. `initializePiStorage()` 完成 health 检查并构造 Storage 后端；随后 fire-and-forget 刷新会话列表
3. 串行服务器校准并覆盖预应用值：`initializeAppLanguage` → `loadToolDisplaySettings` → `loadAndApplyAppearanceSettings` → `loadAndApplyFontSizeSettings`
4. 加载项目列表与活跃项目、Agent 访问模式
5. 模型目录/active-model 与「最近一次选择的思考等级」（active-thinking-level）决策后创建启动会话；URL 携带 `?session=` 时统一委托 `useAgentManager.loadSession()` 走可取消的单次服务端恢复链路
6. 校准后的 4 个设置值回写本地快照（成功路径 best-effort），随后标记 `ready`；标记模型是否已配置（`needsModelSetup`）

### useAgentManager.ts (504 行)

核心 Agent 管理 Hook，封装了 Agent 的完整生命周期:
- **创建/销毁 Agent**: `createAgent()`, `destroyAgent()`
- **会话加载**: `loadSession(sessionId)` — 通过单次 `POST /api/agents/:sessionId/restore` 获取服务端权威快照，不再先下载 Session、再把完整 messages 上传回服务端、最后重复请求 state；切换会话时会取消旧恢复请求，仅最新请求可挂载到界面；同一 Session 的并发打开会复用正在进行的 Promise，避免连续点击取消后重新下载
- **消息同步**: `syncSessionUI()` — 从 ServerAgent 同步消息到 UI
- **会话列表**: `refreshSessions()` 负责完整刷新，并在 250ms 窗口内做 in-flight 合并（`agent_end` 的全局订阅与 `syncSessionUI` 两路、跨标签广播与 visibilitychange 叠加时不再各发一轮）；`session_created` / `title_updated` SSE 分别用于局部插入会话和更新标题；归档/删除会话（`useSessionActions.archiveSession`）走本地乐观移除（`useSessionPagination.removeSession`）+ 跨 tab 广播，不做全量刷新以避免侧栏列表闪烁
- **标题生成**: 服务端先持久化首条消息及 fallback 标题，再异步生成 AI 标题；用户手动重命名优先
- **后台任务**: 管理后台运行的任务状态；采用保守 LRU，始终保留当前会话和 running/streaming Agent，最多保留 5 个非当前空闲 Agent，淘汰时统一 unsubscribe、dispose 并清理本地状态；再次打开会话时由 ServerAgent 从服务端权威状态恢复
- **排队消息后台续发**: 新建、恢复会话共用 `agent-manager/task-subscription.ts`，后台 task 收到 `agent_end` 时触发该会话排队消息的后台续发——正常结束（非 aborted/error）调 `src/lib/message-queue-drainer.ts` 的 `drainStoredMessageQueue` 逐条发送，`aborted`/`error`（含错误消息推导）调 `pauseStoredMessageQueue` 暂停并区分原因；仅后台 task 触发，当前查看中的会话仍由面板既有链路处理，避免双写
- **对话压缩**: 支持 `/summary` 创建总结后的新对话，支持 `/compact` 在当前会话内滚动压缩上下文
- **Deferred 交接**: 真实会话建成时先用 `createAgent` 的 `handoffMessages` 把用户已经看到的乐观消息装进真实 agent，再把它 attach 到视图——否则真实 agent 会以「0 条消息」的空会话形态上屏一帧，被空态规则判成全新空对话（自动落项目），把正在进行的会话顶掉、消息也发不出去
- **全局会话默认工作目录**: 通过 `defaultWorkspaceRef`（来自 `useProject.defaultWorkspace`）为 global 作用域会话注入合成 project（id=`default`，指向 `~/.quickforge/workspace`），从而启用工作区面板/终端/Git；该合成 id 仅用于前端 UI 与 REST 端点，不会作为 `projectId` 发往后端创建 Agent

### useChatActions.ts (339 行)

聊天交互操作。**按位置的动作入参一律是 `agent.state.messages` 的下标**（行上 `data-message-index` = 渲染窗口起点 + 窗口内序号，与 `state.messages` 同坐标系；装饰层在按钮触发时现读，不缓存）。按需分页时代的「会话绝对 `seq` + `src/lib/message-coordinates.ts` 换算 + `ensureMessagesLoaded(seq)` 取页 + `historyUnavailable` 提示」已随分页回退一并删除；坐标口径见 `docs/architecture/message-log-consistency.zh-CN.md` §4:
- `startNewGlobalChat()` / `startNewProjectChat()` — 创建延迟会话，首条消息发送时才创建真实 Session
- `rollbackFromMessage(messageIndex)` — 回滚到指定消息，并把原文案回填到输入框（`performRollback(messageIndex, true)`）
- `rollbackForResend(messageIndex)` — 就地编辑「发送」的截断半步：只移除该条及之后的历史、不回填输入框（`performRollback(messageIndex, false)`），新文案由 `ChatPanelHost` 立刻交给 composer 的 `onSend`；无论截断后是否还有消息（编辑的是第一条时为空）都**留在当前会话**，绝不删会话/新建 agent，否则 `attachToView` 的 `?session=` 改写会表现为「跳回新对话页」。删空会话 + 重建只保留给 `rollbackFromMessage` 的传统回滚
- `forkFromMessage(messageIndex)` — 从指定消息分叉新对话（新 sessionId + `[fork] ` 标题前缀；服务端 createAgent 会立即持久化该会话，因此无需再发消息就出现在侧栏）；新会话的上下文取自 `state.messages.slice(0, messageIndex + 1)`，发送前还原附件
- `retryFromMessage(messageIndex)` — 成功轮：`trimTrailingMessages(messageIndex + 1)` 乐观截断到该轮后 `continue()`；失败轮：保留历史、追加「继续」消息再 `continue(continueMessage)`（已跑过的工具调用不被裁掉）
- `copyAnswer(text)` — 复制回答到剪贴板
- `performRollback`（内部）**不写消息数组**：截断后的历史由 `ServerAgent.rollback(messageIndex)` 自己采纳并广播，hook 只拿返回结果判断成功与否。agent 层把下标加上 `messageBaseSeq` 换成服务端全量下标发过去，响应按「全量坐标」采纳（`baseSeq` 归零）。重试的乐观截断走 agent 的 `trimTrailingMessages(keepCount)`，因此消息数组只剩 `ServerAgent.applyLog` 一个写入入口

### useModelActions.ts (265 行)

模型/供应商配置操作:
- `openModelSettings()` / `openModelSetupPreset(preset)` — 打开自定义模型设置页，或通过预设深链直达对应服务商草稿
- `activateConfiguredModel()` — 激活首个可用模型，无当前 agent 时优先通过 `startDeferredSession` 进入新对话空态
- `openCustomModelSelector()` — 切换当前模型；聊天模型选择器只显示未隐藏的自定义模型
- 初始化/切换活动模型与思考等级同步

### useCrossTabSync.ts (101 行)

- 使用 `BroadcastChannel` API (`quickforge-sync`)
- 同步事件: `sessions-changed`, `projects-changed`, `settings-changed`
- 页面可见性变化时自动刷新 (`visibilitychange`)

### useSessionPagination.ts (416 行)

- 全局/项目会话分页 (每页 20 条)
- 四路分页状态存于 `src/stores/sessions-store.ts`（zustand，action 引用恒定，set 同步应用）；hook 为兼容层，返回结构与签名不变，仅 App.tsx 消费
- requestVersion 版本守卫与 250ms in-flight 合并轮保留在 hook 内（hook 实例级 useRef 语义，不随状态下沉 store）；旧的 pagesRef 手动镜像由 `useSessionsStore.getState()` 同步读取替代
- 首次刷新并行请求置顶与全局首屏，随后按视图加载已展开项目或项目时间线，避免无必要的串行等待
- 支持 `session_created` 局部插入与 `title_updated` 局部标题更新，避免纯标题变化触发全列表刷新
- 展开/折叠项目时自动加载；启动阶段会等待 Storage backend 就绪后再刷新已恢复的展开项目，避免残留虚假的加载状态
- 跟踪加载状态 (`hasMore`, `loading`)

### useVisibleRuntimeStatuses.ts (137 行)

- 监听可见会话的后台任务运行状态
- 通过 `fetchActiveAgentStatuses` 轮询 + SSE 订阅
- 每 5 秒自动刷新

### useMobileViewport.ts (40 行)

- 封装手机窄屏断点（`MOBILE_VIEWPORT_MEDIA_QUERY = '(max-width: 767px)'`）与触控手机设备判别（`TOUCH_MOBILE_MEDIA_QUERY = '(max-width: 767px) and (pointer: coarse)'`），无浏览器环境时安全返回 `false`
- `useMobileViewport(forceMobile = false)` 通过 `window.matchMedia` 监听 `change` 事件，同时支持原生移动壳强制开启；`isMobileViewportNow()` 与 `isTouchMobileDevice()` 提供同步快照读取
- 消费方：`src/App.tsx`（`useMobileViewport(mobileShell)` 驱动全局移动端视图态）、`src/components/chat/NewChatProjectPicker.tsx`（切换桌面浮层与 `MobileBottomSheet`）、`src/components/chat/surface/ComposerPlusMenu.tsx` 与 `ComposerAccessControls.tsx`（`isMobileViewportNow()`）、`src/components/chat/surface/MessageEditor.tsx`（`isTouchMobileDevice()` 决定软键盘回车行为）
