## Goal v2 当前契约：DSH 式工具 + 单行条带 + 行内编辑

`src/lib/goal.ts` 在 legacy `GoalState` 上增加可选 `phase`（active/paused/blocked/complete）、`activation`（armed/disarmed）、`runtime`（planning/executing/verifying/waiting_*/pausing）、`plan`、`maxRounds`、`roundsStarted`、`blockerInfo`。服务端默认新目标走 v2；旧快照仍只有 `status`。`normalizeGoalState` 同时接受两种形状，v2 字段缺失时回退 legacy。v2 revise 不要求静止也不改变 phase（DSH 对标）：active+armed 的在途轮次由 revision fence 失效并在下一轮重新规划，paused/blocked 保持原 phase 直到用户 resume。

条带为 DSH 式**单行**（图标 + phase + 截断目标 + 操作），不再显示时长；v2 目标可从条带铅笔按钮**行内编辑**（input + ✓/✕，Enter 保存 Escape 取消，与排队消息编辑交互一致），legacy 仍走 Inspector 的 pause→revise。

`/goal` 命令支持裸状态、create、`edit/pause/resume/clear`；动作命令直接返回文本结果，不启动模型轮次。

## Legacy Goal 契约：自动执行与无限累计时间

规划整轮只读，正常轮末及持久化成功后自动执行，不需要计划确认。新 Goal 的 maxActiveDurationMs 为 JSON null（无限），累计用时仍记录，默认轮次20（设置·通用可配置），保留防空转/重复失败、工具审批、必要提问、暂停取消及单工具超时。旧快照不自动执行或改写终态；显式 resume/extend_resume/revise 移除旧时间上限，extend_resume 保留 CAS 且只给耗尽轮次追加配置轮次（默认 20）。有计划恢复 running，无计划重新 planning。complete 保留可信证据与正常轮末持久化屏障；needs_review 报告改为 blocked 并说明无法验证原因，不伪造 passed。历史 human evidence 与 accept API 兼容。当前聊天 controller 不再生成确认按钮，Inspector/card 不提供验收动作；历史 renderer 保留当时事实。

# `src/lib/` — 前端工具库

包含前端工具模块，涵盖存储、聊天逻辑、本地工具、国际化、设置选项卡等。

## 对话轨迹投影（`conversation-trace.ts`）

`buildConversationTrace(messages, { pendingToolCalls, now })` 把 `agent.state.messages` 折成 `Turn → Step → Tool`，是轨迹视图唯一的数据来源。不上报、不落盘、不改协议——所有时间戳都取自已持久化的字段。

- **轮次规则与过程折叠一致**：遇 `user` / `user-with-attachments` 开新一轮，之后所有 `assistant` 归入该轮；assistant 开头的会话（seeded / resumed）单独成轮；`artifact` 跳过。与 `panel-decoration/process-folding.ts` 的 `decorateProcessBlocks` 同一语义，不引入第二套分组。
- **耗时只来自记录**：`details.quickforgeTiming`（服务端 `tool-wiring.mjs` 写入，canonical JSON 不裁剪）→ `startedAt` / `finishedAt` / `durationMs`。`step.durationMs` 取「到下一个 step / 下一轮 user 的间隔」，尾步回退到最后一个已结束工具；两者都没有时为 `undefined` 而不是 `0`。
- **`now` 是注入的**：默认 `Date.now()`，测试传固定值。投影内部的时长计算不各自读时钟；视图内也不调 `Date.now()`（`react-hooks/purity`），改由组件顶层把 `now` 传给行组件。
- **状态判定**：有 result → `isError ? 'error' : 'done'`；无 result 且在 `pendingToolCalls` → `running`；无 result 且不在 → `interrupted`（中止/崩溃），刻意保留而非隐藏。
- **并行组**：同一条 assistant 消息内 ≥2 个 `toolCall` 时，全部标 `parallelGroupId = 'assistant-<index>'`；单个调用不标。
- **布局三模式**：`layoutTraceSpans(model, mode)` 返回 `{ id, lane, left, width }` 百分比。`sequence` 按时间顺序等宽串行；`duration` 每轨内按实际耗时分配；`time` 按真实时钟。短记录保底 0.9% 宽度。`traceTurnMarkers` 只在 `time` 模式下有意义。
- **格式化不编数字**：`formatTraceDuration(undefined)` / `formatTraceTokens(undefined)` 返回 `—`；`formatTraceClock(undefined)` 同样。
- 辅助：`traceRows()`（Ledger 行）、`traceRowMatches()`（搜索）、`traceBounds()`。

消费方：`src/components/chat/trace/ConversationTraceView.tsx`。设计与边界见 [对话轨迹](../../../architecture/conversation-trace.zh-CN.md)。

## Goal 分隔线元数据实时同步

- `server-agent/goal-iteration-markers.ts` 对 split SSE state / GET state 的 `goalIterationMarkers` 做窄合并：只接收原索引存在且 role、可用 id/timestamp 匹配的条目，至少须有 id 或 timestamp 可验证；不追加消息、不移动锚点、不替换正文或无关 details。未知 kind 拒绝，legacy 无 kind 保留 execution 兼容。
- 最新 marker snapshot 留存，在后到的 message/agent end、增量或全量消息对账合并后重放；重放不覆盖已存在的更新 marker（按 finishedAt 守卫）。snapshot 后到也立即合并已有消息，避免相同 message count 导致分隔线直到刷新才出现。full state 同样可独立合并 metadata，但不放宽 streaming 期间正文替换门禁。
- 仅 marker 实际变化才替换必要消息条目、推进消息 watermark，并发出专用本地 `message_metadata_updated`。不是伪造 `messages_replaced`：`ChatPanelHost` 仅刷新窗口消息和装饰，不清 streaming process groups、不触发 composer draft 恢复。`goal_updated` 仍只走独立 Goal 水位、不推进消息 watermark。
- `i18n.ts` 提供规划/执行阶段文案；规划 iteration 可为 0，但不展示执行轮数。「计划已就绪」只消费服务端正常提交 plan 轮末与成功保存后的 marker，complete 工具成功也不冒充 completed。服务端 staged pair / CAS / 取消优先屏障见 [服务端契约](../../server/README.md#goal-自动完成与迭代记录现行契约)。
- 相关验证：`tests/frontend/server-agent.test.ts`、`goal-iteration-divider.test.ts`、`message-actions.test.ts`；自动测试不等同真实浏览器或现场模型验收。考虑 SVG 后复用现有细线/SVG 图标，无需额外流程图。

## Goal 报告工具呈现契约

- `local-tools.ts` 导入时注册 `goal_report`，不依赖 `/api/tools` 返回该会话专属工具。复用 local-tool shell、summary、状态图标与原生 details；固定默认收起（与其他工具卡一致，`initiallyOpen={false}`，不随任何设置变化，`toolDetailsOpenMemory` 手动开合记忆优先，detailed 模式只控制内容渲染），可折叠。卡体为普通工具行形态（无卡片框、无 tone 染色），展开内容区带轻量边框（复用 code-block 框配方 border-border/rounded-lg，无背景无阴影，仅点开后可见），正文与普通工具统一为消息字号 ×0.8；类型图标为靶心 `GoalIcon`（内联 SVG），验收标准按 `criteriaDetails` 状态渲染通过/失败/待审/待定四种图标，范围改 mono chip，阻塞原因加固定 warning 色警示左框。
- `goal-report-history.ts` 只读取成功结果 `details.type: goal_report_result` 内的 `goal`，不把请求参数、旧英文正文或当前 Goal 当成已记录计划。plan 有摘要与有效准则才显示「计划已生成」；快照为 awaiting_confirmation 时明确显示「当时等待确认」，不声称当前仍需确认。`criteriaDetails` 把每项准则归一为 description + status（pending/passed/failed/needs_review），`criteria` 字符串数组保留兼容。
- running/error/缺失结果不展示成功快照；progress/blocked/needs_review/complete 等动作保留报告语义与摘要、阻塞原因，尤其 complete 工具成功不等于目标已完成。旧结果正文按纯文本回退，不解析成 Goal 状态，完整 JSON 仅详细模式显示。
- Renderer 只展示历史内容，不生成计划确认 mount 或按钮；`ChatPanelHost` 的 controller 接线保留为 inert 兼容接口，不派发任何操作，以避免本轮扩展到装饰生命周期重构。自动执行只由服务端正常规划轮末持久化屏障触发。
- 当前 UI 无计划确认或最终验收入口；历史 awaiting_confirmation 只表示当时事实，历史 human evidence/accept API 保留兼容。必要提问、工具审批、预算追加确认、暂停/取消与编辑仍可用。
- 这是客户端预检，不新增后端 CAS；HTTP 已发之后跨客户端替换目标仍是既有 confirm API 边界，不能撤回/保证原子性。缺身份、旧消息或无法证明最新计划时不展示动作，可经 Inspector 使用现有入口。所有不可信正文经 React 文本节点或 textContent 输出，不使用 HTML 注入；中英 key 成对维护。工具卡不再使用 tone 变量/染色（与其他工具行一致），准则四态图标配色保留。
- 验证见 `tests/frontend/goal-report-renderer.test.ts`（纯模型与真实 renderer class 的惰性模板捕获）；不是浏览器 CSS/焦点/屏幕阅读器验收。目标图标与准则状态图标均为内联细线 SVG，无新增外部资源。

## Goal 控制工具呈现契约

- `local-tools.ts` 在导入时注册 `get_goal`、`create_goal`、`update_goal`，三者共用 `GoalToolRenderer`。卡片沿用 `goal_report` 的无边框 summary 行、靶心图标和默认收起；展开正文复用 `quickforge-goal-report-tool-body`，字号与 `goal_report` 一样统一为消息字号 ×0.8。
- `goal-tool-history.ts` 只在调用成功后解析工具结果正文里的 compact goal JSON。摘要按工具显示读取/创建/更新，并附动作、phase 与目标；空读取显示「无目标」。phase 仅接受 active/paused/blocked/complete，activation 仅接受 armed/disarmed。
- running、error、未返回和畸形结果不展示已记录目标。更新动作与请求中的目标/阻塞原因只作为调用前回退；成功结果优先使用服务端返回值。非 JSON 旧正文按纯文本展示，完整 JSON 仅详细模式可见。
- 卡片是历史只读投影，不生成暂停、继续、完成或其他操作按钮。中英文案成对维护在 `goalTool*`。验证见 `tests/frontend/goal-tool-renderer.test.ts`。

## Goal 错误文案本地化消费契约

- `server-agent/goal-actions.ts` 的 `updateGoal`（`ServerAgent.updateGoal` 委托）对非 2xx 响应解析 body 的 `code` 字段并挂到抛出 Error 的 `.code`（message 仍取 `payload.error`，缺失时兜底 `Failed to update goal: HTTP <status>`，行为不变）；不识别的 code 原样保留，由展示层决定映射。
- `goal-ui.ts` 新增 `GOAL_ACTION_ERROR_KEY`（11 个静态码：`GOAL_ACTIVE` / `GOAL_SESSION_BUSY` / `GOAL_BUDGET_EXHAUSTED` / `GOAL_REVISION_CONFLICT` / `GOAL_BUDGET_NOT_EXHAUSTED` / `GOAL_OBJECTIVE_REQUIRED` / `GOAL_ACTION_INVALID` / `GOAL_NOT_FOUND` / `GOAL_UNAVAILABLE` / `SESSION_NOT_FOUND` / `SESSION_PERSIST_FAILED`，i18n `goalError*` 中英成对）与 `goalActionErrorMessage(error)`：已知码显示本地化文案，未知/无码回退 Error 的英文 message，再兜底通用 `goalActionFailed`；`runGoalUiAction` 失败统一走该函数，动作面不各自翻译。
- `goal-report-history.ts` 按 `details.type === 'goal_report_error'` 的 `details.code` 映射 15 个 `goalReportError*` key 显示本地化正文；无 code / 未知码（含历史旧数据与 `aborted` / `timedOut`）透传服务端原文，不猜语义。服务端错误契约见 [Goal 错误码与文案本地化](../../server/README.md#goal-错误码与文案本地化现行契约)。

---

| 文件 | 行数 | 用途 |
|------|------|------|
| `i18n.ts` | 6158 | 国际化（中/英）翻译和语言管理；`applyAppLanguageFromSnapshot` 供启动快照预应用（不写库不 reload）；surface 文案统一走 `appTranslations.en/zh`，新增/修改 surface 文案必须同时补中英键；**未知键兜到键名本身**（返回键名而不是 `undefined`、带 params 也不抛 `TypeError`），开发态再补一条 `console.warn` |
| `error-messages.ts` | 42 | 已知上游代码异常文案的展示层国际化：`translateErrorMessage(message)` 以「精确/参数正则 → i18n key」规则表映射 pi-ai（Request was aborted、流异常结束）、ai-http-logger（AI stream idle/total timeout）、undici fetch failed 与 server-agent prompt HTTP 兜底等已知英文异常串；数据层保持原文（持久化、appendAssistantErrorMessageOnce 去重、subagent trace 去重都依赖原始文本），仅在展示层（message-actions 错误红块装饰、local-tools subagent 错误原因卡）调用；未匹配的动态正文原样显示 |
| `error-noise.ts` | 7 | 良性错误噪音识别：`isResizeObserverLoopError(value)` 对字符串或 `Error.message` 匹配 `ResizeObserver loop`（覆盖 "completed with undelivered notifications" 与 "loop limit exceeded" 变体，普通对象不识别）；`main.tsx` 全局 error/unhandledrejection 入口命中即降级 `logger.debug`（`quickforge_debug=1` 才可见），真实错误仍按 error 级别上报 |
| `pi-chat.ts` | 477 | Pi Chat 初始化和模型管理 |
| `goal.ts` | 398 | Goal 模式前后端共享契约：状态/准则/证据/预算类型、防御归一化（容忍旧服务端缺字段、坏项丢弃）、状态语义纯函数（终态/活跃/旋转、可编辑/可确认/可暂停/可恢复/可接受、`goalAcceptanceCheck` 与时长整分钟展示） |
| `goal-ui.ts` | — | Goal UI 共享 store：按 `sessionId + goalId` 管理 pending / dirty / error 与草稿；运行中可保留草稿，外部 objective 冲突保留 dirty 文本；dirty 允许 `revise` / `pause` / `cancel`，其余动作受守卫；挂载钉键/释放与 LRU 保留草稿，导航事件携带 progress/edit 打开侧栏 |
| `goal-edit.ts` | — | 目标安全保存编排：确认 pause、限时等待权威 paused 且非 streaming，再 revise；校验 session/goal/基线，支持取消只读等待，不重试 POST、客户端不另发 confirm/resume；服务端 revise 的新规划正常持久化后自动执行 |
| `server-agent.ts` | 34 | 上帝模块治理⑥（2026-11-12）后的**门面**：只 re-export `ServerAgent` 类（`server-agent/agent.ts`）、`fetchActiveAgentStatuses`（`server-agent/runtime-status.ts`）与既有 SSE 单例/共享类型（`global-agent-sse-client.ts` / `server-agent-types.ts`）；导出面与拆分前逐名一致，21 个导入方零改动 |
| `server-agent/` | — | ServerAgent 拆分目录（原 2817 行单文件，纯重构逐字迁出）：`core.ts`（`ServerAgentState` 状态形状 + `ServerAgentCore` 内部协作面：类在构造时以闭包构建一次，模块经 core 读写私有状态，不复制实现）；`agent.ts`（类本体：字段/构造/订阅/租约薄门面/prompt·steer·continue 等委托 + 静态工厂入口 + 私有 `handleSseEvent`/`applyLog`/watchdog，测试经 cast 触达的私有成员全部保留在类上）；HTTP 动作族 `prompt-actions.ts`（prompt/retry/steer/followUp/continue/abort + stash 消费）、`approval-actions.ts`（approve/reject/answerAsk）、`goal-actions.ts`（updateGoal/refreshGoalForSave）、`rollback-actions.ts`（会话回滚/轮级预检与执行/guards，轮级两方法走轻量 `AgentHttpTarget` 兼容原型实例）；状态同步族 `state-sync.ts`（`/state`·`/status` 执行体）；历史族 `messages-channel.ts`（分页拉消息）、`history-reconcile.ts`（拉尾对账+退避重试、hydrate/ensureFullHistory）；事件族 `sse-dispatch.ts`（26 case 分发，`返回 true`=原 `break` 由分发层转发、`false`=族内自行处理转发）+ 按事件族拆的 `sse-state-frame.ts`（state 帧）、`sse-run-lifecycle.ts`（agent_start/agent_end/message_update）、`sse-message-sync.ts`（message_end/turn_end/messages_replaced/resync）、`sse-tool-events.ts`（tool_execution_*→subagent/workflow 发布器）、`sse-approvals.ts`（审批与 ask）、`sse-goal-events.ts`、`sse-compaction-events.ts`（压缩通知/persist_degraded）、`sse-session-events.ts`（error/background_commands/session_lease）；`goal-iteration-markers.ts`（marker 窄合并/收集/重放）、`snapshot.ts`（initialStateFromSnapshot）、`factories.ts`（loadView/restore/create，实例化与坐标落地经 hooks 回到类）、`errors.ts`（服务端错误文案助手）、`runtime-status.ts`（侧栏状态轮询去抖） |
| `server-agent-types.ts` | 281 | 共享类型与事件边界：ServerAgentLocalEvent、只读 type?: unknown 的 ServerAgentWireEvent；无运行时依赖（`AgentAccessMode` 为 type-only 取自 `agent-access-mode.ts`） |
| `server-agent-http.ts` | 16 | `fetchJsonWithTimeout`：请求超时、外部取消转发、JSON 解析与资源清理 |
| `global-agent-sse-client.ts` | 357 | 全局 SSE 单例、按会话分发、连接状态订阅、重连退避与健康探测 |
| `session-lease-client.ts` | 151 | 会话写入租约客户端：标签页级 `clientId`（sessionStorage，刷新不变/新标签页新值）、`acquireLease` / `takeOverLease` / `releaseLease`（`POST\|DELETE /api/agents/:id/lease`，带 `x-quickforge-client-id` 头）、`leaseSnapshotFromWire` 把 `{clientId}` 翻译成 `owner`/`observer`，20s 心跳常量；409 与网络失败一律不降级成「可写」 |
| `session-lease-controller.ts` | 121 | 会话写租约协作者：心跳、启用/接管/重试、连续失败降级、unsupported 停表、SSE wire 合并、dispose 释放与 `writeHeaders`；`ServerAgent` 只保留公共门面并把 snapshot 写入自身 state |
| `goal-state-controller.ts` | 65 | Goal 快照排序协作者：同 id revision 单调、跨 id/null 的 watermark 捕获与过期拒绝、新 revision 补采；只决定 snapshot 是否可采用，HTTP 动作与 streaming 守卫仍在 `ServerAgent` |
| `selected-capabilities.ts` | 82 | 用户本轮插件选择的前端统一规范化/快照：合法类型与字符串边界、`type+pluginName+name` 去重、顺序保持、最多 4 项，持久化/历史读取快照均剥离 description |
| `hooks-settings.ts` | 182 | Hooks 设置前端镜像：`HOOKS_SETTINGS_KEY`（`hooks-settings`）、事件枚举（6 种）/变量表、`HookConfig` / `HooksSettings` / `HookExecutionRecord` 类型（record 的 `event` 兼容手动测试合成事件 `'test'`，status 枚举 `success`/`error`/`timeout`）、timeout clamp 1–300s（默认 10s）、`normalizeHooksSettings` 防御规范化（非法动作 Hook 整体丢弃）、`load/saveHooksSettings` 经 AppStorage settings store 读写（PUT 后由 server 触发引擎缓存刷新）；服务端契约见 [server/hooks/](../../server/README.md#hooks--hooks-事件钩子) |
| `deferred-session-agent.ts` | 316 | 新会话首条消息前的延迟 Agent 代理：本地先渲染乐观消息，`prompt()` 时才创建真实 `ServerAgent`，并把暂存的 capabilities / contextReferences / promptMode 转发给真实 Agent；交接时通过 `handoffMessages` 把乐观消息交出去，真实 Agent 带着消息上屏（不会先以空会话形态出现） |
| `indexeddb-cache.ts` | 335 | 通用 IndexedDB 只读缓存封装：惰性单例 open、条目级 schemaVersion、LRU+字节双预算淘汰、全部异常静默降级（供工作区/设置快照等缓存层复用） |
| `server-cache-key.ts` | 17 | 缓存归属的服务器标识解析：baseUrl → 直连后端 → 当前 origin → 'unknown'，供 IndexedDB 各缓存层按「哪一台后端」分区（原在已删除的 session-message-cache.ts 内，现独立） |
| `workspace-cache.ts` | 236 | Workspace 只读缓存 store（F13）：目录条目（SWR+30s TTL 新鲜判定）、展开路径、文件内容（size+mtimeMs 失效戳、>1MB 跳写）；复用 `IndexedDbCache` 与 `resolveServerCacheKey`，坏条目删除、不可用全程 no-op |
| `app-settings-cache.ts` | 100 | 启动 Settings 快照 store（F14）：追踪键白名单（language/外观/字号/工具展示）、结构校验读取（坏条目删除）、>4KB 跳写；`HttpStorageBackend.set` 经 `updateAppSettingSnapshotFromStorageSet` 写通，IndexedDB 不可用全程 no-op |
| `provider-keys-cache.ts` | 139 | Provider keys 前端内存缓存：provider→key 模块级 Map（null=已确认无 key）+ in-flight 并发去重；`HttpStorageBackend` 对 provider-keys store 读穿/写通（set/delete/clear 后广播），备份导入统一失效；跨标签经 BroadcastChannel('quickforge-sync') 'provider-keys-changed' 广播互失效（sourceTabId 自忽略），通道不可用静默降级 |
| `shared-server-agent.ts` | 522 | 共享会话 Agent 客户端 |
| `local-tools.ts` | 94 | QuickForge 工具渲染器注册入口（仅注册逻辑）：导入时注册全部 React 渲染器（见 `tool-renderers/`），`getLocalWorkspaceTools` 透传服务端工具元数据并幂等注册 MCP 渲染器；渲染实现全部在 `tool-renderers/`，subagent 运行详情由 React 组件 `components/workspace/SubagentRunDetailContent.tsx` 承担 |
| `tool-renderers/` | — | QuickForge 工具渲染器 React 实现集（按工具分文件，由原 local-tools 内联模板迁为 React）：`shared.tsx` 承载共用纯函数、attribute 驱动自定义元素（`quickforge-elapsed-time` / `quickforge-tool-marquee`）与 React 节点工厂（图标/状态/diff/按钮/code-block）；`local-workspace-tool-renderer.tsx`（本地工作区工具通用卡）、`subagent-tool-renderer.tsx`、`workflow-tool-renderer.tsx`（run_workflow 聊天摘要入口卡）；运行详情 `WorkflowRunDetailContent` 的 Agent 行已改为轻量入口（图标 + 任务名 + profile + 状态 + 外链提示），点击仍经 `subagentRunStore` + `OPEN_SUBAGENT_RUN_EVENT` 打开原 subagent 详情，不再调用 `renderSubagentRunSummary`（因此不显示当前工具跑马灯）、`generate-image-tool-renderer.tsx`、`ask-user-tool-renderer.tsx`（含 `askUserReviewRowsFromDetails` 回执行提取）、`goal-report-tool-renderer.tsx`、`goal-tool-renderer.tsx`（get/create/update goal 只读卡）、`todo-write-tool-renderer.tsx`、`mcp-tool-renderer.tsx`（含 `parseMcpToolName`）；`index.ts` 统一导出。渲染器 `render()` 返回 `{ content: ReactNode, isCustom }`，class 链与 DOM 结构逐字复刻原模板 |
| `tool-renderer-registry.ts` | — | 纯本地工具渲染器 registry（self-hosted-chat-ui T2/T8）：模块级 `Map<string, ToolRenderer>`，`registerToolRenderer` 覆盖同名注册、`getToolRenderer` 立即返回、未知工具返回 `undefined`（无任何包级回退）；`ToolRenderResult.content` 为纯 `ReactNode`，无 DOM 宿主、无跨会话共享渲染器，chat / side chat / subagent trace 共用同一批实现；`render(params, result, isStreaming?, options?)` 的第四个参数带 `toolCallId`，渲染器用它作开合记忆的 key |
| `code-highlight.ts` | 2654 | 自研聊天代码块语法高亮（无新依赖，对齐轮补齐 highlight.js 移除后的迁移缺口）：每语言族一个单遍线性 sticky-regex tokenizer（O(n)、无嵌套量词，防回溯灾难），16 组既有语言（javascript/jsx、typescript/tsx、json、bash/sh、python、css/scss/less、html/xml/svg、sql、java、c、cpp、go、rust、yaml、markdown、diff）+ 对齐轮新增 9 组（toml、ini、dockerfile、makefile、powershell、graphql、protobuf、nginx、apache），共 25 组（别名见 `LANGUAGE_ALIASES`），token → `qf-hl-*` class（13 个 token：comment/string/keyword/number/function/builtin/property/punct/tag/attr/addition/deletion/plain；其中 `punct` 与 `plain` 无独立样式——旧调色板没有 `.hljs-punctuation` 规则，故不声明 `--qf-hl-punct` 变量、标点与 plain 段一并继承正文字色；`addition`/`deletion` 对应旧 `.hljs-addition`/`.hljs-deletion` 的前景+底色对，`--qf-hl-addition/deletion-bg\|fg` 逐字等于旧 `--syntax-addition/deletion-*` 的亮/暗取值）；diff fence 严格按旧 highlight.js `Diff` 语法顺序 meta（hunk 头与 `***`/`---` 范围头，复用 `--qf-hl-number` 即旧 `.hljs-meta` 的 `--syntax-constant` 色）→ 注释（`Index: `/`index`/`===`/`---`/`*** `/`+++`/`diff --git` 整行、15 星分隔行）→ `+`/`!` 增行 → `-` 删行；超过 `MAX_HIGHLIGHT_LENGTH`（200KB）回退单一 plain 段；未注册的语言名改走保守通用回退 `tokenizeGeneric`（不再整块纯文本，纯文本仅限 `text`/`plaintext`/`txt`、空名与无判别 token 的输入；仍不做 hljs 式语言自动猜测）。已知局限为阅读级近似：JS/TS 模板串插值不再分词、正则字面量按前置显著 token 启发式（含 `/` 的字符类可提前截断）、JSX/Rust 嵌套注释与 bash heredoc/YAML block scalar 近似、流式中未闭合串/注释吞到行/块尾并随文本到达自愈。供 `chat/surface/CodeBlock.tsx` 消费；回归 `tests/frontend/code-highlight.test.ts` |
| `goal-report-history.ts` | — | Goal 工具历史只读投影：成功 `details.type === 'goal_report_result'` 的 goal 提取摘要/验收/范围；错误、运行中与缺失结果不冒充计划成功 |
| `render-cache.ts` | — | 内容寻址渲染缓存（进程内 LRU）：FNV-1a 摘要定位桶 + **命中时逐段严格比较原字符串**，摘要碰撞只会退化为 miss，绝不返回另一段内容的产物；`ContentCache` / `memoizeContent` / `memoizeContentAsync`（异步版本合并 in-flight）。接入 `chat-math.ts`（定界符预处理）、`code-highlight.ts`（`(language, code)` → segment 数组）、`mermaid-renderer.ts`（源码 → SVG）；产物只取决于输入内容，与组件生命周期无关，因此会话切换整树 remount 时这些计算不再重复。缓存值是共享只读产物，调用方不得原地修改。未缓存 `react-markdown` 元素树——remount 时 React 仍会重新执行 `ReactMarkdown`，缓存元素对象无法跳过 parse + 插件流水线 |
| `session-open-timing.ts` | — | 会话打开耗时埋点：`performance.mark` 四段（click / load-start / first-paint / ready），`readSessionOpenTiming` 汇总 `clickToReadyMs` / `clickToFirstPaintMs` / `loadToReadyMs`；纯旁路，Performance API 缺失或会话 id 非法时静默跳过。用于验证打开会话优化的效果与防回退，见 [会话打开快路径](../../../architecture/session-open-fast-path.zh-CN.md) |
| `session-view-pool.ts` | — | 会话视图保活池的**纯策略**：给定各视图的 `weight`（渲染行数近似）与访问序，选出要保留挂载的 key。默认保留 1 个非活跃视图 + 1500 行总量预算；活跃视图先计入预算且永不淘汰（超大会话会独占预算，退化为改动前的行为）。跳过超大视图用 `continue` 而非 `break`，避免一个巨型会话把其他会话的保活全部饿死。无 DOM 依赖，可直接单测 |
| `MessageEditor.tsx` 的发送/停止按钮 | — | **React 拥有该按钮**，`panel-decoration/send-stop-button.ts` 已删除。`isWaiting` prop 控制 `quickforge-stop-button--waiting` 等待环；`onPointerDownCapture` 负责中止（`stopImmediatePropagation`，语义等价于原先装饰层的捕获阶段监听）；`onBeforeAbort` 先收 `@`/`/` 弹层。两个不能想当然的等价点：`title`/`aria-label` 必须是字面量 `"Stop"`（装饰层一直写的是字面量，用 `t('stop')` 会改变非英文环境的可见 tooltip）；等待环的清除时刻**不等于** `isStreaming && !streamingMessage`——宿主在 assistant 的 `message_start` 就清除，而 `streamingMessage` 要到第一个 `message_update` 才有值，因此该状态由宿主显式提供而非从 snapshot 推导 |
| `MessageList.tsx` 的 `persistDegraded` | — | 持久化降级提示改为 React 渲染（`panel-decoration/persist-degraded-notice.ts` 已删除），作为 `.qf-message-list` 的**首个子元素**。前提是 `persist_degraded` 在 `ChatSurface` 的 `SUBSCRIBED_EVENTS` 里——缺它则 `state.persistDegraded` 变化不会触发快照刷新，提示永不出现或永不消失 |
| `goal-iteration-divider.ts` 的拆分 | — | **保持命令式**：宿主在渲染后才知道（通常 assistant，本轮无 assistant 时回退到该轮 user 行），且分隔线必须是根的**最后一个**子元素，而 `message-actions` 其后仍会往同一根 append。仅把决策逻辑抽出为纯函数 `readGoalIterationMarker`（校验）+ `buildGoalIterationDivider`（文案 + 警示标记），`syncGoalIterationDivider` 只保留 DOM 写入。67 条既有断言因此行为等价 |
| `session-view-activity.ts` | — | 当前活跃会话视图的广播通道（模块级单值 + 订阅）。存在理由：保活视图的 props 被冻结，**无法通过 props 得知自己已不在屏幕上**，而三件事必须在那时发生——草稿末次落盘（否则切走前 400ms 防抖窗口内的输入丢失）、回到前台时复位滚动并重扫装饰、**回前台重新发布首帧就绪信号**。`ChatPanelHost` 按 `agentRuntimeScopeId ?? sessionId` 订阅；单个监听器抛错不影响其他监听器（切换过程不能被中断）。另有 `isInsideHiddenView(el)`：按 `[data-quickforge-view-active="false"]` 祖先判断，供「隐藏视图不得写布局状态」的门控使用（`display:none` 下 `scrollHeight`/`getBoundingClientRect` 全为 0）。**就绪信号那条是修过的真实回归**：遮罩只由 `onInitialRenderReady` 下马，而保活视图从不重跑面板 effect——运行中的会话因常驻 `taskMap` 而被复用同一个 agent 对象，`[agent, agentRuntimeScopeId]` 全不变，于是切走再切回会永久停在「正在加载对话」 |
| `SessionViewPool.tsx` | — | 会话视图保活池组件（**类组件**，理由见架构文档：冻结必须发生在「离开活跃」的那次 render 内，而这需要在 render 期间读写簿记，hooks 规则不允许）。每个视图恒定包在 `<div key=viewKey>` 里，只切 `display`：活跃 `contents`（不产生盒子，`.qf-chat-panel` 仍是 conversation surface 的直接 flex 子元素），保活 `none`（脱离布局与 a11y 树，测量宽度为 0）。视图位置恒定、淘汰只整槽移除——移动 keyed sibling 会让 React 搬动 DOM，在长滚动容器里最不该出现。配合 `session-view-pool.ts` 的准入策略 |
| `Markdown.tsx` 的 `clearMarkdownElementCache` | — | Markdown 解析产物按 `content` 内容寻址缓存。关键事实：`react-markdown` 的默认导出是**普通函数**（`Markdown(options)` → parse + runSync + post），**不是带 hook 的组件**，因此可以在渲染期直接调用拿到元素树并缓存，remount 时不再重新走 unified 流水线。缓存键只需 `content`：`remarkPlugins`/`components` 是模块级常量，`rehypePlugins` 只携带由同一 content 决定的 math token 映射。元素树是不可变描述，外层 `CodeBlock` 等读取的 context 变化仍由 React 正常传播 |
| `KatexMath.tsx` 的 `clearKatexHtmlCache` | — | KaTeX 输出按 `(display, latex)` 内容寻址缓存（`render-cache` 的 `ContentCache`）。`katex.renderToString` 是纯函数，但 React `memo` 只在同一次挂载内生效；会话切换整树 remount 会让历史公式全部重算。只缓存成功结果，异常路径仍回退红色原文 |
| `server/routes/session-view.mjs` | — | 只读会话视图端点 `GET /api/sessions/:id/view?tail=N`（默认尾部 200 条）：**内存命中与冷会话都走尾部窗口**。活跃会话复用 `getSessionState` 以保留待审批/流式/上下文用量/`tools` 等运行时字段，但必须裁剪消息——直返完整列表会让 1279 条会话产生 9.5MB/1946ms 响应、首屏 3202ms；裁剪后 592KB/7ms。冷会话走 `readSessionStateTail`（SQLite 只取末 N 条 + total），**绝不调用 `restoreAgent`**（那会重建 system prompt / 工具集 / MCP）。响应形状与 `getSessionState` 对齐（可空字段用 `null` 保证 JSON 序列化后形状稳定）；只在窗口被截断时下发 `messagesSummary.count`。前端由 `ServerAgent.loadView` 消费，失败即回退完整 `restore` |
| `server-agent/history-reconcile.ts` 的消息窗口 / `hydrateFullHistory` | — | 只读视图返回尾部窗口后，本地 `state.messages` 不再从服务端索引 0 开始。**唯一坐标是 `baseSeq`（`agent.messageOffset`）**，所有写入都经 `applyLog`（`src/lib/message-log.ts` 的 `applyMessageLogOp`，四种 op：snapshot / append / replace / update），保证「数组 + 起点 + logVersion」成对更新；对账里的 `summary.count === localEnd` 比较用 `baseSeq + length`（否则会误判为服务端截断并触发无意义全量重拉）。`hydrateFullHistory(beforeReplace?)` 在首屏后做一次全量替换并归零偏移——增量对账只往后拉、不会补前缀，缺这一步用户就看不到窗口之前的历史；`beforeReplace` 在**替换前一刻**同步调用，供宿主捕获滚动锚点（网络往返期间用户可能滚动，过早捕获会恢复到他早已离开的位置）。`state` 与 `/state` 的连续尾窗按绝对位置合并，保留已有前缀；缺口先对账，明确替换或真实截断才移除旧窗口。HTTP 回滚响应也是尾窗，`rollback()` 按 `messagesAfter` 和 `logVersion` 采纳。后台补齐共享重试，触顶可单次补齐；替换和新请求使旧补齐失效，普通 SSE 期间保留新写入的重叠段和尾部；重试的乐观截断走 `trimTrailingMessages(n)`（前缀截断，起点不变，刻意不广播） |
| `ChatSurface.tsx` 的 `captureScrollAnchor` / 阅读锚点 | — | 补齐历史是在头部插入 100~200 行，`scrollTop` 不变而上方变高会让视口整体下跳。锚点记录「顶部可见行」的**视口偏移 + 绝对 `data-message-index`（无索引用 ordinal 回退，覆盖折叠过程组）**，由 layout effect 在提交时按 delta 补偿。实测 886 条会话：修复前顶部可见行被换掉，修复后 `topText` 不变、`scrollTop` 精确补偿。三次失败尝试（请求时捕获、`offsetTop`、DOM 节点身份）的理由写在代码注释与架构文档里 |
| `local-tools.ts` 的 `ensureMcpToolRendererRegistered` | — | 按名字注册 MCP 渲染器的兜底入口（`mcp__server__tool` 自解析 server 与原工具名，不读 `tool.label`）。`ToolMessage` 在注册表未命中时直接构造 `McpToolRenderer`，因此「只读视图无 `state.tools`」与「工具集晚到」两种情况下历史 MCP 卡都不降级为通用 "Tool Call" 卡；回归 `tests/frontend/chat-surface-tool-message.test.ts` |
| `goal-tool-history.ts` | — | get/create/update goal 的只读投影：成功 JSON 提取目标、phase、activation、轮次与阻塞原因；空读取、错误和运行中不冒充已记录目标 |
| `todo-write-history.ts` | 77 | TodoWrite 历史工具消息视图模型：区分 running/error/success/clear/neutral，并从成功 `toolResult.details.todos` 提取已应用快照 |
| `workflow-run-detail.ts` | 514 | run_workflow 的纯视图模型：把流式/持久化 `details` 归一为阶段、Agent、工具调用、日志、结果与状态计数；提供状态/摘要/步骤状态 i18n key、当前阶段、活跃步骤 label 与耗时格式化。Agent / Tool 视图保留 `startedAt` 与 `seq`，运行视图保留 `runStartedAt` / `maxAgents` / `maxTools` / `concurrency`（服务端上报的**生效值**）/ `maxRuntimeMs`，供详情概览与并发统计使用（运行详情已不再绘制时间轴）；Agent 视图另有 `subagentRunDeferred`（运行中帧省略已结束 Agent trace 的标记）。核心导出 `workflowTimeline(view)` 把 `seq` + `startedAt` + `durationMs` 摊平成甘特条目，判定时间重叠（并查集聚合并行组）、并发峰值与相对串行的节省时长；缺 `startedAt` 的旧帧按 `seq` 顺延兜底，`totalMs` 恒 ≥ 1。无 React / i18n 运行时依赖，`t()` 由渲染器注入 |
| `workflow-run-payload.ts` | 166 | run_workflow 运行详情载荷与实时 store（与 `subagent-run-detail` 同构）：`buildWorkflowRunPayload` 打包视图模型 + 脚本原文 + 显示模式并生成内容指纹；`WorkflowRunStore` 按 `runId` 去重发布、50 条 FIFO 淘汰（`MAX_WORKFLOW_RUN_SNAPSHOTS`）、订阅广播；`shouldPublishWorkflowRunPayload` 拒绝把已终态快照回退成运行中帧；`normalizeOpenWorkflowRunRequest` 校验桥接事件 detail；`OPEN_WORKFLOW_RUN_EVENT = 'quickforge:open-workflow-run'`；`activeWorkflowRunStore` 是极小广播器，让聊天卡显示「已打开」而无需把 Inspector tab 状态提升为全局 store |
| `workflow-subagent-detail.ts` | 134 | 把 workflow Agent record（含全量 `subagentRun` trace）转换为 Inspector 复用的 `SubagentRunPayload`；复用 `subagentRunStatus` / `subagentRunError` 推导状态与错误，timing 使用 Agent `startedAt`，task/context/expectedOutput 取 `agent()` 参数；`previous` 在缺 trace（`subagentRunDeferred`）时回填上一次可见快照且不标记内容丢失；无 trace 时仍生成 task/result/summary 可打开载荷，runId 为 `workflowRunId:agent:<id>`。消费方：`WorkflowAgentRunEventPublisher`（SSE 实时发布）与运行详情 Agent 行（渲染期构建 + store 回填，`shouldPublishSubagentRunPayload` 后发布） |
| `workflow-agent-run-events.ts` | 114 | `run_workflow` 的 SSE 实时发布器：`ServerAgent` 在 tool_execution_start/update/end 调用，把 details.agents 逐个映射为 `SubagentRunPayload` 写入 `subagentRunStore`（稳定 runId `workflowRunId:agent:<id>`）；重连时以 `details.workflow === true` 兜底识别，终态不被迟到的 running 帧回退，缓存有界 120（`MAX_PREVIOUS_PAYLOADS`）；`subagentRunDeferred` 帧用 previous 回填可见 trace |
| `subagent-run-detail.ts` | 42 | 上帝模块治理⑦（2026-11-13，`32da0ca4`）后的**门面**：只显式 re-export `subagent-run-detail/` 九模块的 34 个导出（11 条 export 语句、逐名列出，不用 `export *`），导出面与拆分前逐名一致，消费方与测试零改动；运行详情纯逻辑与实时 store 见下行目录 |
| `subagent-run-detail/` | — | subagent 运行详情拆分目录（原 958 行单文件，纯重构逐字迁出，九模块）：`types.ts`（状态/显示模式/i18n/错误来源/载荷类型，以及 `OPEN_SUBAGENT_RUN_EVENT`、`MAX_SUBAGENT_RUN_SNAPSHOTS`、`MAX_TERMINAL_SUBAGENT_RUNS` 常量）；`store.ts`（`SubagentRunStore` 有界快照 store + 全局单例 `subagentRunStore`）；`guards.ts`（`isRecord` / `stringifyValue` / `resultText` / `stringArrayFromUnknown` 等取值守卫，无业务语义）；`payload.ts`（载荷规范化核心：`buildSubagentRunPayload`、runId 推导、状态与错误正文 `subagentRunStatus` / `subagentRunError`、内容指纹、运行信息标签）；`publish-policy.ts`（发布与打开策略：`canPublishSubagentRunPayload` / `canOpenSubagentRunPayload` / `shouldPublishSubagentRunPayload` / `resolveSubagentRunPayloadForOpen`）；`tool-summaries.ts`（跑马灯数据源 `currentSubagentToolSummaries` 与带记忆版本 + `SubagentToolSummaryMemory`）；`message-extraction.ts`（置顶摘要与运行中列表：`extractLatestTerminalSubagentRuns` / `extractRunningSubagentRuns`）；`view-blocks.ts`（详情内部块顺序 `subagentRunBodyBlocks` 与 trace 展示过滤）；`event-publisher.ts`（`SubagentRunEventPublisher`：SSE tool_execution 事件 → 载荷，args/toolName 缓存回填）；目录内模块不反向依赖门面 |
| `share-client.ts` | 159 | 分享功能客户端 API |
| `slash-catalog.ts` | 97 | 斜杠菜单目录客户端：并行拉取 `/api/skills?available=true`（可带 projectId）与 `/api/agent-profiles`（可带 projectId），agents 过滤 `enabledAsSubagent === true`；任一失败/非 200/形状异常整体返回 null 静默降级；按 projectId 模块级缓存成功结果，写路径（skills 保存、跨标签页/visibilitychange 收敛）经 `invalidateSlashCatalog()` 失效，下次打开 / 菜单重新拉取。缓存带代次守卫：失效/重置会推进代次，失效前发出、失效后才 resolve 的旧响应不写回缓存（迟到的旧响应不得覆盖新状态） |
| `composer-drafts.ts` | 240 | Composer 本地草稿：正文、结构化文件 `contextReferences` 与结构化能力 `selectedCapabilities` 按 session/project key 写入 localStorage；能力选择防御规范化、按 `type+pluginName+name` 去重且最多 4 个；正文为空但有 refs/capabilities 仍保留草稿，附件不持久化 |
| `message-queue.ts` | 209 | 流式期 Composer 消息队列：纯函数入队/删除/编辑/置顶/拖拽重排 moveQueuedMessage（20 条上限、单条 2000 字符）与 per-session localStorage 持久化（含 paused 标记与可选 pauseReason，旧暂停记录按普通暂停展示、无 localStorage 安全降级）；插队经 `ServerAgent.steer`（乐观显示）；会话切换后的自动续发见 `message-queue-drainer.ts` |
| `message-queue-drainer.ts` | — | 基于 localStorage 的排队消息后台顺序发送器：per-session 防并发、顺序逐条发送、**只有 `ServerAgent.prompt` 明确返回 `true`（服务端 2xx 接受）才删条目**，静默未发送（已销毁 / 无写租约 / 已在流式）或抛错都保留队首并置 paused、agent 流式中不抢发、永不抛错；导出 `drainStoredMessageQueue`（把指定会话的排队消息从 localStorage 逐条自动发送到该会话）与 `pauseStoredMessageQueue`（置 paused 停止该会话后台续发）。前后台与「立即」共享 `sendQueueItem`：按会话限制同时只投递一条；`attachQueuePanel` 让回执更新当前面板，已卸载则重读最新存储，按原 ID 与文本核对后只处理该条，未接受保留消息，切回时不会抢发在途消息 |
| `startup-model.ts` | 52 | 主聊天启动模型的当前目录精确匹配与安全回退 |
| `http-storage-backend.ts` | 275 | HTTP Storage Backend 实现；`set` 成功后 fire-and-forget 写通启动设置快照（`app-settings-cache`）；provider-keys store 挂接 `provider-keys-cache` 内存缓存（get/has 读穿、set/delete/clear 写通 + 跨标签广播，fake/override 短路不污染缓存） |
| `types.ts` | 118 | 应用层共享类型定义（会话元数据/数据、项目、草稿等）；`AgentAccessMode` 与三个 `agentAccessMode*` 纯函数已迁到 `agent-access-mode.ts`，此处仅 re-export 以保持 `@/lib/types` 旧导入路径（20 处环外消费方零改动）；`ServerAgent` / `ServerAgentContextCompaction` 为 type-only 具名导入（`@/lib/server-agent/agent`、`@/lib/server-agent-types`），不再经 `@/lib/server-agent` 门面 |
| `agent-access-mode.ts` | 17 | Agent 访问模式（`default` / `full-access`）契约：`AgentAccessMode` 类型与 `agentAccessModeFromYoloMode` / `normalizeAgentAccessMode` / `agentAccessModeToYoloMode` 纯函数（自 `types.ts` 逐字迁出，签名实现不变）；零 import，故 `server-agent/` 与 UI 都能直接依赖而不经 `types.ts`，切断 `types.ts ↔ server-agent` 运行时环 |
| `utils.ts` | 6 | 通用工具函数（cn） |
| `message-utils.ts` | 136 | 消息处理工具 |
| `mermaid-renderer.ts` | 67 | 共享 Mermaid 动态加载、SVG 安全检查和渲染工具 |
| `custom-model-selector.ts` | 233 | 自定义模型选择器；主聊天可通过可选无参回调在桌面浮层与移动抽屉底部显示“自定义模型”，点击先关闭选择器再打开设置，未传回调的共享对话/表单复用场景不显示 |
| `clipboard-polyfill.ts` | 51 | 剪贴板 API polyfill |
| `logger.ts` | 56 | 前端日志工具 |
| `update-check-poll.ts` | 69 | 更新检查轮询助手：`requestUpdateCheck()` 对非阻塞的 `GET /api/system/update/check` 状态快照做有界轮询（默认 10 次 × 1s，可注入 fetch/sleep 单测）到 `ok`/`error` 终态，失败一律返回 `{ kind: 'error' }` 不抛出（fetch/sleep 可注入）；`force` 仅首次请求带 `?force=1`；兼容不带 `status` 字段的旧服务端 payload |
| `update-runner.ts` | 245 | npm 运行时更新单飞执行器：`confirmAndRunRuntimeUpdate()`（经 `showConfirm` 弹出统一确认框并防重入）与 `runRuntimeUpdate()`（全局单飞 `POST /api/system/update` + 同步 `useUpdateCheckStore` 阶段 + 轮询 `/api/health` 等待 `bootId` 变化后重载，支持依赖注入单测），以及 `translateSystemActionError()`、`isUpdateInProgress()`、`clearUpdateError()`、`clearSettledUpdateNotice()`；供 `useUpdateCheck.ts`（侧栏入口）与 `AboutSettingsTab.tsx`（关于页入口）共用 |
| `random-id.ts` | 19 | UUID 生成 |
| `browser-connection-diagnostics.ts` | 595 | 浏览器侧连接池 / 请求排队诊断采集器：`PerformanceObserver` 采同源资源计时（排队 = `requestStart - startTime`），包装 `window.fetch` 统计 in-flight 与常驻长连接（NDJSON 流式响应，clone 分支观测结束、不改原响应体），另用 Proxy 包装 `window.EventSource` 统计常驻 SSE（`close()` 或 readyState 进入 CLOSED 才释放，CONNECTING 的自动重连不算释放——SSE 不经过 fetch，不单独包就看不到每窗口那条 `/api/agents/events`），排队超阈值 `console.warn`（同 path 节流 30s），`window.__quickforgePerf()` 输出报告并异步拉取 `GET /api/diagnostics`；`VITE_QUICKFORGE_DIAGNOSTICS=0` 关闭 |
| `tool-display-settings.ts` | 87 | Tool 与上下文用量展示设置 |
| `tool-execution-events.ts` | 183 | 工具执行事件处理（类型/标准化消息构造 `buildToolResultMessage`/消息合并 + `toolCallIdsWithoutToolResult` pendingToolCalls 合成） |
| `live-tool-results-store.ts` | 111 | 按 `toolCallId` 细粒度订阅的流式工具结果 store（`useLiveToolResult`）：承接高频 `tool_execution_update` 避免克隆整份 `messages`，终态与销毁时按 `toolCallId` / `sessionId` 清除叠加态 |
| `tool-param-summary.ts` | 77 | 工具参数→摘要文案纯函数：`summarizeParams`（自 local-tools 提取，按工具名取 command/path/query 等生成单行摘要；`run_command` 优先返回非空 `description` 参数、空缺时回退 `command`）、`normalizeToolArguments`（toolCall arguments 归一化，兼容 JSON 字符串）、`truncateSummary`；工具卡片与 subagent 跑马灯共用同一套规则。run_command 摘要行显示 description 时，渲染器悬停 title 会附带命令本身（`local-workspace-tool-renderer.tsx`） |
| `tool-marquee.ts` | 308 | subagent 摘要卡「当前工具」跑马灯动画控制：`ToolMarqueeController`（DOM/定时器/动画经参数注入可单测）——容器内双视图（各含 static+moving span，宿主定高一行），溢出且非 reduced-motion 时 WAAPI 横向循环（35px/s 滚动→端部停顿→回弹），同值刷新不打断；text 切换时旧视图向上滚出、新视图自下滚入（`MARQUEE_ROLL_DURATION_MS`=260ms + 里程计同族缓动，滚动期间旧视图横向动画不中断，结束后按既有 400ms 起始延迟重建横向循环，滚动中再遇新文本先就地结算再重滚），`sync(text, running, restart, roll)` 的 `roll=false` 表示本次 text 变化只是同一行内增长：就地更新当前视图文本、不做整行纵向滚入（否则两视图同显同一句＝上下重复显示两次；思考尾行提示的同行增长走这条路径，行切换仍写 `roll="true"` 走滚入）；reduced-motion/首次出现/终态退化为直切，常量与侧栏会话标题跑马灯一致 |
| `input-clamp.ts` | 296 | 长输入内容定高收起（聊天用户消息气泡 + subagent 详情任务块共用）：`InputClampController`（DOM 能力注入可单测）管理 data 属性状态机与内联 max-height 过渡（220ms，展开结束后置 none，reduced-motion 直切）；正文阈值按元素 computed line-height × 6 行 + 纵向 padding/border 计算（随字号设置缩放），overflowing 内容额外显示 30px 流内按钮安全区，确保展开/收起按钮不覆盖正文，fits 内容隐藏安全区、渐隐与按钮且不留空白；i18n 标签由调用方注入（模块不 import i18n，保持 node 环境可测）；DOM 装饰入口 `decorateUserMessageInputClamp`（聊天装饰）与 `syncInputClampBoxes`（subagent 详情 updated 后） |
| `diff-view.ts` | 106 | write/edit 工具 diff 的结构化解析纯函数：`parseDiffRows` 支持 unified（含无 hunk 的 pseudo-unified）与 raw 新文件文本，保留 old/new 解析行号并由渲染层按 del→oldNo、add→newNo、ctx→newNo（防御性回退 oldNo）显示单列智能行号，剥离 unified 的 +/- 前缀、保留 raw 首字符、计算 hunk 间 gap，并在显式截断状态下忽略精确尾标记；`parseDiffFileInfo` 从标准 unified 文件头提取路径与 `/dev/null` 新文件语义。`tool-renderers/shared.tsx`（T4 前在 local-tools.ts）复用该结果渲染两列共享 grid / `display: contents` 行视图与横向长行背景，摘要以静态绿色 `+N` / 红色 `−N` 文字显示，gap 可见内容仅为 `⋯`，不做字符级 token/LCS/`<mark>` 标记 |
| `sidebar-session-sort-mode.ts` | 69 | 左侧会话时间线排序偏好的 `localStorage` 安全读写，刷新后恢复且不参与后端同步 |
| `sidebar-session-display.ts` | 86 | 左侧 Projects 时间线、项目会话与 Tasks 的五条递增展示纯行为：计算下一展示目标、判断是否需要请求下一页，并以 timeline/global/project 各 key 的 pending generation 合并快速重复点击；仅在异步加载确认新增数据且 generation 仍有效时提交展示数量，重置会使在途旧请求失效，失败保持原数量并允许重试 |
| `sidebar-section-order.ts` | 77 | 左侧 Projects / Tasks 顶层区块顺序的 `localStorage` 安全读写与纯函数排序：规范化缺失、重复和外来 ID，固定映射 `tasks` 到现有 conversations UI；桌面/移动共用 App 状态，置顶区不参与排序 |
| `project-drag-boundary.ts` | 37 | 侧栏拖拽纵向边界纯函数：`visibleProjectDragBoundary` 取列表区块与共享滚动视口的可见交集；`clampProjectDragTransform` 锁定横向并把纵向 transform 夹取在可见边界内（含拖动期间容器 scrollTop 滚动补偿），rect 缺失或退化（拖动节点高过可见区）时 fail-closed 双向锁定，不允许无界拖动。Projects 条目拖拽（`restrictProjectDragToViewport`）与 Projects/Tasks 顶层区块标题拖拽（`restrictSectionDragToViewport`，边界为区块排序容器）共用，均在 ChatSidebar 中以 modifier 接线 |
| `chat-capabilities.ts` | 105 | 聊天页面 capability 静态表与页面策略 resolver：`QUICKFORGE_CHAT_CAPABILITIES` 主会话默认全开；`SIDE_CHAT_UI_CAPABILITIES`（兼容别名 `SIDE_CHAT_CAPABILITIES`）为全 false 的可执行能力表，Side Chat 仍复用主控件布局，但由共享装饰层将不支持控件原生禁用，服务端固定 `tools: []` 作为安全边界；`SHARED_CONVERSATION_CHAT_CAPABILITIES` 在默认表上关掉 `accessMode` / `retry`（分享端点不支持这两项，可操作页不再渲染点了没反应的控件）；`BOT_CHAT_CAPABILITIES` 在默认表上关掉 `fileChanges` / `rollback` / `retry` / `forkFromMessage`（bot 模式不显示「N 个文件已更改」变更卡与文件变更界面，见 `docs/wiki/server/bots.md` §7）；`applyChatPagePolicy` 在其上叠加分享页 `readOnly` / `disableFork` 策略收窄 rollback/retry/forkFromMessage/attachments 等，`shouldSendComposerInput` 按 `attachments` 能力与文本/附件输入判定可发送 |
| `cross-tab-events.ts` | 7 | 跨标签 BroadcastChannel `'quickforge-sync'` 通信的稳定 per-tab source id：`getCrossTabSyncSourceId()` 返回模块级随机 id，用于广播时自忽略本 tab 的消息 |
| `background-tasks-open.ts` | 21 | 「打开后台任务面板」窗口事件桥：`OPEN_BACKGROUND_TASKS_EVENT`（`quickforge:open-background-tasks`）+ `dispatchOpenBackgroundTasks({ sessionId? })` + `normalizeOpenBackgroundTasksRequest(detail)`。后台任务面板挂在右侧 Inspector，而发起打开的位置（置顶摘要的后台命令区块、Composer 左下角命令图标）都在 Inspector 子树之外、既拿不到 `requestWorkspaceInspector` 也不该反向依赖面板状态，故统一用窗口事件把「打开」意图交给 `App.tsx`；payload 只放纯数据 `sessionId`（缺省表示用当前会话），`normalize` 逐字段校验、结构不符返回 `{}`，App 侧再按「只接受当前会话或缺省 sessionId」过滤，跨会话/跨项目的残留事件直接忽略。与 `quickforge:view-command-log` 同一模式 |
| `system-notifications.ts` | 341 | 浏览器 Notification/Service Worker、Electron Desktop 原生通知与 Capacitor Android 本地通知统一适配；管理默认开启的设备偏好、权限、安卓远程浏览器首次发送授权、后台展示、点击打开会话和短时去重 |
| `pinned-summary-drag.ts` | 173 | 置顶摘要桌面浮动摘要的纯布局 helper（**不可拖动**，历史文件名沿用）：`resolvePinnedSummaryInitialPosition` 仅为无历史位置的首次 desktop 定位解析主对话 header 锚点（`x = header.right - targetWidth - 12px`、`y = ceil(header.bottom) + 10px`，header 不可用时先回退 toolbar root rect，toolbar root 也不可用时再回退 widget rect）；`resolvePinnedSummaryLayout` 统一处理首次定位后、panel/capsule 切换、resize 与 Inspector resume 的 viewport 安全策略——横向 12px inset，capsule 常规 clamp；panel 优先保留当前 y，并返回当前位置到 viewport bottom 12px 的 `panelMaxHeight`，让 flex 内容区滚动，只有下方不足 `PINNED_SUMMARY_PANEL_MIN_HEIGHT=180` 时才向上调整，极矮 viewport 使用全部安全区域，不按整屏自然高度上移。组件契约中 `panelMaxHeight` 只在 panel mode 更新/消费。`resolvePinnedSummaryContentInset` 是对话正文让位的闭式解：不测量正文列（列居中且让位会反过来移动列，量出的重叠会漂移），只用不受让位影响的面板宽度、列宽上限与浮窗左边界——先按「列宽未触及上限」解，列会被压窄时改用压窄分支，两个分支在交接点连续；列保持居中，所以该值是重叠量的 2 倍（**这是「完全让开」的量，样式表只使用其中一半**，见 `messages.css` 的 `--quickforge-chat-column-shift`）；宽屏下列本来就避得开时返回 0，结果不超过「面板宽 − `PINNED_SUMMARY_MIN_CONTENT_RESERVE=180`」。`getPinnedSummaryOutsideAction` API 已简化为 desktop `stay` / mobile `close`，不再存在 desktop minimize action；desktop 组件结构上不安装摘要级 outside/Escape listener，mobile/mobileShell 仍使用 close。`shouldSuspendPinnedSummary` 判定 Inspector 已打开时是否进入 `>=1024px` 且非 `mobileShell` 的真实桌面右侧栏暂停；`shouldClosePinnedSummaryBeforeInspectorOpen` 的参数明确表示“即将打开 Inspector 时是否具备暂停/保留能力”。供 `App` / `GitToolsPinnedSummary` / `usePinnedSummaryContentInset` 共用，配套纯函数测试 `tests/frontend/pinned-summary-drag.test.ts` |
| `pinned-summary-content-inset.ts` | 76 | 置顶摘要浮窗与对话正文之间的「让位」协议：布局 hook 在桌面 panel 展开时把浮窗左边界发布到 `<html>` 的 `--quickforge-pinned-summary-left` 并置 `data-quickforge-pinned-summary="panel"`，其余形态（关闭 / 胶囊 / 窄屏 / Inspector 暂停）发布 `null` 撤销；对话面板经 `subscribePinnedSummaryLeft` 订阅、`readPinnedSummaryLeft` 读取当前值。发布与通知都是同步的、同值不重复通知，晚订阅者能立刻拿到当前值。两端只通过本模块读写、互不 import（发布方在 `components/git`、消费方在 `components/chat`，直接引用会形成跨模块的编译期耦合） |
| `new-chat-greeting.ts` | 112 | 新对话空状态欢迎语的时段与节律选择纯函数：`getNewChatGreetingSlot(hour)` 按本地小时映射 earlyMorning(05–08)/morning(09–11)/noon(12–13)/afternoon(14–17)/evening(18–22)/lateNight(23–04)，越界与 NaN 归一化；`getNewChatGreetingOccasion(date)` 识别周一上午（`mondayMorning`）、周五下午/晚间（`fridayWrap`）与周末白天（`weekend`），深夜保持静默不叠加节律；`getNewChatGreetingCandidates(date)` 合并时段与节律候选，`pickNewChatGreetingKey(date, random, excludeKey)` 随机抽取并避开上次展示的 key；`NEW_CHAT_GREETING_FALLBACK_KEY` 指向 `newChatEmptyTitle` 兜底。由 `src/hooks/useNewChatEmptyState.ts` 持有当前与上次 key，避免重渲染抖动和相邻两次新对话撞句 |
| `agent-event-guards.ts` | 45 | Agent 事件形状守卫：`isScheduledTaskNotification` / `isScheduledTaskStarted` / `isBotHeartbeatNotification` / `isBackgroundTaskStatus` 把 wire 上的 `unknown` 字段收窄成可消费类型（`BotHeartbeatNotificationEvent` 为其结果形状），不信任 SSE / 服务端载荷形状 |
| `agent-task-retention.ts` | 41 | 驻留 agent 的空闲回收策略：`MAX_IDLE_AGENT_TASKS = 0`——空闲副本一律不缓存（每个 agent 都持有全量 messages，工具结果可达 MB 级），切走即销毁、切回走服务端 restore；`touchAgentTask` / `selectAgentTaskEvictions` 只淘汰 idle / error / aborted 且非当前会话的任务 |
| `api-cache.ts` | 94 | 通用 GET 响应缓存（内存优先 + localStorage 兜底，键前缀 `quickforge:api-cache:v1:`）：业务写成功后 `invalidateApiCache(pattern)` 失效，跨标签页靠 storage 事件丢内存副本；缓存永不是唯一数据源，读失败或过期一律回源 |
| `app-route.ts` | 15 | 顶层路由判别：`resolveShareRouteId(pathname)` 命中 `/share/<id>` 时返回解码后的分享 id，其余路径返回 undefined（渲染主应用）；`/share/a/b` 这类多段路径不算分享链接，畸形百分号转义（链接被聊天工具截断/改写、手改地址栏）按「不是分享链接」回落主应用，不让 `decodeURIComponent` 的 URIError 打穿渲染 |
| `appearance-settings.ts` | 178 | 外观设置（`appearance-settings` 键）：主题 `light / dark` 与对话内容宽度 `standard (56rem) / wide (72rem)`（默认 `wide`，用户选择 `standard` 时沿用该偏好）、`normalizeAppearanceSettings` 防御归一化、DOM 应用（`dark` 类、`--quickforge-chat-content-max-width`、`data-chat-content-width`）、模块级缓存、`settingsVersion` 代次守卫与 `BroadcastChannel` 跨标签页同步；「宽」只加宽已有对话的消息与输入区，新建对话空态固定标准宽度（`--quickforge-chat-empty-state-max-width`） |
| `auto-archive-settings.ts` | 24 | 自动归档设置（`auto-archive-settings` 键，默认关闭）：归一化 + `load` / `save` |
| `auto-compact-settings.ts` | 41 | 自动压缩设置：默认开启、`thresholdPercent` 默认 80，`clampNumber` 夹取范围；缺字段按默认处理 |
| `turn-summary-settings.ts` | 137 | 按轮次提示/强制自动交接设置（`turn-summary-settings` 键）：默认开启，`suggestedTurns` 默认 20（5–100），`forceTurns` 默认 40（0 关闭强制，非 0 恒大于 `suggestedTurns`，上限 200）；模块级缓存 + `useSyncExternalStore` + `BroadcastChannel` 跨标签实时生效 |
| `backend-url.ts` | 19 | 直连后端地址与 WebSocket 基址：构建期注入 `__QUICKFORGE_SERVER_PORT__`，端口与当前 `location.port` 相同时返回空串（走同源） |
| `background-tasks-model.ts` | 200 | 后台任务统一视图模型：running 取自 `backgroundCommands` 快照、finished 派生自会话 toolResult（`details.running === false` 即终态，带 code / aborted / timedOut / durationMs），同一 taskId 两边都有时以消息终态为准，因此不需要服务端新增列表接口；`buildBackgroundTasks` / `filterBackgroundTasks` / `matchesBackgroundTaskQuery` / `formatBackgroundTaskDuration` |
| `bot-project.ts` | 14 | bot 专属目录也注册成项目（文件工具要它的 path 当 workspaceRoot），但不是「用户项目」：`isBotProject` 收 `kind === 'bot'` 这一条判据，供 `activeProject`、会话自带 project、按 projectId 拉 git 状态等通道复用——`project-store` 只过滤得到「项目列表」那一层 |
| `deleted-project-recovery.ts` | 46 | 项目被删后的恢复决策：`ready` / 当前会话项目 / 项目列表（刻意不含 bot 目录）/ `activeProject` / `recoveringProjectId` → `none` / `project` / `global` 三选一 |
| `desktop-app.ts` | 33 | 「是否运行在桌面端」唯一判定：`isDesktopApp()` 优先读 preload 同步暴露的 `window.QuickForgeDesktop.isDesktop`（消除 `dom-ready` 异步注入的首屏竞态），兼容主进程注入的 `__quickforgeDesktopApp` 与 `body.quickforge-desktop-app`，取代此前散在更新检查 / 连接提示 / 关于页的几份表达式；`getDesktopPlatform()` 取桌面端平台，非桌面端返回 null |
| `desktop-autostart-bridge.ts` | 44 | 开机自启动的窄桥：渲染进程只会 `getState` / `setEnabled`，路径、`--hidden` 启动参数与注册表细节全在主进程（`desktop/autostart-contract.mjs`）；回包一律归一化，不支持的平台上 `openAtLogin` 强制为 false，非桌面端返回 null |
| `browser-stream-client.ts` | 318 | 全栈实时 CDP 浏览器前端客户端：连接 `/api/browser/stream`（指数退避重连、离线命令合并并在 open 后 flush、状态/画面帧/点击高亮分发与卸载清理），以及 `fetchBrowserStatus` 探测 |
| `font-size-settings.ts` | 119 | 字号设置：界面 / 消息两套 px（范围 12–18、默认 13），含一次性强制 13px 迁移键 `font-size-settings-force-13px-v1` |
| `global-memory-tool-output.ts` | 42 | `manage_global_memory` 的输出文案投影：`formatManageGlobalMemoryOutput` 把空内容 / 已保存映射成 i18n key，**写入按 `details.target` 分流**（`workspace` → 「本 bot 的记忆已保存」，其余含无 target 的历史消息 → 「全局记忆已保存」），流式中不提前报结果 |
| `inline-card-submission.ts` | 62 | 内联卡片提交回执解析：`inlineCardSubmissionFromDetails(details)` 从用户消息 `details.inlineCardSubmission` 校验并规范化回执元数据（`cardId`/`cardTitle`/`kind`（`choice`/`button`）/`actionLabel`/`actionName`/`itemTitle`/`fields` 最多 24 项/`note`）；由 `components/chat/surface/UserMessage.tsx` 消费渲染 |
| `inline-cards-parser.ts` | 205 | 内联 `<card>` 安全解析封装：`hasPotentialInlineCard` 快检、`parseSafeInlineCardReply` 先以占位符屏蔽普通 fenced 代码块（非 ```` ```card ````）内的 `<card` 再交由 `simple-intelligent-ui` 的 `parseReply` 分段并还原，防止代码示例被误解析；`inlineCardItemId` 计算与后端持久化一致的确定性消息项 ID（优先 `message.id`，回退 `msg:<index>:<timestamp>`）；由 `AssistantMessage.tsx` 与 `InlineCardContent.tsx` 消费 |
| `mcp-helpers.ts` | 148 | MCP 服务器表单与线上数据互转：`emptyMcpDraft` / `serverToDraft` / `draftToJson` / `jsonToDraft` / `jsonTextForTab`（切到 JSON 视图时决定要不要用 draft 重新生成，文本已被用户手改过就原样保留，免得把多服务器与未知键吃掉）/ `mcpServerNamesInJson`（数出一份配置里有几台服务器：单台草稿装不下多台，保存前靠它拦住「照常保存＝其余静默消失」），以及 args（每行一条）与 env（`key=value`）在文本和数组 / 对象间的互转 |
| `memory-settings.ts` | 25 | 记忆设置（`memory-settings` 键）：归一化写成 `enabled !== false`，缺字段按开启处理 |
| `mobile-server.ts` | 178 | 移动端服务器连接：URL 列表与别名（`quickforge:mobile-server-url` / `quickforge:mobile-server-settings:v1`）、`quickforgeMobile` / `quickforgeAlias` 查询参数把别名从原生设置页（不同源、不共享 localStorage）带到远端页面 |
| `model-aggregation.ts` | 28 | 模型分组聚合：`mergeModelGroups` 按 `id + provider + api + 归一化 baseUrl` 判同，合并各来源可用模型并做归一化 / 可用性过滤 |
| `model-list-cache.ts` | 73 | 模型列表本地缓存：`quickforge:model-list-cache:v1`、schemaVersion 1、TTL 10 分钟，内存缓存优先 + localStorage 兜底 |
| `model-preference.ts` | 25 | 模型偏好的存取形状：`storedModelPreference` 同时存 `modelRef` 与完整快照，`modelFromStoredPreference` 读取时容忍坏数据 |
| `next-intents-parser.ts` | 347 | 输入预测与下一步建议（`<next>`）解析与签名工具：`stripNextIntentsTrailer` 跳过 Markdown 代码围栏与行内反引号代码段，仅剥离消息末尾行首的 `<next>...</next>`（流式与定稿均清理末尾未闭合独立行块，流式时同时隐去末尾行首 `<next` 前缀，避免正文引用被误截断；供 `message-utils.ts` 与 `content-parts.ts` 复用）；`normalizeNextIntentItems` / `normalizeNextIntentPrediction` 与 `resolveInlinePrediction` 归一化模型优先的单句输入框幽灵预测（区分显式 `null` 与历史缺字段回退）与最多 3 条建议项；`findTailTurnAssistantIndex`、`computeClientTurnSignature` 与 `readPersistedNextIntents` 负责尾轮助手定位、防过时 SSE 签名计算与持久化 `details.quickforgeNextIntents` 读取（供 `next-intents-store.ts`、`use-next-intents-surface.ts`、`MessageEditor.tsx` 与 `NextIntentsStrip.tsx` 消费） |
| `next-intents-settings.ts` | 161 | 输入预测设置模块（`next-intent-settings` 键）：`enabled`（默认 `true`）、`displayStyle`（`inline`/`pills`，默认 `inline`）、`mode`（`auto`/`sidecar`/`rules`，默认 `auto`）与 `modelRef`（默认 `null` 跟随对话模型）的防御归一化；模块级缓存 + `useSyncExternalStore`（`useNextIntentsSettings`）+ `BroadcastChannel`（`quickforge-next-intents-settings`）跨标签实时生效，含 `loadSeq`/`writeSeq`/`cacheVersion` 竞态防覆写（由 `useAppBootstrap.ts`、`DefaultOptionsSettingsTab.tsx`、`useNextIntentsSettingsState.ts` 与 `use-next-intents-surface.ts` 消费） |
| `onboarding-settings.ts` | 160 | 新手引导状态持久化与展示门控（`onboarding-settings` 键）：版本号 `ONBOARDING_GUIDE_VERSION` 与 `firstUseGuideDismissed` 归一化；模块级缓存 + `useSyncExternalStore`（`useOnboardingSettings`）+ `BroadcastChannel`（`quickforge-onboarding-settings`）跨标签页同步，含单调 `loadSeq`/`writeSeq` 竞态防覆写；`shouldShowFirstUseGuide` 统一门控空态、`botMode`、`trace` 视图、历史会话与关闭状态 |
| `open-session-from-settings.ts` | 38 | 从设置页打开会话的编排：先关设置页再排加载，可跳过「有没有持久化元数据」的预检——bot 会话首次发言前正是空壳（服务端会清理空会话，metadata 查不到不等于会话不存在），存在性交给 `loadSession` |
| `pinned-summary-events.ts` | 13 | 会改变置顶摘要投影的 agent 事件集合（todos / 终端 subagent / 运行中 subagent / 后台命令各自的**结构性**边界）；刻意不含 `tool_execution_update`——它按服务端合帧率（约 20fps）原地刷 toolResult 行 |
| `plugin-features-client.ts` | 189 | 已启用插件特性前端状态客户端：单飞拉取 `GET /api/plugins/features`（`loadPluginFeatures` / `refreshPluginFeatures`，失败不锁死冷启动），并订阅 `globalAgentSseClient` 的 `plugins_changed` SSE 事件经 `applyPluginFeaturesSnapshot` 按 `serverBootId`（重启重置基线）与 `pluginsRevision` 单调递增防乱序更新；提供 `usePluginFeatureEnabled`（`useSyncExternalStore`）、`isPluginFeatureEnabledSync` 与 `subscribePluginFeatures`，供 `PluginsPage.tsx`、`AssistantMessage.tsx` 与 `use-inline-cards-surface.ts` 消费 |
| `plugin-ui-bridge.ts` | 46 | L2 插件面板 postMessage 桥的契约：封闭方法表 `kv.get` / `kv.set` / `notify` / `callTool`，`callTool` 只接受 `plugin__<本插件>__<tool>`；刻意是纯函数，可脱离 React 与 DOM 单测 |
| `plugin-ui-client.ts` | 185 | 声明式插件 UI 的客户端 store：一次冷加载快照（`GET /api/plugins/ui`）+ 每次动作的 slot 覆盖（`POST /api/plugins/:name/ui`），放在 React 之外，让三处挂载点共享同一次请求与同一份真相 |
| `plugin-ui-resolve.ts` | 29 | 插件 UI 载荷的纯替换：`resolvePluginUiPayload` 把 `$slot.*` / `$state.*` 换成当前作用域的值；独立成文件，既让渲染器保持组件模块（react-refresh），又可无 React 单测 |
| `plugin-ui-types.ts` | 86 | 插件 UI 共享类型（节点类型 / slot 名 / 快照 / 事件 / toast），刻意零依赖，store 与展示组件都能直接导入 |
| `project-expanded-ids.ts` | 58 | 项目树展开状态持久化（`quickforge:expanded-project-ids:v1`）：归一化、`load` / `save`、`pruneExpandedProjectIds` 清理已不存在的 id；localStorage 不可用时静默降级 |
| `project-request-guard.ts` | 12 | 项目请求竞态守卫：`isCurrentProjectRequest` 同时校验 projectId 与 requestId，过期响应直接丢弃 |
| `schedule-after-paint.ts` | 28 | 把工作排到一次完整绘制之后：从第二帧排队（第一帧的回调仍在该帧绘制前跑），用于首屏之后再做重活 |
| `scheduled-task-form.ts` | 104 | 定时任务表单的领域形状：六种排期（once / interval / daily / weekly / monthly / cron）与各字段类型（cron 表达式、`executeAt`、`executeTime`、`weekDays`、`monthDay`、`intervalValue` 等） |
| `session-list-updates.ts` | 64 | 会话分页纯函数：`sortSessions` / `uniqueSessions` / `upsertSessionPage` / `patchSessionTitleInPage` / `removeSessionFromPage`；`appending` 只在 offset>0 的「加载更多」为真，offset=0 的静默刷新不扰动已挂载 UI |
| `session-reload-guard.ts` | 28 | 同会话重复打开的加载短路（session-open-fast-path §2.2 的加载半边）：runningTask 存在、sessionId 相同、viewAgent 引用相同三者齐全才早退；少一条就必须重载，否则中间态跨渲染周期会触发「正在加载对话」兜底遮罩 |
| `session-sidebar-mode.ts` | 44 | 侧栏模式的唯一判据：`isBotSession(sessionId, bots)` 先用已知 bots 的 `sessionId` 精确匹配（数据真相，服务端改 id 规则也不受影响），再用 `bot-` 前缀兜底（列表未加载或已过期）；普通会话是 UUID，前缀兜底不会误判 |
| `ssh-settings.ts` | 112 | SSH 远程执行功能开关设置（`ssh-settings` 键，默认关闭，仅 `enabled: true` 时开启）：归一化、代次防旧响应覆写、内存缓存订阅（`useSshSettings`）与 `BroadcastChannel` 跨标签页同步 |
| `subagent-process-trace.ts` | 25 | 从消息流里裁 subagent 过程 trace：`subagentProcessTraceMessages` 先收集 assistant 的 `toolCall` id，再过滤掉对应的过程消息 |
| `title-git-status-refresh.ts` | 24 | 何时刷新标题栏 Git 状态：`shouldRefreshTitleGitStatusOnToolEnd` 只在会改工作区的工具（write_file / edit_file / run_command / run_subagent / run_workflow）结束时返回真 |
| `update-check-settings.ts` | 73 | 更新检查设置（`update-check-settings` 键）：同一 AppStorage 实例串行合并检查频率、上次成功检查时间和侧栏「忽略此版本」，避免各入口覆盖对方字段 |
| `workbench-screensaver-settings.ts` | 168 | 工作台屏保设置与纯判定：30 分钟 idle 阈值、`workbenchScreensaver` 存储键、`screensaverDue(lastActivity, now, enabled, workbenchOpen)`，含防抖本地编辑写序守卫与缓存同步 |
| `workbench-today-stats.ts` | 114 | 工作台 TODAY 统计带数据层：今日会话数 / token / 任务运行数与成功率全部取自现成端点（sessions-metadata 索引的真实排序是「置顶 DESC → `pinnedAt` DESC → `lastModified` DESC」，所以翻页时**置顶行一律跳过**（置顶区里旧行排最前不代表后面更旧）、`lastModified` 缺失或解析不出只跳过该条，只有**非置顶行**越过今日零点才收手——否则置顶一条旧会话就会把整段统计打成 0；`isPinnedIndexEntry` 导出，台面 `workbench-analog-data.ts` 复用同一判定；`/api/scheduled-tasks/runs` 按 status 计数）；token 是「今日活跃会话」累计用量近似，usage 按会话累计、无按日切片 |
| `worktree-settings.ts` | 250 | Git Worktree 全局与项目级设置前端归一化、缓存订阅（`useWorktreeSettings` + BroadcastChannel）与新会话默认模式解析 |
| `worktree-types.ts` | 37 | 零依赖 Git Worktree 共享类型（`SessionWorktree`、`SessionWorktreeRequest`、`ProjectWorktreeConfig`），避免 `types.ts ↔ server-agent` 循环依赖 |

---

## 核心模块

### i18n.ts (6158 行)

**用途**: 国际化支持。包含中英文翻译字典和应用语言管理。

**功能**:
- 支持 `en` / `zh` 两种语言
- 提供 `t()` 翻译函数
- 语言初始化/应用函数
- 翻译字典本地维护（无外部包依赖），语言偏好经 `AppStorage` 的 settings store 持久化
- 日期区域设置
- **surface 文案统一走 `appTranslations`**：聊天 surface（`MessageEditor` / `ThinkingBlock` / `AssistantMessage` / `ToolMessage` / `AttachmentTile` / `AttachmentOverlay` / `AttachmentPreview` / `ApiKeyPromptDialog` / `CodeBlock` / `ChatSurface`）不再硬编码文案，全部调用 `t()`；新增或修改 surface 文案**必须同时补齐 `appTranslations.en` 与 `appTranslations.zh` 的同名键**（中英成对维护），并优先复用既有键（`thinking*` / `input` / `output` / `stop` / `close` / `save` / `cancel` / `composerPlaceholder`、```svg 与 ```mermaid 预览、`executeInTerminal`、`moreActions` 等）。装饰层可见文案同规则（`openLocalFileWithPath` / `gitBranchLabel` / `toolCommand*` 等）。
- **测试约定（文案断言固定语言）**：surface 组件的 `renderToStaticMarkup` 断言因默认语言回退 `navigator.language`（中文机器上即 zh），必须在测试内固定语言（文件级 `beforeEach(applyAppLanguageFromSnapshot('en'))`），另保留一处 zh 断言覆盖本地化生效；见 `tests/frontend/chat-surface-editor.test.ts` 与其余 `chat-surface-*.test.ts`。
- **插值一律走函数体替换**：`t(key, params)` 的参数值可能是运行期字符串（实现是 `text.replaceAll('{name}', () => String(value))`）——第二参若写成字符串，`replace` 会把它当替换模板解析，`$&` / `$'` 之类会被解释成「插入原文」，症状是静默多出或少掉半段。同族机制、症状对照表与三笔出处见 `docs/wiki/server/README.md` 的「替换串语义」小节（`7ec4d401`）。

### pi-chat.ts (477 行)

**用途**: Pi Chat 的初始化和模型配置管理。

**功能**:
- `initializePiStorage()` — 初始化存储后端
- `getConfiguredModels()` — 通过同源 `GET /api/models/catalog` 获取统一公开目录，包含当前可用的自定义模型；失败时仅为本机旧环境回退 Provider store。`getSelectableConfiguredModels()` 统一排除 `quickforgeHidden: true`。
- `saveActiveModel()` — 写入展示快照并附带版本化 `quickforgeModelRef`，执行 transport 仍由服务端解析。
- `saveActiveThinkingLevel()` / `loadActiveThinkingLevel()` — 「最近一次选择的思考等级」（settings 键 `active-thinking-level`）。设置页不再提供默认模型/默认思考等级，新会话完全沿用最近一次选择；`resolveNewSessionThinkingLevel()` 统一解析：非推理模型强制 `off`，否则用已记住的等级，从未记录过才回落推理模型 `high`。
- `loadLastUsedSessionOptions()` — 一次性取「最近一次模型 + 思考等级」，供 Git 提交等非会话场景使用。
- `loadInitialConfiguredModel()` / `resolveNewSessionModel()` — 新会话只从当前可选择目录解析 active 或请求模型；已隐藏、已删除或失效的模型不会成为新会话候选。
- `resolveConfiguredModel()` — 已有会话、分支等持久化绑定按完整模型身份恢复，可继续使用后来被隐藏的模型。
- DeepSeek V4 推理兼容性处理

### model-reference.ts

**用途**: 前端版本化 ModelRef 与统一目录客户端。

- `ModelReference` 区分 `custom(providerId + modelId)` 和旧自定义快照兼容引用。
- `modelReferenceFromModel()` 为 Agent、Profile、任务和共享切换生成持久化引用。
- `loadModelCatalog()` 读取同源 `/api/models/catalog`，不读取 Provider Key。

### server-agent.ts (34 行)

**用途**: `ServerAgent` 类 — 与服务端 Agent 通信的客户端。

**拆分边界（本 feature 已完成限定范围）**：`server-agent-types.ts` 承载 18 个原公共类型及内部 `GoalIterationMarkerSnapshot`，并定义 `ServerAgentLocalEvent`（本地明确轻通知联合）与仅含 `readonly type?: unknown`、无万能索引的 `ServerAgentWireEvent`；`server-agent-http.ts` 提供无项目模块依赖的 HTTP helper；`global-agent-sse-client.ts` 管理 SSE 传输、全局单例、重连及健康探测。单向依赖为 `server-agent.ts → global-agent-sse-client.ts → server-agent-http.ts`，主类也直接使用 HTTP helper；抽离模块不反向依赖主类。旧 `server-agent.ts` 保留 type/value re-export，消费方导入路径兼容。`subscribeEvents` 是本地事件与未校验 wire 对象的诚实入口；旧 `subscribe` 保持原签名，仅在 legacy wrapper 有一处 `event as AgentEvent` 兼容边界，不声称已校验。12 处 wire 原样转发与本地 typed emit 分离；Map 保持原 Set 的 identity、插入顺序、live iteration、异常隔离与 dispose 语义。会话 watchdog（5s 检查、15s 静默恢复）、状态/消息对账及事件派发仍在主类；20 处散布的 AgentEvent 断言已收敛为 1 处有意兼容边界，但不等于所有其他 cast 消除。此处线性依赖用文字即可说明，无需新增 SVG。

**关键功能**:
- SSE 事件流通过独立 `global-agent-sse-client.ts` 的 `GlobalAgentSseClient` 管理；会话恢复 watchdog 仍由 `ServerAgent` 负责
- **运行状态（`state.isStreaming`）的单一权威（勿破坏）**：`isStreaming` 是服务端会话的运行状态，客户端只在「点发送 → 服务端确认」之间乐观置 true。写入收敛为私有 `applyServerStreaming(next)` 一条通道：`true` 清掉本地未确认标记（`pendingPrompt`），`false` 只有在没有未确认回合时才成立并返回 `true`，否则返回 `false` 表示「这条结束属于上一轮」。服务端输入（SSE `state` 帧、`/state`、`/status`）一律走它；本地可确认的事实只有四处——`prompt()`/`continue()` 的乐观置位、`reset()`、404（会话已消失）、`abort()`（用户明确的结束意图，清标记让随后的 `agent_end` 照常采纳）。`message_update` 到达即视为「本轮已开跑」并清标记。**迟到的旧回合收尾帧**（典型是回滚广播的 `agent_end`：HTTP 响应先回、用户立刻再发送，而那条帧还在这条有序流上飞）在未确认期间**整帧丢弃**——不改状态、不做收尾、不转发，因此不会把刚点亮的发送按钮打回「发送」。回归：`tests/frontend/server-agent-stale-run-completion.test.ts`
- 消息发送/接收；`steer(message)` 乐观显示——立即把 steering user 消息追加进本地 state 并发 `message_start`，服务端在下一工具轮边界注入同一消息（同 role+timestamp）经 `message_end` 回显后由 `upsertMessage` 原位替换不重复，HTTP 失败则回滚乐观副本并重新通知面板；prompt HTTP 请求失败时先回滚未被服务端接收的乐观 user message，再追加符合消息契约的 assistant error message（具体 `errorMessage`、`stopReason:'error'`、当前模型字段、零 usage 与 timestamp），并以 `agent_end` 的 `status:'error'` / `errorMessage` 结束本地运行，让聊天区直接显示服务端返回的具体原因；该合成错误消息同时挂客户端专用 `quickforgeFailedPrompt`（未被服务端接收的原始消息），`retryFailedPrompt(errorEntry)` 据此在非流式时移除该错误消息、把 stash 中的 `selectedCapabilities`/`contextReferences` 预置回 nextPrompt*（避免 prompt 空快照逻辑剥除 details）后原样重发，供「错误旁继续按钮」区分「重发未送达消息」与「发继续消息」两种语义。`continue(appendMessage?)` 可选追加：不带参数时保持服务端截断重生成；带 `appendMessage` 时把该消息乐观追加进本地 state 并发 `message_start`（与 `steer` 同一模式），连同请求体 `{ message }` 发给服务端，服务端保留历史并在末尾追加后续跑，HTTP 失败则回滚乐观副本再抛出；**两种形态都必须经 `writeHeaders()` 带 `x-quickforge-client-id`**（`/continue` 有 `assertSessionWriteAccess` 守卫，漏头会被判成匿名客户端、在租约被自己持有时也返回 409 `SESSION_LEASE_HELD`，表现为「点重试就报另一个窗口正在写入」的误报），且入口先过 `canWrite()`，非持有者本地直接抛错、不发请求也不乐观追加；`deferred-session-agent` 透传该参数
- Agent 状态管理（创建、单次恢复、销毁）；`ServerAgent.restore()` 支持 `AbortSignal`，从 `/api/agents/:sessionId/restore` 一次取得完整权威快照，取消的旧会话请求不会创建 SSE；页面刷新或 SSE 重连时会从服务端 state 恢复运行中工具的临时 `toolResult`（含 subagent `details.messages`）和 `pendingToolCalls`
- **会话写入租约**（`src/lib/session-lease-client.ts` + `src/lib/session-lease-controller.ts` + `server/session-lease.mjs`）：`ServerAgent` 的 `enableSessionLease()` / `takeOverSessionLease()` / `retrySessionLease()` / `canWrite()` / `writeHeaders()` 委托给 `SessionLeaseController`；控制器负责心跳、连续失败降级、unsupported 停表与 dispose 释放，`ServerAgent` 只把 snapshot 写入自身 state 并广播。`enableSessionLease()` 由主聊天面板挂载时调用，申领后每 20s 续约一次（服务端 TTL 60s），`dispose()` 主动释放并停表；`canWrite()` 是**所有写入口的统一门禁**（`prompt` / `abort` / `steer` / `followUp` / `updateModel` / `updateAccessMode` / `updateThinkingLevel` / `renameSession` / `rollback` / `continue` / `updateGoal`）——非持有者本地直接丢弃，一个请求都不发，避免「先乐观插入再回滚」的界面闪烁；所有写请求经 `writeHeaders()` 携带 `x-quickforge-client-id` 供服务端二次校验。`state.sessionLease` 由心跳结果与 `session_lease` SSE 帧共同维护（`applySessionLease` 对同值帧去重，不广播），宿主据此把非持有者降级成只读旁观 + 「在此窗口接管」。未启用租约的视图（只读会话视图、分享页、Side Chat、ACP）保持原有行为：不发租约请求、不带客户端头、`canWrite()` 恒真
- split 会话拉尾恢复重试：SSE 断连窗口吞掉收尾帧（`message_end`/`agent_end`）后，重连 state 帧或 watchdog 触发的 `/messages` 拉尾是最终回答回到 UI 的唯一通道；拉尾瞬时失败（fetch 异常或非 2xx）不再静默放弃——`reconcileMessagesFromSummary` 按 `MESSAGE_RECONCILE_RETRY_DELAYS_MS`（1s→16s 共 5 次）退避整体重跑（重跑重新快照 `stateVersion`，期间更新的 SSE 事件补齐消息即自然放弃；count 已追平则空转返回），成功清理重试定时器，耗尽上限放弃并 `logger.warn`（恢复交给 reconnect-notice 提示与 watchdog 后续轮询），`dispose` 清理定时器。SSE state 帧报告 `isStreaming=false` 的内联 `agent_end` 分支与 agent_end case 同口径清理 `streamingMessage` 与 pending 审批/提问。**合入即广播**：消息实际合入（`stateVersion` 前进）即在 `finish()` 广播 `message_metadata_updated`——state 帧路径的 `agent_end` 在拉尾前同步发出（当时读到的还是旧列表），ChatSurface 只靠订阅事件重渲染，不补发会让最终回答停留在内存里不渲染（“最终答案刷新才显示”）；marker replay 自行改写消息时先广播，外层不双发。拉尾跨页（服务端 `/messages` 单页 500 条上限）以整体重跑续拉下一页，每页重置重试预算；全量重拉（回滚/清理场景）改为失败显式返回 `null` 与“服务端为空”（`[]`）区分（`fetchAllMessagesFromServer`，模块级 `fetchAllSessionMessages` 的 restore/create 静默降级语义不变），失败进同一退避重试，真空终态替换本地列表。回归：`tests/frontend/server-agent-final-answer-recovery.test.ts`（重试恢复 / 上限放弃 / 成功对照 / 合入后补发通知 / 跨页续拉 / 回滚全量重拉重试）
- ask_user 提问流：`ask_user_required`/`ask_user_answered` SSE 事件维护 `state.pendingAsk`（随 state 快照与 SSE state 帧恢复），`answerAsk(askId, {answers, skipped})` POST `/api/agents/:id/answer-ask` 回传后清空 pending；第四个字段 `remark`（回执步的卡片级补充信息）随请求体透传，服务端归一化后追加到工具结果末行并写入 `details.remark` 供历史回执回放；回答以纯文本作为 ask_user 工具结果回给模型；跳过/超时路径服务端写 `answers: null`，前端 `askUserReviewRowsFromDetails` 现在容忍 null/缺失（每问映射为 `undefined`）并照常渲染回执行——此前这种形状会退回原始问题清单。
- Goal 模式客户端：`state.goal` 由会话快照、SSE `goal_updated` 与 `updateGoal(action, objective?)`（POST `/api/agents/:id/goal`，30s 超时，超时抛错让卡片解除 pending）维护。权威排序分两层：同一 goal id 以 `revision` 为准，旧 revision 不回退；跨 id 或 `null` 清空以请求前捕获的 goal 变更水位 `goalSeq` 守卫，异步响应只有在期间没有更新的 goal 落地时才被采纳（相同回显不推进水位）；响应缺少 `goal` 字段时保留现状而非清空。`deferred-session-agent` 同步代理 `updateGoal` 并在新会话/重置时清空 `goal`。相同回显不推进水位，且只有**真正改变** goal 的快照才向订阅者广播 `goal_updated`（`/state` 刷新同样带请求前水位，输给更新的 goal 快照时不上报）。goal 帧与 goal 通知一律**不**推进消息 `stateVersion`：goal 不改消息，推进会作废在途的消息对账并丢消息。`/state` 刷新的消息版本早退路径只对「同 goal id + 严格更高 revision + 请求前捕获的 `goalSeq` 未被期间落地的 goal 改变」的 goal 快照独立采纳（`adoptNewerRevisionGoalFromSnapshot`），跨 id 替换与 `null` 清空不越过消息版本 guard，仍由正常路径与 `goalSeq` 水位裁定
- Goal UI 共享状态与草稿保留：`goal-ui.ts` 是 pending / dirty / error / 草稿的唯一客户端 owner，键为 `sessionId + goalId`。`runGoalUiAction` 同步加锁、失败写 error 广播；dirty 允许 `revise` / `pause` / `cancel`，防止草稿阻止安全停机，其他动作仍拒绝。草稿保存服务端 objective 基线与 editing 标记，运行中也可编辑；`syncGoalUiState` 由 App effect 对账，外部 objective 改写时保留 dirty 草稿以显示冲突，不静默覆盖用户文本，并保留真实 in-flight pending。挂载面通过 `retainGoalUi` / `releaseGoalUi` 保留关闭或响应式重挂后的草稿，无人挂载的草稿由 LRU 限额管理。`requestOpenGoalSummary` 沿用事件名 `quickforge:open-goal-summary`，携带 progress/edit；App 校验当前会话与 goal 后打开对应 Workspace Inspector 运行时 Tab，不再展开摘要详情。
- Goal 安全编辑：`goal-edit.ts` 的 `saveGoalObjective` 在调用方共享 revise 锁内检查 session/goal/基线；running/verifying 保存需用户确认 pause，然后读取权威快照，等 paused 且非 streaming 再 revise。App 注入 `ServerAgent.refreshGoalForSave`（单次严格快照读取，失败显式抛出，不走后台重试或降级成功）；等待过程限时、可取消，并在派发前再次检查身份/基线，不自动 confirm/resume、不重试 POST。`GoalInspectorContent` 的关闭 `useLayoutEffect` 立即取消后续等待/未发送保存；已发送 POST 不能撤回，mutation 结算前不释放共享锁。`revise` 等既有动作仍无客户端 revision CAS，快照预检不是跨客户端原子事务，也不保证服务端拒绝所有外部冲突；发现冲突或请求失败时保留草稿报错。只有预算追加的 `extend_resume` 新动作具备 goalId/revision CAS（见下文）。

### Goal 预算追加客户端契约

- `goal.ts` 提供 `extend_resume`、`GoalActionOptions`、真实 usage/预算耗尽维度与默认增量投影；`planConfirmed` 防御归一化与服务端一致：planning/awaiting_confirmation 为 false，其他状态优先显式布尔值，旧缺字段仅以 usage.iterations > 0 推断。
- `ServerAgent.updateGoal(action, objective?, options?)` 与 deferred 代理透传追加选项；HTTP 仅发送 `{action:'extend_resume', goalId, expectedRevision}`，expectedRevision 必须为正 safe integer，不发送 signal 或客户端预算。确认时捕获旧 goalId/revision，严格快照预检仍绑定此旧 revision，不能读到新 revision 后悄悄重绑提交。
- 失败后做权威快照对账，不盲重发追加 POST；冲突、超时或响应丢失不等于服务端未追加。只读预检可取消，关闭 Inspector 仅取消尚未发送的 POST；已发 POST 不可撤回，须等待请求结算后释放共享 pending 锁。需要再次追加时由用户查看新快照并重新确认。
- 服务端才拥有预算/恢复状态决策：仅耗尽轮次追加配置轮次（settings key `goal-settings`，整数 clamp 1–100，缺省/读取失败回落 20；前端镜像 `src/lib/goal-settings.ts`，追加确认增量经 `goalBudgetExtension(goal, grant)` 展示配置值），并移除旧时间上限，usage/计划证据保留；加额仍不足保持 paused，不调度；足够后无计划 planning、有计划 running（不需要确认）。其他旧动作不因新契约获得 CAS。相关回归为 `tests/frontend/{goal-state,goal-ui,goal-budget-inspector,server-agent,goal-control-strip,goal-card}.test.ts`。
- 文件撤销独立于消息回滚，且只有轮级口径：会话级「撤销全部」整链（`ServerAgent.getFileRollbackPreview` / `rollbackFiles` / `rollbackFile`、`ServerFileRollbackPreview` / `ServerFileRollbackResult` 类型、服务端 `GET /rollback-files/preview` 与 `POST /rollback-files` / `rollback-file` 路由、`server/session-file-backups.mjs` 的会话级实现 `inspectBatch` / `rollbackSelection` / `getSessionFileChanges`）已删除，不要再按旧文档接线。轮级撤销客户端（per-turn-artifact-cards）：`getTurnRollbackPreview(turnIds, signal?)` GET `/rollback-turn/preview?turnIds=t1,t2`（逗号分隔，30s 超时；空集合防御——无 turnId 的轮不发起请求、直接按预检失败拒绝）返回 `{revision, turnIds, canRollback, files:[{path, relativePath, safe, reason, action, created, beforeBytes, afterBytes}]}`（`turnIds` 回显请求集合）；`rollbackTurn(turnIds, revision, signal?)` POST `/rollback-turn` 提交 `{turnIds, revision}`（60s 超时，空集合防御同口径）返回 `ServerTurnRollbackResult`（`{status, rolledBack, conflicts, errors, preview}`），200 接受 `completed` / `partial`，另接受 409 / `blocked`、500 / `failed`；错误对象携带 HTTP `status` 供 UI 区分 conflict 与未确认。
- 系统提示词加载
- Agent 权限模式切换
- 自定义命令注入
- 下一次 prompt 的结构化选择：`setNextPromptCapabilities()` 先通过 `selected-capabilities.ts` 统一规范化（仅合法对象/字符串、裁剪长度、按 `type+pluginName+name` 去重、保持顺序、最多 4 项），请求体继续发送可含 description 的本轮选择，同时乐观 user message `details.selectedCapabilities` 写入不含 description 的展示快照；与 `details.contextReferences` 可共存，两者均发送一次后清空，下一轮不泄漏。`setNextPromptContextReferences()` 发送最多 8 个 `{type:'file',projectId,path}`，随 prompt body 的 `contextReferences` 字段上送、乐观 user message 同步写入 `details.contextReferences` 供历史 chip 即时渲染；失败沿用既有 optimistic 回滚。`setPromptMode('plan' | 'ask' | null)` 把 `setPlanMode` 泛化为单轮模式选择（当前仅 `'plan'` 映射到既有 `{type:'plan'}` command，`'ask'` 为预留值尚无发送方；`setPlanMode` 保留为兼容包装）
- 支持直接后端连接（绕过 Vite 代理）
- **弱网重连状态广播**：`GlobalAgentSseClient` 的指数退避重连（1s 起 ×2、封顶 30s）新增尝试计数与上限 `MAX_SSE_RECONNECT_ATTEMPTS = 10`；`onerror` 进入恢复（直连→同源代理切换计一次零等待尝试）时经 `subscribeSseConnectionState` 广播 `{status:'reconnecting', attempt, maxAttempts, nextRetryAt, unreachable?}`，`onopen` 成功且此前确有断连时广播 `{status:'connected', recovered:true, restarted?}` 并重置计数/退避，第 10 次重试仍失败广播 `{status:'failed', maxAttempts}` 并停止自动重试（`requestSseReconnectNow()` 供 UI「立即重试」手动重启、`getSseConnectionState()` 取当前快照）；断连期间的 streaming 卡死仍由既有 15s 静默看门狗轮询 `/status` 兜底，两者互补不替代。重连期间每次调度失败后还会 fire-and-forget 探测一次 `/api/health`（`SSE_HEALTH_PROBE_TIMEOUT_MS = 5000`，AbortController 超时、single-flight 去重、baseUrl 跟随直连/同源代理切换）：`reachable = ok && json.ok`，结果返回时若仍处重连中则更新 `serverUnreachable` 并重播当前 reconnecting 状态（不可达时携带 `unreachable:true`）；`serverUnreachable` 为 true 时重连不再受 10 次上限约束（退避仍封顶 30s 持续自动重试，翻回 false 后若已超上限则下次失败照常进 failed），成功连上/`retryNow()`/`disconnect()` 均复位该标志。探测同时读取 `bootId` 维护基线：重连探测结果无条件更新基线；每次 `onopen`（含首次连接）再探测一次，若基线存在且 bootId 变化则补播 `{status:'connected', recovered:true, restarted:true}`（服务重启提示），首次连接仅记录基线；连上后到达的探测结果不影响 unreachable 语义。不可达窗口带时间戳：`serverUnreachable` 从 false→true 时记录 `unreachableSince`（`Date.now()`，同一轮不可达期间保持不变），reconnecting 广播携带该字段供 UI 计算断开时长与提示分层阈值（30s 升级 Tier2 常驻条）；翻回 false / onopen 恢复 / `retryNow()` / `disconnect()` 均清除
- **会话消息不做浏览器缓存（2026-11-02 移除）**：原 `session-message-cache`（IndexedDB 尾部 200 条快照）只在 `GET /view` 快路径失败、退回 `POST /restore` 时才被读取，正常打开会话完全不经过它；命中后的替换判据是「服务端更长才替换」，缓存比服务端长（回滚 / 压缩 / 持久化降级）时页面会被永久钉在旧内容，缓存里的 `stateVersion` 也会被当成服务端水位把 `/state` 整份丢弃。现整层删除：打开会话只有 `GET /view` 与 `POST /restore` 两条真实通道，都以服务端当前状态为准；`resolveServerCacheKey` 迁到 `server-cache-key.ts` 继续供工作区 / 设置快照缓存使用。

### shared-server-agent.ts (522 行)

**用途**: `SharedServerAgent` 类 — 共享会话的 Agent 客户端。

**功能**:
- 从共享状态恢复会话
- 只读/可操作模式
- 消息发送
- 回滚支持
- SSE 事件订阅
- 结构化选择在共享会话为 no-op：`setNextPromptCapabilities()` / `setNextPromptContextReferences()` 为空实现（对应服务端对非空 `contextReferences` 的 `CONTEXT_REFERENCES_UNSUPPORTED_SHARED` 显式拒绝）；`setPromptMode('plan' | 'ask' | null)` 与 `setPlanMode` 兼容包装同 `ServerAgent`

### deferred-session-agent.ts (316 行)

**用途**: `DeferredSessionAgent` 类 — 新会话首条消息发出前的本地延迟代理，让用户无需等待服务端会话创建即可开始输入。

**功能**:
- 本地维护乐观 state（消息、streaming 标志等），`prompt()` 时才 promote 创建真实 `ServerAgent` 并转发首条消息；已有真实 Agent 后全部调用直通
- 暂存并在 promote 时转发下一次 prompt 的结构化选择：`setNextPromptCapabilities()` 使用与 `ServerAgent` 相同的统一规范化，首条乐观 user message 同步写入无 description 的 `details.selectedCapabilities`，再把可含 description 的 canonical 选择转发真实 Agent；`setNextPromptContextReferences()`（≤8，引用同时写入同一乐观 user message 的 `details.contextReferences`）、`setPromptMode('plan' | 'ask' | null)`（`setPlanMode` 兼容包装）。三类状态均一次性消费，插件最多 4 项且保持顺序
- 真实 Agent 不支持的可选方法（如 `setNextPromptContextReferences`）以 `?.` 安全调用，消费回调（onConsumed）随转发传递
- 交接真实会话时必须把乐观消息一起交出去（`createAgent` 的 `handoffMessages`），真实 agent 才能带着现有消息上屏；随后的 `prompt(message, { messageAlreadyInState: true })` 复用这条消息，不再追加第二遍

## 工具模块

### model-visibility.ts / model-identity.ts / model-display-label.ts

**用途**: 收口模型选择与展示规则。

- `isModelSelectable()` / `filterSelectableModels()` 仅排除明确设置 `quickforgeHidden: true` 的模型，并保持 `Model<Api>[]` 泛型返回值；缺少字段的旧配置继续可见。
- `modelIdentityKey()` / `sameModelIdentity()` 使用 Provider、Model ID、API 和规范化 Base URL 区分模型；`modelMatchesReference()` 兼容旧 Agent 引用缺少可选字段。
- `includeCurrentModel()` 只为编辑或恢复入口重新加入当前已绑定的隐藏模型，不把它变成其他新选择候选。
- `modelDisplayLabel()` 统一输出 `Provider / Model ID`，不使用 Provider 内部模型名称、API 或 Base URL 作为选择标签。
- `custom-model-selector.ts` 是展示层，调用方必须传入已过滤的新选择目录；主聊天、Agent Profile AI 填充、定时任务和共享会话均按上述规则准备列表。主聊天额外传入语义独立的可选无参设置回调，因此桌面浮层和移动抽屉**顶部**显示低强调“自定义模型”；点击顺序固定为先关闭选择器、再打开 `customModels` 设置页。共享对话与 Agent 表单等复用入口不传该回调，因而不显示设置入口，且不复用旧的模型编辑参数。
- 模型列表按 `Model.provider`（即 `CustomProvider.name`）分组，`quickforgeModelRef.source === 'custom'` 的组排在前面；组的出现顺序与组内顺序都由展示层计算，不需要额外数据源。品牌标识没有资源可用，沿用设置页的首字母方块手法。
- 能力标签只呈现 `Model.input` 含 `image` 的 `视觉` 一项：这是仓库中唯一的结构化能力信号，`reasoning` 已由思考等级控件表达，不重复加标签。
- 思考等级滑杆由 `thinking-slider.ts` 提供，仅在同时传入 `thinkingLevel` 与 `onThinkingLevelChange` 时挂到弹层底部；主聊天在 `useModelActions` 里接线（非推理模型不传），表单场景（`openModelSheet`）不传。composer 行里不再有独立的思考入口。
- 弹层打开期间切换模型时，主聊天通过 `ModelSelectorHandle.setThinkingLevel` / `setThinkingDisabled` 同步滑杆：切到非推理模型会强制 `off` 并转禁用态（因为该档位对当前模型无效），切回推理模型沿用会话当时的档位。**没有这条线时滑杆会一直停在打开弹层那一刻的旧档位。**

### local-tools.ts

**用途**: QuickForge 工具渲染器注册入口。渲染器实现全部为 React（见 `tool-renderers/`），本文件不再含渲染逻辑：

- **注册**：导入时注册本地工作区工具（`manage_global_memory` / `read_file` / `grep_files` / `write_file` / `edit_file` / `run_command` / `present_files` / `activate_skill` / `read_skill_resource`）、`run_subagent`、`run_workflow`、`todo_write`、`ask_user`、`goal_report`；`getLocalWorkspaceTools(tools)` 仅透传服务端工具元数据（工具定义只在服务端 `server/tools/definitions.mjs` 与 `GET /api/tools`），并对 `mcp__server__tool` 名称按需幂等注册 `McpToolRenderer`（label 取服务端 label 或剥除 `[MCP:...]` 前缀的 description）。
- **subagent 运行详情（React）**：Workspace Inspector 的运行详情由 `components/workspace/SubagentRunDetailContent.tsx` 渲染（纯逻辑与实时 store 见 `subagent-run-detail.ts`，展示层级遵循 `subagentRunBodyBlocks`），渲染后由 `syncInputClampBoxes` 幂等度量收起态；过程装饰由 `SubagentTrace` 自身承担（`getSnapshotBeforeUpdate` 释放过程组 + `componentDidUpdate` 对 `.qf-message-list` 调 `decorateProcessBlocks`），不再经由 `message-actions` 的共享入口；本文件不再提供任何详情模板或耗时徽标（耗时徽标见 `tool-renderers/shared` 的 `renderTiming`）。

### tool-renderers/

**用途**: QuickForge 工具渲染器的 React 实现集（由原 local-tools 内联模板逐个迁出）。各渲染器 `render(params, result, isStreaming)` 返回 `{ content: ReactNode, isCustom }`，由 React ChatSurface 的 ToolMessage 直接渲染；class 链与 DOM 结构逐字复刻原模板（CSS 与 DOM 装饰层依赖这些类名），内联 SVG 图标仅属性名驼峰化；代码与日志输出直接渲染 React DOM（`qf-code-block` / `qf-console-block` class 链），不再是 `code-block` / `console-block` 自定义元素（仅 `quickforge-elapsed-time` / `quickforge-tool-marquee` 仍是 attribute 驱动的自定义元素）。两类输出块现在都有复制入口，但**来源不同、时长与文案不同**：工具卡代码输出 `renderCodeBlock` 的 title 恒为 `t('copyCode')`（Copy code / 复制代码）、复制后图标换 Check 并追加可见 `t('copiedBang')`（Copied! / 已复制！）、2000ms 复位；命令输出 `renderConsoleBlock` 复刻旧 pi `<console-block>`——标题栏左标签 `t('consoleBlockLabel')`（console / 控制台），右侧 `ConsoleCopyButton`（`data-qf-action="copy-console-output"`）的 title/aria-label **恒为** `t('copyOutput')`（Copy output / 复制输出，不随 copied 切换），复制成功换对勾 + 可见 `t('copiedBang')`、1500ms 复位（`CONSOLE_COPY_FEEDBACK_MS`，对应旧 `copy(){…setTimeout(…,1500)}`）；输出区包在私有 `ConsoleScrollArea` 里，**无依赖数组**的 `useEffect` 每次 commit 后把 `scrollTop` 写到 `scrollHeight`，复刻旧 `<console-block>.updated()` 的「每次渲染后置底」语义（**旧缺陷一并保留**：不区分用户手动上滑，也没有 pi 内部 `_autoScroll` 那类 scroll 监听）。上述 i18n 键（`copyCode` / `copyOutput` / `copiedBang` / `consoleBlockLabel`）与消息操作仍在用的 `copy`/`copied` 刻意分开。聊天消息里的 fenced 代码块由 `components/chat/surface/CodeBlock.tsx` 承担（标题栏/复制/```svg 预览/```mermaid/终端执行），`renderCodeBlock` 只服务工具卡内的代码输出。

- `shared.tsx` — 共用构件：纯函数（`toolStatus` / `stringifyValue` / `resultText` / `toolOutputText` / `getDiffDetails` / `formatDuration` 等）、attribute 驱动自定义元素（`quickforge-elapsed-time` 耗时徽标、`quickforge-tool-marquee` 跑马灯宿主，动画时序在 `tool-marquee.ts`）、React 节点工厂（`renderToolIcon` / `renderToolChevron` / `renderStatus` / `renderDiff` / `renderDiffRow` / `renderInlineDiffStats` / `renderTerminateCommandButton` / `renderPresentedFilesSummary` / `renderToolFileSummary` / `renderCodeBlock` / `renderConsoleBlock`（后者内部含 `ConsoleCopyButton` / `ConsoleScrollArea` 私有组件））、折叠状态记忆（`rememberToolDetailsOpen`，模块级 LRU 上限 100 条，跨 remount 保留用户开合）与**正文按需生成**：`ToolDetails` 的摘要行走 `summary` 属性、始终渲染，`children`（详情正文）只在展开时才生成、收起即卸载——折叠着的工具卡不再为几千行输出预先建好页面节点。记忆 key 优先取 `stateKey`，缺省才从最近的 `.qf-tool-message` 读 toolCall id，空字符串表示不记忆；`ToolMessage` 调渲染器时把 `toolCall.id` 作为第四个参数 `options.toolCallId` 传入，各渲染器转成 `stateKey`，这样首次渲染就能同步命中记忆——「上次打开」的卡重新挂载时直接展开，不会先画一帧收起态再长出正文。本地工作区工具卡的面板是 `<details>` 的兄弟节点（标题行要按内容收缩、终止按钮紧跟摘要），所以它用 `ToolDetailsProvider` 把开合状态提到外壳，`ToolDetailsBound` 与兄弟面板 `ToolPanel` 读同一份，面板同样收起时不生成与 `toolDisplayDetailed()` detailed 门控（仅控制 input/details 内容渲染）；各工具渲染器与默认工具卡的 ToolDetails 初始开合固定 `initiallyOpen={false}` 默认收起、不随任何设置变化（`toolDetailsOpenMemory` 手动开合记忆优先）。`renderToolFileSummary(toolName, params)` 覆盖 write_file / edit_file / read_file 三个工具卡摘要区（summary 标题后「 · 」详情）：按 `params.path` 渲染文件类型图标（FileIcon，与 workspace 文件树统一）+ 仅 basename 的整体元素，hover title 保留完整路径；元素恒为静态 span（HTML 规范禁止 `<summary>` 内嵌交互元素——button / a 等会触发 Chrome DevTools a11y 警告；普通元素挂 click 不在禁止之列）：路径可预览（`resolvePreviewableArtifact` 有值）时 span 挂 click 即本工具唯一预览入口，点击经 `previewArtifactClickHandler`（阻断 summary 折叠后派发 `PREVIEW_ARTIFACT_EVENT`）交 App.tsx openArtifactPreview 跳转阅读，并以 cursor-pointer + 仅 basename 的 hover 下划线（`underline-offset-4`，颜色与透明度不变）作可点暗示，右侧不再渲染眼睛按钮去重；不可预览路径纯静态。`renderPresentedFilesSummary(params)` 覆盖 present_files：逐个文件渲染与上面同一套「FileIcon + basename」元素（`quickforge-tool-file-summary`，逗号分隔），每个可预览文件各自挂 click 派发 `PREVIEW_ARTIFACT_EVENT`（同样只给文件名 `underline-offset-4 hover:underline`）；动作区不再有眼睛（预览）按钮——旧按钮只能预览其中一个默认文件，而展示出来的每个文件都值得直接点击跳转。read_file 的绝对路径与 `~` 前缀路径一律不可预览（`isNonWorkspaceClickablePath`：`/`、`\`、盘符、`~` 开头）：预览链路（App.tsx openArtifactPreview → 工作区文件 API）受服务端 workspace 边界（isInside(workspaceRoot)）约束，工作区外绝对路径会被 403 拒绝且 `~` 不展开，渲染层又拿不到工作区根、无法区分「工作区内绝对路径」，故不猜路径展开、一律静态。工具图标 `renderToolIcon` 与其余工具的纯文本摘要行为保持不变。
- `local-workspace-tool-renderer.tsx` — 本地工作区工具通用卡：shell + summary（图标 + 标题 + 折叠箭头 + diff 统计 + 状态，运行中标签挂 `quickforge-tool-running-sweep` 跑马灯排除区之外的扫光）+ 展开区（input/output/diff/details，`run_command` 用带标题栏与复制入口的 console 输出块）+ `quickforge-tool-actions`（预览 / 终止命令）。`run_command` 的 `details.background === true && details.running === true` 在整轮结束后仍保持运行态和终止按钮，并且不折进过程组，直到后台进程退出通知把该工具结果替换为终态。Composer 运行摘要同时计入这些命令，列表项可直接终止。
- `subagent-tool-renderer.tsx` — run_subagent 摘要卡：点击派发 `OPEN_SUBAGENT_RUN_EVENT` 打开 Inspector 运行 Tab（canonical 可取 store 最新同 ID 快照，历史 fallback 用当前载荷）；运行期在标签之后渲染 `quickforge-tool-marquee` 显示当前工具摘要（工具间隙回放最近非空摘要防闪空），且运行中隐藏状态区（icon+耗时，与 local-workspace 渲染器一致），运行态由 statusLabel 文案 + 跑马灯表达；renderer 仅按 `shouldPublishSubagentRunPayload` 回填 canonical 安全快照，SSE 实时路径权威（发布/打开规则见 `subagent-run-detail.ts`）。
- `workflow-tool-renderer.tsx` — run_workflow 摘要卡：聊天区只保留**一行入口**（`.quickforge-workflow-card` 是整行 `<button>`，不再是 `<details>`）。摘要显示运行状态与 Agent/工具数，运行中标题走 running sweep（与思考过程同一套 shimmer）并在标签后渲染 `quickforge-tool-marquee`（当前阶段名），右侧只留状态图标与耗时（运行中隐藏）。**不再渲染「查看详情」入口与阶段刻度短条**：整行本身可点，动作提示只保留在 `aria-label`（`workflowDetailOpenRun` / `workflowDetailOpened`），避免视觉噪音。点击时先用 `buildWorkflowRunPayload` 把渲染帧回填 `workflowRunStore`（`shouldPublishWorkflowRunPayload` 拒绝终态回退），再派发 `OPEN_WORKFLOW_RUN_EVENT`（detail 带 `runId` + payload）；App 监听后走 `requestWorkspaceInspector({ kind: 'workflow' })` 打开右侧 Tab。卡片仍通过 `activeWorkflowRunStore` 维护 `data-open` 与 aria 文案。**内联展开体与 `.quickforge-workflow-phase*` / `-tool-zone` / `-result-section` 等样式已全部删除**，明细统一在 Inspector。尚无 result 的 pending 帧显示 `workflowPreparing`；已有终态 result 但没有 workflow details（审批被拒、参数校验失败等）显示失败/完成状态与错误正文。数据契约见 `workflow-run-detail.ts` / `workflow-run-payload.ts` 与 `server/agent-workflow-runner.mjs`。
- Inspector 侧 `src/components/workspace/WorkflowRunDetailContent.tsx`（无时间轴的单页步骤流，详见 `docs/wiki/src/components/README.md` 的同名小节）：概览 + 吸顶阶段头 + `workflowPhaseSteps` 交错的轻量 Agent 行 / ToolMessage 工具行 + 折叠日志；不再有刻度/条形/游标/网格/跨度条。失败步骤在概览给「N 个失败步骤 · 定位」，`run.error` 仍走错误横幅（折叠态只有一个错误图标，点击就地展开原文，展开后 40vh 内滚动）；日志一律默认收起，error 级只在头部留标记点。底部放脚本 / 结果抽屉，预算行随脚本 sheet 头部展示。
- `ask-user-tool-renderer.tsx` — ask_user 卡：pending 展开列问题清单；已答/跳过历史复用回执确认步样式（`askUserReviewRowsFromDetails` 从持久化 details 提取规范化 questions/answers/skipped/skipReason/remark，`answers` 为 null 或缺失时不丢弃回执，按问映射 `undefined`，跳过态带 `quickforge-ask-review-skip` 原因行与 `quickforge-ask-review-row--skipped` 行态）。回执改为分段渲染：选项进 `.quickforge-ask-answer-choice`（每项 `.quickforge-ask-answer-chip`），自定义补充独立为 `.quickforge-ask-answer-extra`（`-label` = `askUserExtraLabel`、`-text` 为正文），仅有自由回答时直接显示正文，不标成补充或未选择，两段皆空才落 `askUserUnanswered`；切分复用 `ask-user-card.ts` 导出的 `splitAskAnswer`（回执与历史回显统一走该函数）。`reviewRemark` 不再排除 `skipped`：跳过/超时态同样回显卡片级补充信息。非 detailed 省略 output 文本块，detailed 仍保留原始 input/output。
- `goal-report-tool-renderer.tsx` / `todo-write-tool-renderer.tsx` — 历史只读投影（视图模型见 `goal-report-history.ts` / `todo-write-history.ts`），固定默认折叠（`initiallyOpen={false}`，不随任何设置变化）、detailed 只决定是否附原始 JSON、不影响开合。`todo-write-tool-renderer.tsx` 不再自带状态图标与 label 映射：三态图标来自 `src/lib/todo-status-icon.tsx`、文案经 `TODO_STATUS_LABEL_KEY` 走共享映射（与 Composer 胶囊、置顶摘要一致）。
- `mcp-tool-renderer.tsx` — MCP 动态渲染器（summary 行 server / 原名 / 参数摘要，`parseMcpToolName` 解析 `mcp__server__tool`）。
- `index.ts` — 统一导出，`local-tools.ts` 注册入口消费。

**registry 语义**：注册统一走 `tool-renderer-registry.ts` 的 `registerToolRenderer`——模块级 `Map` 存 React 渲染器，chat / side chat / subagent trace 经 `getToolRenderer` 取同一批实现；无包级 registry、无 DOM 宿主桥、无双管线。渲染行为契约（diff 单列智能行号 / ask_user 回执 / todo_write 摘要 / 跑马灯动画）的验证见 `tests/frontend/diff-view.test.ts`、`ask-user-card.test.ts`、`todo-write-renderer.test.ts`、`tool-marquee.test.ts`、`local-tool-running-sweep.test.ts` 等。

### todo-write-history.ts

**用途**: 为 TodoWrite 历史工具消息构建不依赖 DOM/React/i18n 的视图模型，供 `todo_write` 工具消息消费。

- 状态先按工具生命周期判定：`isStreaming` 为 running；`isError`、`details.aborted` 或 `details.timedOut` 为 error；存在终态 result 为 success 候选；只有调用无结果为 neutral。
- 仅信任成功 `toolResult.details.todos` 作为已应用快照，复用严格三态、最多 20 项、非空内容的规范化边界。
- 有效非空快照生成 success“更新任务清单”历史事件，有效空数组生成 clear“清空任务清单”历史事件；无效/缺失快照生成 neutral 摘要。renderer 不根据历史事件宣称当前 Composer Dock 摘要已同步或移除。

### 记忆工具卡

四个记忆工具（`list_memory_notes` / `read_memory_note` / `write_memory_note` / `move_memory_note`）没有专属渲染器：它们走 `LocalWorkspaceToolRenderer`，label 在 `src/lib/local-tools.ts` 注册，摘要由 `src/lib/tool-param-summary.ts` 给出（`scope: 名称`，移动时显示 `scope: 旧名 → 新名`）。旧的 `recall_experience` 卡片与它的视图模型已随工具一起删除。

### todo-status.ts / todo-status-icon.tsx

**用途**: `todo_write` 三态词汇的唯一来源，避免 Composer 胶囊、置顶摘要 Todo 分组与历史工具卡各写一套。

- `todo-status.ts`（纯常量/函数，无组件）：`TodoStatus` 类型、`TODO_STATUS_LABEL_KEY`（三态 → `todoWriteStatus*` i18n key）、`TODO_STATUS_GLYPH_CLASS`（tailwind 表面的包装类，对齐 `src/styles/chat/todo-summary.css` 的 `.quickforge-todo-glyph--*` 配方）、`todoStatusLabel()`。
- `todo-status-icon.tsx`：`TodoStatusIcon` 只画几何、不带颜色（`fill`/`stroke` 写在标记上，颜色由调用方的包装类经 `currentColor` 决定）：pending 空心圆、in_progress 22% 暗底环 + 1/4 主色弧（`quickforge-todo-spin-arc` / `-spin-track`，旋转由 CSS 负责，仅 Composer 胶囊与置顶摘要启用）、completed 实心圆 + mask 镂空勾。`useId` 生成 mask id，替换了历史卡原先的模块级自增计数器（跨 render 会漂移）。
- 颜色语义仍是单色克制：`in_progress` 用 `color-mix(--primary 78%, --foreground)`，`completed` 用 emerald（`rgb(4 143 101)`，暗色 `rgb(110 231 183)`），不新增颜色体系。置顶摘要此前用 lucide `CheckCircle2`/`Clock3` + `amber-600` 的第三套配色，现已改用它。
- `panel-decoration/todo-write-summary.ts` 的 `TodoWriteStatus` 现在是 `TodoStatus` 的别名，`TODO_WRITE_STATUS_LABEL_KEY` 保留为再导出别名。

### subagent-run-detail.ts (42 行)

**用途**: subagent 单次运行详情的纯逻辑与实时 store 的**门面**（不依赖 DOM/框架/React/i18n 运行时，`t` 由调用方注入）。

**拆分边界（2026-11-13，`32da0ca4`）**：原 958 行单文件拆为 `subagent-run-detail/` 九模块 + 本门面（81 行）。门面只做**显式 re-export**——11 条 export 语句、34 个导出逐名列出，不用 `export *`；导出面与拆分前逐名一致，消费方与测试零改动。九模块分工见上表 `subagent-run-detail/` 行。

**行为契约未变**（纯重构，函数级实现已迁出，以下仍是唯一事实来源）：
- 稳定 run id 推导顺序：显式 `toolCallId` → `toolResult` 顶层 `toolCallId` → `details.toolCallId` → `details.sessionId`（仅历史兼容 fallback，旧消息/旧服务器没有 toolCallId 时才用）→ `${name}:${task}`。
- 实时数据流：`ServerAgent` 在 `tool_execution_start/update/end` 主动构建载荷发布到 `subagentRunStore`；渲染器只在聊天重渲染（含恢复会话回填）时发布到同一 store，靠内容指纹去重；Workspace Inspector 订阅 store 按 `runId` 更新已打开的 Tab。不依赖 `ChatPanelHost` rAF 或 `ToolRenderer.render` 作主通道。
- 状态与错误正文由 `subagentRunStatus()` / `subagentRunError()` 两个纯函数单一推导（trace 终态 / aborted / isError → running/done；错误依次取 trace → output → details → fallback），`workflow-subagent-detail.ts` 复用它们。
- 有界常量：快照 store 按 `MAX_SUBAGENT_RUN_SNAPSHOTS`（100）FIFO 淘汰；跑马灯记忆按 `MAX_SUBAGENT_TOOL_SUMMARY_RUNS`（100）FIFO 淘汰。
- 置顶摘要只扫调用方传入的当前消息分支、**不枚举全局 store**，因此切换会话、回滚或恢复时列表跟随当前分支重算。

- 服务端运行期 `tool_execution_update` 的 `details.messages` 只携带最近 50 条消息（`SUBAGENT_TRACE_MESSAGES_LIMIT`），并附 `messagesTotal` 总条数；终态 `toolResult` 的 `details.messages` 保持全量，运行结束后查看完整过程不受影响。前端消费方只依赖尾部消息（跑马灯/trace 过滤/指纹），截尾对实时渲染不可见。

### workflow-run-detail.ts

**用途**: run_workflow 的纯视图模型，把服务端流式/持久化的 toolResult `details` 归一成渲染器需要的 `WorkflowRunView`；不依赖 DOM、React 或 i18n 运行时，翻译键只作为字面量返回，由渲染器调用 `t()`。

- `buildWorkflowRunView(result, isStreaming?)` 仅接受 `details.workflow === true`，否则返回 `null`；防御性归一 Agent（未知状态回退 `queued`，缺 label 时依次回退 profile / `Agent N`；保留 `startedAt`、`context`/`expectedOutput` 与 `subagentRunDeferred`）、工具（未知状态回退 `queued`，缺 label 时回退 name；`args` 原样保留，不再有 `argsPreview` 分支）、日志（空 message 丢弃）与阶段（先 `details.phases`，再补 Agent/工具/日志中出现但未列出的阶段，保留首次 `startedAt`）。
- 状态优先级：`details.aborted` / `status === 'aborted'` → `aborted`（先于 `result.isError`，避免用户停止被显示为失败）；`timedOut` / `details.status === 'error'` / `result.isError` → `error`；`status === 'done'` → `done`；`status === 'running'` → `running`；字段缺失时按 `isStreaming` 与是否存在 result 推导，不凭空宣称成功。
- 计数：`agentCount`、`completedAgentCount`（done）、`failedAgentCount`（error/aborted）、`runningAgentCount`（running/queued）、`toolCount`、`failedToolCount`；同时暴露 `timedOut`、`aborted`、`runStartedAt`（`details.startedAt`）与预算字段 `maxAgents` / `maxTools` / `concurrency` / `maxRuntimeMs`。
- 阶段内按 `seq` 交错 Agent 与工具；`workflowPhaseSteps(phase)` 再把连续的 `tool()` 调用折叠成单个 `tools` 步骤，供详情页把工具行放进缩进的工具区（阶段 → Agent → 工具行三级）；辅助函数：`workflowStatusLabelKey`（`workflowRunning` / `workflowCompleted` / `workflowFailed` / `workflowAborted`）、`workflowCountParts`（把 Agent/工具计数翻译成片段，计数为 0 的片段整段省略）、`workflowSummaryText`（= 状态标签 + 计数片段，` · ` 连接；摘要卡与 Inspector 概览条共用）、`workflowAgentStatusKey`（`workflowAgentQueued/Running/Done/Failed/Aborted`）、`workflowActiveStepLabels`（Agent + 工具 running/queued label，按 seq；当前无生产消费方，仅视图模型测试引用）、`workflowCurrentPhase`（最后一个仍有 running 步骤的阶段，否则最后一个阶段）、`formatWorkflowDuration`（`ms` / `s` / `m s`）。
- `workflowTimeline(view)`：把每个 Agent / 工具调用摊平成 `WorkflowTimelineEntry`（`startOffsetMs` 相对运行开始、`durationMs`、`parallel`、`parallelGroupStart`、`parallelGroupSize` 组成员数含自身，非并行恒 1，供并行组标注「并行×N」），并返回 `totalMs`（恒 ≥ 1，可直接做分母）、`peakConcurrency`（扫描线算法，同刻先结束后开始）与 `savedMs`（各步耗时之和 − 实际跨度，即并行收益）。重叠用并查集聚合并行组，`parallelGroupStart` 只标组内 `seq` 最小的一条，避免同一并行段重复渲染标注。缺 `startedAt` 的旧帧按 `seq` 顺序顺延到「已有最大终点」，保持串行语义而不伪造并行。**详情页已不画时间轴**，只消费 `peakConcurrency`（>1 时才显示）与 `savedMs`（>0 时才显示）两个统计量。
- `workflowPhaseSpan(phase, timeline)`：阶段在时间轴上的跨度（该阶段全部条目的最早起点 → 最晚终点）；运行详情已不再绘制跨度条/时间轴，函数保留给需要时间跨度的消费方与测试。没有可定位条目的阶段返回 `null`（不画跨度条）。运行中的右端钳制（不超过当前时刻）由调用方做——这里只报告事实跨度。

| view 状态 | 状态标签 i18n key（摘要 = 状态 + 计数片段） | 渲染器工具状态 |
|-----------|--------------------|----------------|
| `running` | `workflowRunning` | running |
| `done` | `workflowCompleted` | done |
| `error` | `workflowFailed` | error |
| `aborted` | `workflowAborted` | error |

**渲染器与样式契约**：`tool-renderers/workflow-tool-renderer.tsx` 注册为 `run_workflow` 的渲染器，聊天区只输出**一行入口**（`.quickforge-workflow-card` 为整行 `<button>`）。摘要由 `workflowSummaryText` 生成：状态标签（`workflowRunning/Completed/Failed/Aborted`）+ `workflowCountParts` 的 Agent/工具数片段（`workflowAgentCountOne/Many`、`workflowToolCountOne/Many`，**计数为 0 的片段整段省略**，未调用 `agent()` 的工作流不显示「0 个智能体」），运行中主文案带 running sweep（`.quickforge-tool-running-sweep`），并在其后渲染 `quickforge-tool-marquee`：内容是 `view.phases.at(-1)?.title`（**最后一个阶段标题**，不是活跃步骤 label），`.quickforge-workflow-marquee` 固定单行、定高、溢出横向滚动，reduced-motion 退化为省略号；右侧只留状态图标与耗时（运行中隐藏）。**不再渲染「查看详情」入口与 `.quickforge-workflow-ticks` 阶段刻度**：整行本身可点，动作提示收在 `aria-label`（`workflowDetailOpenRun` / `workflowDetailOpened`）。点击卡片先用 `buildWorkflowRunPayload` 回填 `workflowRunStore`（`shouldPublishWorkflowRunPayload` 拒绝终态回退），再派发 `OPEN_WORKFLOW_RUN_EVENT`；`App.tsx` 监听后 `requestWorkspaceInspector({ kind: 'workflow' })` 打开右侧 Tab；`activeWorkflowRunStore` 驱动 `data-open`「已打开」态。卡片自身重渲染时也会按同一路径回填 store（历史首帧/SSE 漏帧仍能打开完整详情）。**内联展开体已删除**：`goal-workflow.css` 现存 14 个 `-card` / `-preparing` / `-title` / `-marquee*` / `-error*` 类，`.quickforge-workflow-phase*`、`-tool-zone`、`-result-section`、`-script`、`-ticks` 均已移除，明细全部在 Inspector。

`src/components/workspace/WorkflowRunDetailContent.tsx`（488 行）承担详情面板的**无时间轴单页步骤流**（完整契约见 `docs/wiki/src/components/README.md` 同名小节）：概览（状态点 + 总耗时 + 规模 + 派生统计；失败步骤显示「N 个失败步骤 · 定位」）+ 吸顶阶段头 + `workflowPhaseSteps` 交错的轻量 Agent 行 / ToolMessage 工具行 + 折叠日志。Agent 行只做入口：图标 + 任务名 + profile + 状态 + 外链提示，点击仍经 `subagentRunStore` + `OPEN_SUBAGENT_RUN_EVENT` 打开原子 Agent 详情，queued 禁用，不渲染当前工具跑马灯；工具行可展开 input/output，detailed 模式才显示参数 JSON；并行只在组首保留「并行×N」文字标记。日志一律默认收起（error 级只在头部留标记点，不自动铺开），时间/消息两列，错误只染消息；`run.error` 仍走错误横幅，折叠态只有一个错误图标（点击就地展开原文，展开后 40vh 内滚动）；底部固定区提供脚本与结果抽屉（脚本 sheet 默认展开、可手动收起；两者都无时整条隐藏，预算行随脚本 sheet 头部）。审批卡对 `run_workflow` 使用 `runWorkflow` 标签，`source.type === 'workflow'` 时显示 `toolApprovalRiskWorkflow` 风险说明；`tool()` 的审批 source 为 `workflow-tool`，显示 Workflow 徽标。回归见 `tests/frontend/workflow-renderer.test.ts` 与 `tests/frontend/workflow-step-interaction.test.ts`。

**残留 i18n 键**：时间轴时代的 `workflowDetailTimelineLegend*`（`Agent` / `Tool` / `Parallel`）与 `workflowDetailCopyTrace` 在 `src/`、`server/`、`tests/` 里已无任何引用，已从 `src/lib/i18n.ts` 删除；同批清掉的零引用键共 53 个，`src/lib/i18n.ts` (5926 行 → 5856 行，中英各删 53 行)。`workflowDetailTimelineHint`、`workflowDetailNow`/`NowTitle`、`workflowDetailLogsExpand`/`LogsCollapse` 仍被 `tests/frontend/workflow-renderer.contracts.test.ts` 钉住，定义保留。

### tool-artifacts.ts

**用途**: 从当前 AI turn 的工具结果中提取产物文件；识别 `write_file`、`edit_file` 和 `present_files`，并将 HTML/图片分流到 Browser，将 Markdown、代码、配置及普通文本分流到 Reader，将 PDF/DOCX/XLS/XLSX 分流到 Document；显式 `preview: false` 的文件仅保留在产物列表（仍可手动预览）。自动预览只认 live 事件：`ChatPanelHost` 在每次 `tool_execution_end` 时用 `extractToolExecutionArtifacts(event)` 抽取该次执行自己产出的文件，并且只由当前活跃视图（`isSessionViewActive`）通过 `onLivePresentArtifacts` 上报给 App；历史上已存在的 `present_files` 走消息状态，永远不会进入这条路径，因此切换会话、历史补齐、缓存校准都不再自动弹右侧面板。per-turn-artifact-cards 新增 `extractTurnArtifacts(messages)`：按 user / user-with-attachments 双边界把消息切轮，返回每轮新增产物的 `AiTurnArtifacts[]`（`{userIndex, artifacts, turnIds: string[]}`，首条 user 之前的内容归入 `userIndex=-1` 前置组），无产物轮不返回，供产物卡每轮一卡使用；轮对象 `turnIds` 取自该轮全部产物 toolResult `details.turnId` 的去重保序集合（一轮 = 原 run + 重试 run 的全部 turnId；无任何 turnId 的轮为空数组，产物卡不渲染撤销按钮）。`turnRollbackKey(turnIds)`（= `join('|')`）是轮级撤销的稳定轮键，App `rolledBackTurns` 与卡片「已撤销」判定共用同一口径——重试在同轮追加新 turnId 后轮键变化，旧键残留无害（新产物出现本就该重新武装按钮）。既有 `extractCurrentTurnArtifacts` / `extractSessionArtifacts`（会话累计口径）保留供其余消费方。

### mermaid-renderer.ts

**用途**: 聊天 Markdown 与 Workspace Markdown Reader 共享的 Mermaid 渲染入口。首次遇到 Mermaid fenced code block 时动态加载 Mermaid，以严格安全配置生成 SVG，并在转为图片预览前拒绝脚本、事件属性、HTML 外嵌内容和外部资源。

### http-storage-backend.ts (275 行)

**用途**: 通过 HTTP API 实现的 Storage Backend。

**功能**:
- 实现 `StorageBackend` 接口
- 可配置的 `blockedStores`（阻止访问某些存储区域）
- 支持 `storeOverrides`（覆盖本地读取逻辑）
- 健康检查（`isAvailable()`）
- `fakeProviderKeys` — 模拟供应商密钥
- `set` 成功后 fire-and-forget 写通启动设置快照（`app-settings-cache`）
- provider-keys store 挂接 `provider-keys-cache` 内存缓存：`get` 读穿（缓存命中零 HTTP，未命中经 in-flight 去重回填）、`has` 仅缓存命中时短路（不回填，has 无法区分具体值）、`set`/`delete`/`clear` HTTP 成功后写通 + 广播；`keys` 不缓存（非关键路径）；transaction legacy 路径委托 get/set/delete 自动继承。所有缓存逻辑位于 `fakeProviderKeys` 与 `storeOverrides` 短路之后——分享页假 key 与本地 override 命中不污染缓存

### provider-keys-cache.ts (156 行)

**用途**: provider→key 模块级内存缓存，消除发送消息路径上 `providerKeys.get` 的无缓存 HTTP 往返（pi 库 AgentInterface.sendMessage 乐观上屏前 await 该调用，服务端忙时往返可感知）。

**设计**:
- 缓存值三态：`string`=已缓存 key、`null`=已确认无 key（服务端 miss 返回 200 `{value:null}`）、`undefined`=未缓存。
- 模块级 Map + in-flight Promise 表：同 provider 并发 miss 只发一次 load；load 失败不缓存（finally 清理，允许重试）。
- 模块级单例而非 backend 实例字段：全局 AppStorage 会被多处 `initializePiStorage` 重建。
- 失效路径：backend set/delete/clear 写穿、备份导入（`components/settings/tabs/BackupSettingsTab.tsx` 绕过 backend 直写服务端，成功后统一 `clearProviderKeysCache` + 广播）、跨标签 `BroadcastChannel('quickforge-sync')` `provider-keys-changed`（与 `useCrossTabSync` 共用频道、sourceTabId 自忽略、未知类型互相安全忽略）。
- 通道惰性建立（首次产生缓存项或广播时）而非 import 期：Node 测试环境未关闭通道会挂住事件循环（建立时 `unref` 兜底），且缓存为空时不存在跨标签过期窗口；BroadcastChannel 不可用/监听器异常静默降级。

### types.ts (118 行)

**类型**: `BackgroundTaskStatus`, `ChatScope`, `ProjectInfo`, `SkillsScope`, `SkillSummary`, `RestoredDraft`, `QuickForgeSessionMetadata`, `QuickForgeSessionData`, `BackgroundTask`

**re-export（兼容层）**: `AgentAccessMode` 类型与 `agentAccessModeFromYoloMode` / `normalizeAgentAccessMode` / `agentAccessModeToYoloMode` 已迁至 `agent-access-mode.ts`，本文件只做 `export type { AgentAccessMode }` 与同名 value re-export，旧 `@/lib/types` 导入路径继续有效。

**依赖方向**: `ServerAgent` 走 `@/lib/server-agent/agent`、`ServerAgentContextCompaction` 走 `@/lib/server-agent-types`，均为 `import type`（编译期擦除），不再经 `@/lib/server-agent` 门面，因此 `types.ts ↔ server-agent` 无运行时环。

### agent-access-mode.ts (17 行)

**用途**: Agent 访问模式的唯一契约模块，零 import。从 `types.ts` 逐字迁出（类型 + 3 个纯函数），供 `server-agent/`（agent/core/factories/snapshot/sse-state-frame/state-sync）与 UI 两侧同时依赖；`server-agent-types.ts` 的 `AgentAccessMode` 也改指本模块。

### utils.ts (6 行)

- `cn()` — Tailwind class 合并工具 (封装 `clsx` + `tailwind-merge`)

### browser-connection-diagnostics.ts (595 行)

**用途**: 浏览器侧连接池 / 请求排队诊断采集器。目标是在 DevTools 控制台执行 `window.__quickforgePerf()` 就能区分「浏览器 HTTP/1.1 同源 6 连接池耗尽（请求在浏览器侧排队）」与「服务端阻塞」。

- 排队时长取 `PerformanceResourceTiming` 的 `requestStart - startTime`（本地服务 DNS/connect 很短，近似 Stalled）；只统计同源或 `localhost`/`127.0.0.1` 请求（dev 下前端 :5176 与 API :32176 端口不同，按 hostname 命中）。
- `PerformanceObserver({ type: 'resource', buffered: true })` 采集；排队 ≥ 500ms 时 `console.warn`，同一 path 在 30s 节流窗口内只告警一次；节流表定期清理避免无界增长。
- 包装 `window.fetch`（幂等、保留 `this` 绑定、`stop()` 时还原）统计 in-flight 与常驻长连接数；仅当响应 `content-type` 为 `text/event-stream` / `application/x-ndjson` 时 `clone()` 并在后台读流观测结束，普通请求零额外开销，不影响调用方读取原响应体。
- `formatDiagnosticsReport()` 输出采集状态、in-flight / activeLongLived、最大排队、慢排队与慢请求 top、按路径聚合；`src/main.tsx` 在 `patchThinkingSelector` 之后启动采集并挂 `window.__quickforgePerf`（同时异步打印 `GET /api/diagnostics` 服务端快照）。
- `VITE_QUICKFORGE_DIAGNOSTICS=0` 时启动为 no-op，报告显示「采集：已关闭」。全部外部依赖（performance / PerformanceObserver / fetch / console / 计时器 / now / base）可注入单测。

### clipboard-polyfill.ts (51 行)

**用途**: 为非安全上下文 (HTTP) 提供剪贴板 API polyfill。当 `navigator.clipboard` 不可用时，回退到 `document.execCommand('copy')`。

### logger.ts (56 行)

**用途**: 前端日志工具，支持 `error`/`warn`/`info`/`debug` 级别，`debug` 级别需在 localStorage 设置 `quickforge_debug=1`。

### random-id.ts (19 行)

**用途**: 生成 UUID v4，优先使用 `crypto.randomUUID()`，回退到手动构造。

### tool-display-settings.ts

**用途**: 工具展示设置管理。支持“简洁 / 详细”模式：简洁模式隐藏原始 Tool JSON、显示简洁摘要；详细模式显示完整参数和 details。显示模式只控制 input/details 的内容渲染，不再控制工具卡细节的初始开合。折叠默认值（`components/chat/panel-decoration/process-folding.ts`，原最内层「调用了 N 项工具」工具摘要组已移除，工具行直接挂内层阶段 stage 的 step，失败计数并入阶段标题；纯思考段不渲染空「已执行」stage 头、思考块直接挂顶层组 body（`processSectionNeedsStage`），工具行到来后走全量重建正常包 stage）：顶层过程组默认展开值 = `isAgentStreaming`（只有正在流式的回合默认展开，历史回合默认收起，见导出的 `processGroupDefaultExpanded(isAgentStreaming)`）；内层阶段默认展开值 = **固化常量 `PROCESS_STAGE_DEFAULT_EXPANDED = true`**（2026-10-22 起不再可配置：展开过程组后每条工具调用直接可见；原先的 `tool-display-settings.expandProcessStageByDefault` 字段与 `processStageDefaultExpanded()` 读取入口、设置页开关一并删除，页面结构因此恒定——每段含工具行就聚合成一个 stage 且默认展开，流式思考行不再被单独拎到组 body，`isStreamingThinkingItem` / `splitStreamingThinkingRuns` 随之删除）。两层默认值均不覆盖 saved state（用户手动展开/收起后按回合记忆，`resolveProcessExpandedState`），所以手动收起 stage 不会被默认值翻回；显示模式不参与折叠默认值，仅控制单行摘要详细程度与 subagent 详情。工具卡细节（参数/输出）固定默认收起（`initiallyOpen={false}`，不随任何设置变化）：5 个工具渲染器（local-workspace / mcp / ask-user / todo-write / goal-report）的 `ToolDetails` 与无渲染器默认工具卡（`ToolMessage.tsx` 的 `DefaultToolCardBody`，params/output 亦收进 ToolDetails、header 只留一行工具名摘要）统一固定收起，`toolDetailsOpenMemory` 手动开合记忆优先。设置页「通用 → 交互」有三个开关：Tool 显示模式（简洁 / 详细）、上下文用量、**对话轨迹**。可见性契约不变：禁止任何针对 `.thinking-header` 的 `display:none`（fail-visible，接管失败时宁可显示 React 原生「Thinking...」行）。「显示上下文用量」（`showContextUsage`）默认开启，旧配置缺少该字段时也显示圆环，已保存的 `false` 保持关闭。

**`showConversationTrace`（对话轨迹入口）**：默认 `false`，只控制会话顶栏「对话 / 轨迹」切换器的显隐与轨迹层能否挂载，**不影响轨迹数据**——工具耗时 `quickforgeTiming` 由服务端照常写进消息 details，随时打开开关都能回看历史会话的轨迹。`App.tsx` 订阅 `useToolDisplaySettings().showConversationTrace`：顶栏 `showViewSwitch` 与 `conversationView` 的派生都以它为前置条件，所以**关掉开关时若正停在轨迹页，轨迹层立即卸载并回到对话**（纯派生，不在 effect 里 setState 重置）；重新打开只恢复入口，停在对话视图等用户再点。窄屏（<768px）的切换器本就隐藏、分享页与侧聊本就没有轨迹入口，均不受影响。

**缓存与订阅**：模块缓存 `cachedToolDisplaySettings` 不是 React 状态。`ChatPanelHost` 通过 `subscribeToolDisplaySettings` 订阅变更，即时更新上下文用量圆环；React 组件可用 `useToolDisplaySettings()`：`useSyncExternalStore` 订阅 `subscribeToolDisplaySettings`，`loadToolDisplaySettings` / `applyToolDisplaySettingsValue` / `saveToolDisplaySettings` 更新缓存时统一经 `writeCache` 通知。`saveToolDisplaySettings` 是**先落盘成功、再写缓存并通知**，保存失败时缓存纹丝不动、也不发通知（界面不会显示「已关闭」而实际没存）。启动快照（`app-settings-cache.ts` 的 `tool-display-settings` 键）天然覆盖这个新字段，应用启动时不会先闪出切换器再消失。归一化恒重建完整对象：`showConversationTrace` 只认布尔 `true`（没存过、非布尔、字符串 `'true'` 一律回默认关闭）；`expandProcessStageByDefault` 已按未知字段丢弃（与 legacy `showToolDetails` / `expandToolsByDefault` / `expandToolDetailsByDefault` 一样被剥离，老数据里存过的 `false` 不再生效，属于一次不可逆的偏好覆盖）；`saveToolDisplaySettings` 入参放宽为 `Partial<ToolDisplaySettings>`，但**缺失字段回默认、从不与磁盘旧值合并**——设置页三处开关共用这一条保存，靠 ref 镜像把三项一起传全来避免互相覆盖。思考头交互契约（header 按钮在 React 侧 `onPointerDown` 优先切换、click 仅 `detail === 0` 生效；`decorateProcessThinkingBlocks` 对已接管 header 幂等 no-op，流式期间零 DOM churn）见 `docs/wiki/src/components/README.md`「思考头接管契约」条目。

### tool-execution-events.ts (183 行)

**用途**: 工具执行事件类型定义和消息合并工具。

**功能**:
- `QuickForgeToolTiming` / `ToolExecutionEvent` 类型
- `upsertMessage()` — 根据 `toolCallId` 合并或替换工具结果消息
- `toolStartEventWithPartialResult()` / `upsertToolResult()` — 在运行中工具结果里保留计时、`sessionId` 和 `toolCallId`，用于前端展示耗时和结束运行中的 `run_command`。
- `toolCallIdsWithoutToolResult()` — message_end 时返回 assistant 消息中尚无任何 toolResult（partial 或终态）的 toolCallId，由 `shared-server-agent.ts` / `server-agent.ts` 的 event.message 分支合入 pendingToolCalls，使 `tool_execution_*` 与 `message_end` 事件交错的中间帧仍按 pending 渲染（否则 pending=false + 无 result 会闪一帧 idle 灰点再被 tool_execution_start 拉回 running）；已有结果（成功或错误）的 id 一律排除，绝不把 done/error 行推回 running。

### system-notifications.ts

**用途**: 复用任务完成 SSE 事件，在 QuickForge 客户端仍运行时显示系统级通知。

- Web 优先通过 Service Worker registration 的 `showNotification()` 展示通知并携带会话 ID；非 Android 或无 SW 时才回退浏览器 `Notification` 构造器。Android 普通浏览器没有可用 SW registration 时不依赖构造器。
- Electron Desktop 通过 `contextIsolation + sandbox` preload 的窄桥接调用主进程 `Notification`；IPC 仅接受主窗口 main frame 的受限 payload，通知点击恢复、显示并聚焦窗口后复用会话打开事件。
- Capacitor Android 使用 `@capacitor/local-notifications`；设置页手动授权逻辑保持独立。
- Android 普通远程浏览器仅在 HTTPS 安全上下文中，于首次有效发送（含仅附件）同步标记并自动申请一次权限；需要 `Notification` 和 Service Worker API 可用。
- 通知偏好默认开启，用户显式关闭/开启分别持久化为 `0` / `1`；浏览器启动时不会自动申请权限，无权限时发送自然返回失败。任务终态在前台也会显示系统通知，仅“运行中”通知在页面可见且有焦点时被抑制，并通过任务 key 做短时跨标签去重。
- 浏览器通知点击由 Service Worker 聚焦同源窗口并发消息，页面监听消息后派发已有会话打开事件；原生通知点击也复用该会话打开逻辑。通知正文不包含完整 AI 输出。
- 不提供 Web Push/FCM；普通浏览器页面或原生 App 无法继续接收现有 SSE 时，不保证任务完成通知。

### skills-client.ts

**用途**: Skills 域 HTTP 客户端（`/api/skills` 系列），share-client 同款私有 `requestJson` 模式。

- 导出 `fetchSkills`（GET 列表 + 选中集 + 搜索路径）、`fetchSkillContent`（GET `SKILL.md` 内容）、`saveSkillsSelection`（PUT project/global 选中集）与域类型 `SkillsPayload` / `SaveSkillsPayload` / `SkillContent`。
- 统一 JSON 解析与错误处理：非 2xx 时抛 `payload?.error || HTTP <status>`。
- 乐观更新与回滚的编排不在本文件，见 `src/hooks/use-skills-manager.ts`；消费方为 Skills 管理面板（`components/skills/`）。

## 设置选项卡

设置页已全部自研为 React：tab 定义集中在 `settings-tab-definitions.ts`（纯数据定义 + `SettingsInitialTab` 类型，零 import），`settings-tabs.ts` 据此组装 tab 条目与分组，`react-settings-tabs.tsx` 按 tabKey 懒加载渲染，页面文件位于 `src/components/settings/tabs/`（Appearance / DefaultOptions / Memory / CustomProviders / Backup / ArchivedConversations / LanAccess / About / ProjectCommands / Hooks，共享 `shared.tsx` 与 `SettingsNumberInput.tsx`，下拉复用 `../SettingsSelect.tsx`）。模型与提供商页（CustomProviders）已重构为分层设计：`tabs/CustomProvidersSettingsTab.tsx` 只做编排（存储读写、active 生命周期、`customProvider` 深链选中），三层子组件位于 `settings/custom-providers/`（`provider-list-pane` L1 列表+预设弹层 / `connection-section` L2 连接（协议下拉、密钥行内独立保存、请求头折叠）/ `model-list-section` L3 模型（行内编辑独立保存、可见性即时写回、模型级测试、从服务器拉取）），`shared.ts` 承载预设与 buildModel），样式在 `styles/settings/custom-providers.css`（主从布局，窄屏抽屉）。存储结构不变（`custom-providers` + `provider-keys`，连接层保存 = 读-改-写整个提供商并迁移改名密钥）。无 `SettingsTab` 基类、无自定义元素渲染、无命令式桥（`extends SettingsTab` / `replaceChildren` / `createRoot` 由 `tests/frontend/settings-workspace-react.test.ts` 守卫）。Hooks 页（`HooksSettingsTab.tsx`）无总开关：说明文字收进标题行 `InfoTip`，提供 Hook 增删改与 Hook 级启停、编辑器内手动测试（`POST /api/hooks/test`，按 `{execution}` 信封解析）与执行记录分页列表（`GET /api/hooks/executions?limit=20&offset=`：20 条/页、页码/总数摘要与上下翻页，mount 加载、加载失败可重试且重试保留当前页，可展开失败输出；记录由 server 持久化，上限 300 条、重启后保留）；存量 `enabled: false` 在下次保存时重置为 `true`（server 引擎仍按该字段过滤）。

| 文件 | 用途 |
|------|------|
| `react-settings-tabs.tsx` | 设置页 React 内容分发：按 tabKey 懒加载 `components/settings/tabs/*` 与 Agent / Skills / MCP / 插件 / 定时任务等管理页；`DataSettingsTab` 聚合备份恢复/已归档对话/分享链接，`NetworkSettingsTab` 聚合局域网访问与网络代理 |
| `settings-tab-definitions.ts` | 设置页 tab 的纯数据定义：四个分组 + 16 个 tab 的 key / 文案 key / 分组 / 搜索关键词，以及 `SettingsInitialTab` 联合类型。零依赖，`settings-tabs.ts` 与 `stores/ui-store.ts` 共用，切断 ui-store → settings-tabs → react-settings-tabs 的类型反哺环 |
| `share-client.ts` | 分享链接创建、列表、编辑（权限/密码/有效期）、停用、恢复、永久删除及状态推导 API |
| `custom-model-selector.ts` | 自定义模型选择器（桌面浮层 / 移动抽屉）。按服务商分组（`Model.provider`，自定义来源优先），行内显示 `视觉` 能力标签（`Model.input` 含 `image`），勾选槽保留在左；顶部为「自定义模型」设置入口，底部可选挂载思考等级滑杆（传入 `thinkingLevel` + `onThinkingLevelChange` 时）。复用场景未传设置回调/思考参数时对应区块不渲染。返回的 handle 提供 `setThinkingLevel` / `setThinkingDisabled`，供调用方在弹层保持打开期间同步滑杆 |
| `thinking-slider.ts` | 思考等级滑杆：五档常驻整列文字用 `translateY` 翻滚（不用节点入场/退场，避免快速换档重叠）、渐变轨道 + 单圆圈、canvas 粒子拖尾随档位改变密度/流速/拖尾长度并按轨道圆角裁剪。`prefers-reduced-motion` 下关闭粒子与动画。**定位文字列时不能假设已布局**：滑杆先创建、后 append 到弹层，首帧 `offsetHeight` 恒为 0，必须用根字号推算的兜底行高（`--quickforge-thinking-line` = 1.2rem），等 ResizeObserver 拿到实测值后再无动画校正；非法/不支持的档位（含上游 `minimal`）经 `toSliderLevel()` 收敛，避免 `indexOf(-1)` 把几何算成 NaN |
| `thinking-levels.ts` | 思考等级词表与标签（off/low/medium/high/xhigh），跨模块契约：服务端同步、持久化、子代理运行详情共用 |

### message-utils.ts (136 行)

**用途**: 消息处理工具函数。

**功能**:
- `assistantText()` — 提取助手消息文本
- `rollbackStartIndexFromMessage()` — 计算回滚起点
- `draftTextFromUserMessage()` — 从用户消息提取草稿
- `copyTextToClipboard()` — 剪贴板复制
- `generateTitle()` / `titleNeedsGeneration()` — 标题生成（可取首条用户消息，46 字符预算）
- `generateForkTitle()` / `FORK_TITLE_PREFIX` — 分支会话标题：`[fork] ` 前缀独立于 46 字符预算，不占用正文长度

### update-runner.ts (245 行)

**用途**: npm 运行时更新的全局单飞编排与确认执行器，统一协调侧栏与关于页的更新和重试。默认 `fetch` 绑定 `globalThis` 后再作为依赖对象的方法调用，防止更新 POST 与重启轮询出现 `Window: Illegal invocation`。请求断线时提示先核对连接及当前版本，不自动重发；空响应不能当成已是最新版本。

**功能**:
- `confirmAndRunRuntimeUpdate(options?)` — 经 `showConfirm` 弹出统一更新确认框（带模块级 `confirmDialogOpen` 与 `activeUpdatePromise` 防重入锁），用户确认后委托 `runRuntimeUpdate()`
- `runRuntimeUpdate(deps?)` — 全局单飞发起 `POST /api/system/update`（附 `x-quickforge-action: update` 头），同步写入 `useUpdateCheckStore` 的 `result` 与 `action`（`updating` → `restarting` → `completed` / `error`）；服务端返回 `updateStarted` 时按 1s 间隔、180s 超时轮询 `/api/health?updatePoll=...` 直到 `bootId` 变化，再延迟 300ms 重载页面；全套外部依赖（`fetchImpl`/`sleep`/`now`/`reload`/`confirmImpl`）支持注入单测
- `translateSystemActionError(payload, fallback)` — 翻译系统更新/重启的鉴权错误码（`system_restart_requires_auth` / `system_update_requires_auth`）
- `isUpdateInProgress(phase)` / `clearUpdateError()` / `clearSettledUpdateNotice()` / `resetUpdateRunnerForTest()` — 统一锁定两端入口、按阶段安全清理残留提示与测试重置防重入锁
- 挂载方：`src/hooks/useUpdateCheck.ts`（经 `useAppNavigationShell` / `ChatSidebar` → `SidebarFooter` 驱动外层侧栏一键更新与重试）与 `src/components/settings/tabs/AboutSettingsTab.tsx`（关于页更新按钮、状态同步与后端重启报错翻译）

## 渲染缓存策略与附件客户端（2026-10-29）

- 内容寻址缓存（`render-cache.ts`）只接收定稿内容：`preprocessLatexDelimiters(content, false)` 跳过缓存；`highlightCode(..., { cache: false })` 跳过高亮缓存。
- `server-agent.ts#buildSessionMessageCachePayload` 切片，`restore` 缓存命中时恢复 `messageWindowOffset`。
- 新增 `components/chat/surface/attachment-client.ts`：`getAttachmentThumbnail`（raw → canvas → blob URL LRU）、`resolveAttachmentPayload`、`resolveAttachmentsForDraft`、`resolveMessagesForUpload`。`Attachment.content` 变为可选，历史消息用 `assetUrl`。
- `custom-model-selector.ts` 本地实现 `modelsAreEqual`，`pi-ai` 不再进入浏览器首屏。
