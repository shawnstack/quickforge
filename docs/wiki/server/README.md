# `server/` — Node.js 后端服务器

后端使用原生 Node.js HTTP 服务器（无 Express 等框架依赖）。提供 REST API、WebSocket、SSE 事件流、Agent 管理和存储服务。

## 冷会话操作与恢复错误

普通会话 idle 回收只释放内存，不删除已持久化历史。`continueSession`、`rollbackSessionMessages` 与 access/yolo/model/thinking 设置先用内存会话，缺失才 `await restoreAgent`，不强制同步热会话、不额外启动生成；重试的裁剪/追加语义、压缩回滚和 Goal 守卫不变。model/thinking setter 为异步接口，调用方必须等待结果。

普通会话 idle 回收（`IDLE_TIMEOUT_MS` 10 分钟）到点时，若该会话仍有运行中的后台命令（`listBackgroundCommandTasks(sessionId)` 非空），回收改为重置计时器：后台命令的退出通知依赖活跃 session 对象投递，进程只应由显式销毁（删除会话、服务 shutdown）或手动停止终止，空闲回收不得连带杀进程。最后一个后台命令退出后经通知路径重置计时器，再按普通 10 分钟回收。

`listBackgroundCommandTasks(sessionId)` **只返回 running 任务**，这个语义本身就是上面 idle 回收的判断依据，不可改为返回终态。前端「后台任务」面板（Inspector `background-tasks` Tab）的运行中列表即来自它；终态历史不新增服务端接口，由前端从会话 `toolResult` 消息的 `details` 派生（`src/lib/background-tasks-model.ts` 的 `buildBackgroundTasks`），因此服务端不需要额外维护可查询的历史列表。

`restoreAgent` 仅在存储确认无记录时返回 `null`；原 503 保留，其他读取/构建失败记录内部日志后抛出安全通用错误（500 / `SESSION_RESTORE_FAILED`），不误报 404 或泄漏内部细节。同会话并发恢复仍 single-flight，成功或失败后均清除 pending，允许重试。

## Goal 内部提示与聊天输出（现行契约）

自动 execution / planning user 消息继续带 `metadata.quickforgeGoalRun`，原样保留模型上下文与持久化，只在客户端按合法 metadata 隐藏正文和操作；不清洗历史文本。`goalPlanningPrompt`、`goalContinuationPrompt` 与成功 complete 工具结果共享输出约束：轮次、继续、重新规划、提交 complete / 等待结算的播报交给 UI，不在聊天重复；保留实质分析、必要问题、具体阻塞原因与实际工作/验证的简洁总结。正常轮末与持久化完成之前不得声称 Goal 已 completed。提示词只能约束模型，不能百分百保证无重复；客户端不按字符串删助手消息。

## Goal 规划交接与授权（现行契约）

显式 `/goal` 请求已授权目标范围内自动执行，`system-prompt.mjs` 的通用行动前确认规则不再要求重复确认计划；必要需求澄清、工具审批与安全边界不变。流程：只读规划 → `plan` → 正常轮末与持久化双屏障 → 自动 execution，不因工具返回计划就提前执行。

报告阶段由 `isGoalPlanning(session)`（goal 状态、当前 planning run 或 settling run）及未确认的 awaiting_confirmation 守卫，不能只看 `goal.status === 'planning'`。plan 提交后的同一规划轮与结算窗口仍拒绝 `progress` / `blocked` / `needs_review` / `complete`，避免覆盖已提交计划、阻止正常自动交接；重复 plan 继续按原有门禁拒绝。必要 `ask_user` 仍等待用户，不自动回答或跳过；异常、中止、取消、持久化失败不得启动执行。

相关回归：`tests/server/agent-goal-runner.test.mjs`、`system-prompt.test.mjs`、`agent-goal-runtime.test.mjs`。runtime 使用真实 pi Agent、manager 与 SQLite，模型流为脚本，覆盖 prompt/persist 两种先后顺序均等双屏障后仅启动一次 execution 及必要提问；不等同真实模型或浏览器验收。

## Goal 自动完成与迭代记录（现行契约）

`goal_report complete` 只记录待结算意图并进入 verifying；保留工具审批与原有可信工具证据检查。只有 execution 正常结束、消息 flush 成功、无中止/暂停/时长超限（轮次额度仅阻止下一轮，第 maxIterations 轮验证成功仍可完成），且最终完成状态与消息同次持久化成功后，才发布 completed（不需 accept）。完成持久化期间内存仍为 verifying，abort/cancel 可阻止完成；失败暂停且不调度。显式 needs_review 转 blocked，不假造证据；历史 human evidence 与 accept API 兼容，当前 UI 不提供验收按钮。

planning / execution 轮末以 `details.quickforgeGoalIteration = {goalId, kind, iteration, outcome, blocker, finishedAt}` 记录在本 run 最新 assistant，无 assistant 回退本轮 user，不触碰前轮。`kind` 为 `planning` / `execution`，旧记录无 kind 按 execution 兼容；规划 iteration 可为 0，UI 只显示规划阶段、不显示轮数。只有已提交有效 plan、规划轮正常结束且保存成功，才发布 running 与「计划已就绪」marker；提交工具结果本身不是就绪信号。completed 使用同一正常轮末持久化屏障。历史独立于当前 Goal，没有本轮消息时不伪造前轮标记。

规划成功与完成由 `commitSettledGoal` 将 goal/messages 作为私有 staged pair 保存：I/O 中不提前替换 live 状态，守卫同时校验终止意图、goal 身份、消息数组引用、长度与逐条引用；settling 期间 `runPrompt` 拒绝新 prompt。消息冲突时保留最新 live history 并暂停，不将旧 staged transcript 覆盖回来；取消/中止意图优先于成功或冲突结算。marker 可能落在非尾 assistant（后面还有 toolResult），保存使用内部 `forceMessagesReplace` 避免 split 尾部优化漏存；该选项不绕过 revision/stateVersion CAS。持久化锁内检查 `canPersist`，chunked 保存在异步分块后、正式派发前再次检查。完全存储故障或任意 I/O 崩溃窗口不保证补偿持久化。

结算经既有 `state` 同步；split SSE state 与 GET `/state`（以及 restore/初始快照）只附 `messagesSummary` 和稀疏 `goalIterationMarkers`，不发送消息正文或无关 details。split 的 `message_end` / `agent_end` 用独立的 `deliveredMessageCount` 计算未发送尾部。没有投递游标时从 0 取尾部，不能回退到可能提前前进的 `persistedMessageCount`；事件只转换一次，避免第二次转换把刚补上的最终总结裁掉。客户端收到空尾部但 summary count 更大，或条数相同但最后一条被原地替换时，强制回读 `/messages`。每项包含原始 index、role、可用 id/timestamp 与 marker；客户端按索引和身份校验合并，不追加消息、不猜锚点，保存最新 snapshot 并在后到的消息合并后重放。full state 的 metadata 更新也不放宽正文 streaming 替换门禁。marker 实际改变客户端消息时推进消息 watermark；单独 `goal_updated` 只走独立 Goal 水位，不推进消息 watermark。客户端装饰事件见 [前端同步契约](../src/lib/README.md#goal-分隔线元数据实时同步)。

## Goal 错误码与文案本地化（现行契约）

`goal_report` 校验失败以「返回式错误结果」代替 throw：`createGoalReportTool.execute` 捕获 `goalReportError(message, code)`（全部 15 处附稳定机器码：`GOAL_REPORT_FIELD_REQUIRED` / `GOAL_REPORT_EVIDENCE_UNKNOWN` / `GOAL_REPORT_NO_GOAL` / `GOAL_REPORT_INACTIVE` / `GOAL_REPORT_ALREADY_REPORTED` / `GOAL_REPORT_PLAN_INVALID_STATUS` / `GOAL_REPORT_PLAN_NO_CRITERIA` / `GOAL_REPORT_PLAN_TOO_MANY_CRITERIA` / `GOAL_REPORT_PLAN_CRITERIA_DESCRIPTION` / `GOAL_REPORT_PLANNING_ONLY` / `GOAL_REPORT_REJECTED` / `GOAL_REPORT_COMPLETE_REJECTED` / `GOAL_REPORT_UNSUPPORTED_ACTION` / `GOAL_REPORT_NO_RUN` / `GOAL_REPORT_NO_SESSION`）后返回 `{ isError: true, content: [英文原文 text], details: { type: 'goal_report_error', code } }`，模型可见英文正文不变——pi-agent-core 对 throw 只保留 message，返回式结果才能保留携带机器码的 details。执行器只把 throw 标记为错误、忽略返回对象的 `isError`，因此 `agent-manager.mjs` 的 `afterToolCall` 对 goal_report 的返回式错误提升 isError 标记，toolResult 仍是带 details 的错误结果；前端按 `details.code` 映射本地化文案（见 [前端报告契约](../src/lib/README.md#goal-报告工具呈现契约)）。

`/goal` 命令错误本地化：`startGoalPlanning` 失败返回 `{ error, errorCode }`（`GOAL_COMMAND_USAGE` / `GOAL_COMMAND_OBJECTIVE_TOO_LONG` / `GOAL_COMMAND_UNAVAILABLE` / `GOAL_COMMAND_SESSION_RUNNING`，catch 透传 requestError 携带的 `GOAL_ACTIVE` / `SESSION_PERSIST_FAILED`）；`agent-prompt-commands.mjs` 的 `goalCommandState` 对失败结果经新增 `server/goal-command-messages.mjs` 的 `goalCommandText` 按 `settings.language`（仅 `'zh'` 命中映射时）在 `textResponse` 输出中文，读取设置失败或未知码 fail-open 返回英文原文（服务端首个语言感知模块）；已持久化的历史消息保留当时语言，不回溯改写。

goal 路由错误补机器码：`POST /api/agents/:sessionId/goal` 对非法 action（400）与会话不存在（404）在错误上附 `errorCode`（`GOAL_ACTION_INVALID` / `SESSION_NOT_FOUND`），错误 body 经 `utils/response.mjs` 的 `sendError` 序列化为 `{ error, code }`；`GOAL_UNAVAILABLE`（409）与 goal runner `requestError` 的既有错误码同一路径下发。

## 目录结构

```
server/
├── index.mjs                 # 服务器入口 (494 行)
├── health-redaction.mjs      # `/api/health` 的本机路径收口：远程客户端看到的 `*Dir` / `workspaceRoot` / `project.path` 一律 null (31 行)
├── log-file-name.mjs         # 日志文件名的日期口径（本地日期；服务端轮转与 CLI 打印/监听共用一份实现，别各写一遍）(26 行)
├── agent-manager.mjs         # Agent 生命周期编排 + facade (90 行；压缩/命令/审批/subagent/持久化已拆至 agent-* 模块)
├── agent-session-store.mjs   # 模块级可变状态唯一 owner（agentSessions / pendingRestores / subagent 错误 details 暂存）
├── agent-session-events.mjs  # 共享事件核心（emitSessionEvent/分帧转换/消息构造器/context usage）
├── message-log.mjs           # 消息日志：logVersion / 尾部窗口快照 / 每连接投递游标 / 绝对 seq 投影
├── event-log.mjs             # 全局 SSE 事件环：全局 seq、轻量帧重放、缺口检测（resync）
├── agent-compaction.mjs      # /summary /compact /clear 会话压缩业务
├── agent-prompt-commands.mjs # 斜杠命令状态解析与命令 prompt 模板
├── agent-approval-orchestrator.mjs # 审批 / ask_user / ACP Promise 编排
├── agent-approval-responses.mjs # 审批 / ask 的响应组装与落库（approveToolCall / rejectToolCall / answerAsk，依赖 approval-store 与 ask-store）
├── agent-subagent-runner.mjs # run_subagent 生命周期与 SUBAGENT_* 常量
├── agent-workflow-runner.mjs # run_workflow 主进程编排（worker 生命周期 / Agent+工具有界队列 / 超时与 abort / details）
├── agent-workflow-worker.mjs # run_workflow 脚本 worker（vm 上下文 / hooks / worker 协议）
├── agent-workflow-tools.mjs  # run_workflow tool() 执行入口（会话工具集 / 审批 / workspace 归因）
├── agent-persistence.mjs     # 会话持久化（CAS 权威快照 / debounce / 降级标记；lastModified = max(末尾消息时间, createdAt)，避免预置历史的会话（fork）被排到列表底部）
├── session-persistence-lock.mjs # 按 key 的 FIFO 持久化队列：同 key 严格串行、不同 key 并行（JSON 镜像与自动归档仍用全局 key）
├── session-lease.mjs         # 会话写入租约纯逻辑（TTL / 续约 / 接管 / fence / canWrite）
├── agent-session-lease.mjs   # 租约装配层（接 agentSessions + 广播 session_lease 帧）
├── agent-goal-state.mjs      # Legacy Goal 纯状态模型（13 状态 / 预算 / 证据与验收校验 / 恢复映射）
├── agent-goal-runner.mjs     # Legacy Goal 薄门面（re-export 26 个导出名，实现拆入下述 goal-* 模块）
├── goal-policy.mjs           # Legacy Goal 常量与白名单（规划权限 / 证据与结算工具集 / 重试阈值 / requestError）
├── goal-session-state.mjs    # Legacy Goal 会话记账（准入与模式判定 / stats / 终止意图 / 受信工具记录 / 每会话锁 / agent 空闲等待）
├── goal-waiters.mjs          # Legacy Goal 完成等待器注册表（durable 终态快照 / stopped 会话 / per-session waiter 三容器在 Legacy 侧唯一持有；v2 的同名三容器在 goal/runner.mjs 内自成一套）
├── goal-budget.mjs           # Legacy Goal 预算断言与用量核算（assertGoalBudget / budgetRemainingMs / usageOnly）
├── goal-prompts.mjs          # Legacy Goal prompt 文案组装（规划与续跑提示词 / 可见轮文案 / XML 转义）
├── goal-run-orchestration.mjs # Legacy Goal 运行编排（runnerDeps 注入 / commit 屏障 / begin-finish-fail / 续跑调度 / startGoalPlanning）
├── goal-actions.mjs          # Legacy Goal 用户动作（handleGoalAction 与 confirm/pause/resume/extend/cancel/revise/accept / notify 钩子 / stopGoalForSession）
├── goal-report-tools.mjs     # Legacy Goal goal_report 工具（isGoalPlanning / 证据校验 / applyGoalReport / 两个 toolBlockReason）
├── goal/                     # Goal v2：state/store/service/policy-free driver/prompts/report-tool/tools/engine
├── goal-command-messages.mjs # /goal 命令错误文案按 settings.language 本地化（fail-open 英文）
├── goal-settings.mjs         # Goal 默认预算与引擎设置（settings 键 goal-settings；maxIterations clamp 1–100，engine legacy/v2）
├── session-file-backups.mjs  # 会话级文件影子备份（变更摘要 / 安全回滚 / 轮级回滚）
├── auto-archive.mjs          # 超过 30 天未更新对话的自动归档 runner
├── dreaming/                 # 记忆整理员：逐会话采集 / 整理提示词 / agent 执行 / 整目录快照 / runner
├── acp/                      # ACP AgentSideConnection stdio 适配层
├── agent-profiles.mjs        # Agent Profile 配置层，合并内置和自定义 Agent
├── model-catalog.mjs         # 模型目录与模型引用解析（MODEL_REFERENCE_VERSION / listModelCatalog / resolveModelBinding）
├── agent-profile-schema.mjs  # Agent Profile 的 schema 校验与能力策略（CAPABILITY_POLICIES / applyCapabilityPolicy / 模型引用归一化与解析）
├── storage.mjs               # 文件存储层 (199 行)
├── sqlite/                   # node:sqlite 基础连接、事务、health 与 append-only migration
├── network-proxy.mjs         # 直连、真实系统代理与手动 HTTP(S) 代理运行时
├── skills.mjs                # Agent Skills 管理和加载 (590 行)
├── hooks/                    # Hooks 事件钩子（设置规范化 / 事件引擎 / 命令与 Webhook 执行器）
├── mcp/                      # MCP Client 配置、连接和工具适配
├── plugins/                  # 本地插件 manifest、加载和工具适配
├── share-store.mjs           # 分享数据存储 (443 行)
├── session-utils.mjs         # 会话工具 (119 行)
├── agent-session-queries.mjs # 会话查询投影（createSessionQueries；从 session store 与审批 / ask store 汇总，依赖注入避免回指 manager）
├── text-attachments.mjs      # 粘贴文本附件的落盘（cacheDir/global/tmp/conversations，单条上限 200 万字符）
├── system-prompt.mjs         # 系统提示词合成；todo_write 通用计划规则位于项目任务专属段之外
├── working-memory.mjs        # 工作记忆（beta）：设置、笔记文件夹与大白话笔记提示词
├── note-store.mjs            # 两个记忆目录共用的文件操作：命名校验 / 读 / 写 / 检索分页 / 归档式移动
├── note-recall.mjs           # 笔记调用尾注解析/合并、活跃度排序与提示词 Top-N 标题锚点辅助
├── experiences.mjs           # 经验库：目录、扫描生成 index.md、注入块
├── project-config.mjs        # 项目配置管理 (579 行)
├── conversation-compaction.mjs # 对话历史压缩 (426 行)
├── context-references.mjs      # @ 文件引用请求校验、canonical details 与本轮路径提示
├── external-read-paths.mjs     # 桌面端零拷贝外部文件直引：pastedFilePaths 提取、本机请求只读授权、会话持久化归一化与 read_file 安全读取（防越界/敏感文件/符号链接替换/二进制与超大文件）
├── selected-capabilities.mjs   # 本轮插件选择规范化、持久化快照与模型临时提示 (76 行)
├── custom-commands.mjs       # 自定义命令系统 (590 行)
├── reasoning-cache.mjs       # 推理内容缓存 (40 行)
├── restart-supervisor.mjs    # 服务重启监控脚本 (38 行)
├── lan-access-store.mjs      # LAN 共享访问令牌存储 (192 行)
├── lan-access-service.mjs    # lan-access 域 repository 访问器 / 注入
├── lan-access-maintenance.mjs # lan-access 维护锁（跨进程串行 / fencing / heartbeat）
├── lan-access-backup.mjs     # F11 lan-access 权威导出 / restore 计划与补偿
├── scheduled-task-store.mjs   # 定时任务记录领域规则与存取 (346 行)
├── scheduled-task-executor.mjs # 定时任务 executeTask 会话编排 (445 行)
├── scheduled-task-runner.mjs  # 常驻调度守护循环 (111 行)
├── scheduled-task-instruction-parser.mjs # 自然语言→cron 草稿解析 (113 行)
├── terminal/                 # 本地交互式终端 PTY 会话管理
├── project-route-context.mjs # 路由层把 projectId 解析成请求上下文（resolveRequestedProject）
├── worktree-settings.mjs     # Git Worktree 全局与项目级设置归一化、默认策略与 Subagent 隔离判定 (159 行)
├── worktree-service.mjs      # Git Worktree 生命周期服务：列举/创建/安全校验/句柄释放/删除/merge·squash 合流/prune
├── worktree-helpers.mjs      # Worktree 路径归一化、Git 状态辅助、porcelain 解析与 bootstrap (314 行)
├── remote-daemon/            # 远端常驻守护进程 qf-remote（protocol/fs/search/exec/pty/git/discover + 单文件零依赖 bundle 组装）
├── ssh/                      # SSH 远程执行底座（ssh2 连接池、Single-Flight 自动部署与 Node 运行时引导（按远端 glibc 选官方/兼容构建、远端优先下载并校验 SHA-256、转发被禁时 stdio 桥接、远端 PATH 注入）、~/.ssh/config 解析、known_hosts TOFU/变更阻断、AES-256-GCM/内存分级凭证、远程项目与备份 IO 适配）
├── workspace-backend/        # 统一 WorkspaceBackend 抽象层（LocalBackend / RemoteSshBackend + POSIX/win32 path-ops 解耦）
├── routes/                   # API 路由处理器
├── tools/                    # 工作区工具定义和实现
└── utils/                    # 工具函数
```

---

## 核心模块

### index.mjs (494 行)

**用途**: 服务器入口 / 主路由分发。启动 HTTP 服务器，注册所有 API 路由。

**启动参数**:
- `--dev`: 开发模式
- 环境变量: `QUICKFORGE_PORT`, `QUICKFORGE_HOST`, `QUICKFORGE_DATA_DIR`, `QUICKFORGE_WORKSPACE_DIR`, `QUICKFORGE_SHARE_LAN`, `QUICKFORGE_ALLOW_REMOTE`, `QUICKFORGE_DIAGNOSTICS`（默认开启，`0`/`false`/`off`/`no` 关闭运行时诊断采样）, `QUICKFORGE_DIAGNOSTICS_INTERVAL_MS`, `QUICKFORGE_DIAGNOSTICS_LAG_WARN_MS`, `QUICKFORGE_DIAGNOSTICS_SLOW_REQUEST_MS`

**主要功能**:
- HTTP 路由分发（基于 `url.pathname` 匹配）
- 中间件：CORS、JSON 请求体大小限制
- 请求级错误日志分级：`createServer` 的 catch 按 `utils/response.mjs` 的 `requestErrorLogLevel()` 分流——数字且 4xx（参数缺失 / body 太大 / JSON 坏 / 会话写租约冲突 / 找不到）记 WARN 且不带 stack，5xx 与拿不到 `statusCode` 的异常记 ERROR 并保留 stack；HTTP 响应本身仍由 `sendError` 按 `statusCode || 500` 写出。4xx 是客户端/协议错，以前它们全记 ERROR，把「当天 ERROR 几条」这个第一眼指标占满了
- `GET /api/health` — 健康检查，返回 `version` 与 `package` 元数据，并按当前请求返回 `isLocalRequest` 与 `capabilities`；远端客户端的终端、重启和打开本机应用能力为关闭状态。**本机绝对路径也是收口的**：这条路径在局域网免密白名单里（`isLanAccessBootstrapPath`），所以非本机请求拿到的 `dataDir` / `configDir` / `storageDir` / `cacheDir` / `logsDir` / `workspaceRoot` / `project.path` 一律是 `null`（`server/health-redaction.mjs`，字段保留、只清值）
- `GET /api/diagnostics` — 仅本机可访问的运行时诊断快照（非本机 403 `Diagnostics are only available to local clients`）：event loop lag 分位、在途请求与耗时、按路径聚合耗时、最近慢请求、活跃 socket 连接数、全局 SSE 流数、进程内存。数据由 `server/runtime-diagnostics.mjs` 采集；用于区分「浏览器侧连接池排队」与「服务端事件循环阻塞」
- 静态文件服务（`serveStatic`）
- SSE（`/api/agents/events`, `/api/agents/:sessionId/stream`）
- WebSocket 交互式终端（`/api/terminal/sessions/:id/ws`，仅 localhost）
- 启动时重置僵死任务状态
- 启动预热 MCP：HTTP listen 回调内 fire-and-forget `refreshMcpConnections()` 预热 MCP 连接（CLI/desktop/android 均经 `server/index.mjs` 启动、共用此路径；不阻塞启动与初始化链，无 MCP 配置时刷新空转，失败仅 warn）
- 启动分两段（listen early + 启动维护窗口）：`ensureStorage()` 与 `initializeSqliteStorage()`（`<dataDir>/storage/quickforge.sqlite3`，统一 WAL/foreign keys/busy timeout/synchronous；schema/migration 或一致性失败——含兼容期旧库 `user_version` < 19——将 startup state 置为 `failed`）仍在 HTTP listen 前执行；其余初始化链（scheduled-runs restore-plan recovery、stale-running recovery、session-state service + 空库一次性 JSON 导入 + restore-plan recovery、share/lan-access service + restore-plan recovery、skills、network proxy、stale task status、session index、runners）移入 `runStartupInitialization()` 在 listen 后后台执行。维护窗口内 `/api/health` 是唯一放行的 API（`{ok:true, maintenance:true,...}`；启动失败后返回 `{ok:false, startupError}`），静态资源正常放行，其余 `/api/*` 一律 503 `{ok:false, maintenance:true, state}` + `Retry-After: 5`。进程状态只有 `starting`/`ready`/`failed`（`server/startup-state.mjs`，`MAINTENANCE_API_WHITELIST` 只含 `/api/health`）：没有 `migrating` 状态、没有迁移进度页、也没有 `/api/migration-status`；前端启动期只显示 StartupSplash，失败时 `useAppBootstrap` 直接读 `/api/health` 的 `startupError` 展示失败详情（含恢复指引）。restore/权威 backup 共用带 PID/fencing/heartbeat 的 SQLite 维护锁；restore 遇 active run 返回 409，权威 backup repository/count/digest 异常 fail closed；restore plan 按 applying 类状态 roll-forward target、compensating 类状态 rollback before，digest 不符或补偿失败阻止 runner。会话域没有 phase 路由：`initializeSessionStateService()` →（库为空且存在物理 JSON 会话文件时）`importSessionStateFromJson` 一次性导入 → `recoverSessionStateRestorePlan()`。F7 readiness 显式区分 uninitialized/ready/degraded，并以 source/index count+digest、source compatibility、TTL verify、single-flight rebuild 守护 storage route SQL 分页，异常时降级回 JSON bucket 读取。`/api/health` 返回 SQLite 与非敏感 sessionIndex 摘要，shutdown 幂等关闭；全局数据库打开、schema/migration 与版本门禁由 `initializeSqliteStorage()` 在业务初始化前统一负责
- 支持 LAN 共享（显示局域网 URL）；远程完整访问需在本机配置密码。已认证远端可使用 Storage、Backup、更新与重启，不再依据客户端 IP 网段区分；终端、系统代理、终端 Shell、目录选择器和打开服务端电脑上的资源管理器/IDE 仍仅限本机。
- 启动后初始化 `network-proxy.mjs`：读取 `settings['network-proxy']`，为外部 Fetch 请求应用直连、操作系统真实代理、手动 HTTP(S) 代理或 PAC 地址；localhost 始终直连。Desktop 默认 fork 模式与 CLI/SDK 一致由 `@vscode/os-proxy-resolver` 调用 Windows、macOS 和 Linux 的原生系统代理来源，当前不支持自定义 PAC 地址，且不会静默降级为直连；仅 `QUICKFORGE_DESKTOP_INLINE=1` 显式 inline 时由 Electron/Chromium Session 处理系统 PAC/WPAD 和自定义 PAC 地址
- F11 lan-access 启动链（share 之后）：`initializeLanAccessService() → recoverLanAccessRestorePlan()`；SQLite 是唯一权威，没有 cutover、mirror drain 或相位分支，常规启动不做全表完整性扫描或 `quick_check`，中断的 restore 计划仍按 roll-forward/rollback 恢复；`security/lan-access.json` 不再是 mirror，只在导出/导入边界使用；`shutdownRuntime` finally 在 `closeSqliteStorage()` 前调用 `stopLanAccessService()`
- 进程级异常兜底：启动早期（模块级状态声明后）注册 `uncaughtException` / `unhandledRejection` 处理器（`utils/process-error-guards.mjs`）；`uncaughtException` 记录错误与堆栈后 best-effort 优雅关闭（`shutdownTimeoutMs` 5s 上限）→ `flushLogger()` → `exit(1)`，re-entrancy 守卫防止关闭期间二次异常丢失日志；`unhandledRejection` 仅记录（Error 取 `.stack`，非 Error 经 `inspect`）并继续运行，不 flush、不退出

### agent-manager.mjs

**本次职责拆分（god-module-decomposition ⑤）**：八类职责全部按模块收口，agent-manager.mjs 只剩 137 行薄 facade——re-export 契约锁定的 54 个导出名（消费方零改动）+ 两个组合根职责（会话查询工厂唯一实例 `createSessionQueries`、goal runner 依赖注入 `configureGoalRunner`）。新增模块：`agent-session-lifecycle.mjs`（createAgent/restore/sync/destroy/listSessions/shutdown/resetStaleTaskStatuses/模型绑定与轮界运行时刷新 `refreshSessionRuntime`——每个轮界把会话快照的 model 绑定 / 全局记忆 / 工作记忆 / skills 选择与当前配置对账，任一变化至多重建一次 system prompt 与工具集，createAgent 原 509 行整体迁入）、`agent-tool-assembly.mjs`（createServerTools/attachTurnIdGetter/rebuildSessionTools/appendGoalTools/workspace 工具包装）、`agent-run-orchestration.mjs`（runPrompt/continueSession/requestSessionCompaction/abortRun/abortToolCall/steerAgent/followUpAgent）、`agent-run-events.mjs`（agent 生命周期事件订阅扇出+落库、afterGoalRunPersisted、AI 标题调度、canApplyGeneratedTitle）、`agent-context-transform.mjs`（transformSessionContext 上下文压缩接线）、`agent-idle-recycler.mjs`（resetIdleTimer/touchSession 空闲回收）、`agent-rollback.mjs`（rollbackStartIndexFromMessage 下标算术 + rollbackSessionMessages）、`agent-background-commands.mjs`（后台命令通知投递）、`agent-session-updaters.mjs`（五个 updateSession* setter + refreshAllSessionModels/refreshAllSessionTools 及 MCP 工具集订阅）、`agent-turn-ids.mjs`（sessionTurnIds 轮级归因状态）；`goal/engine.mjs` 增补共享助手 `activeGoalStatus`。纯重构逐字搬移，两处读源码文本的断言测试（system-prompt、context-references）随 createAgent 迁移指向 lifecycle 模块。

**用途**: Agent 生命周期编排与 facade。后端最复杂的模块；agent-manager-module-split 与 god-module-decomposition ⑤ 两轮拆分后，本文件只剩薄 facade：契约锁定的 re-export（`tests/server/agent-manager-exports-contract.test.mjs`）、会话查询工厂唯一实例与 goal runner 注入接线；业务实现分布在上方「本次职责拆分」列出的职责模块中。agent_end 事件订阅（现位于 `agent-run-events.mjs`）里对失败回合合成尾部错误消息（`appendAssistantErrorMessageOnce`，仅 `state.errorMessage` 存在时；concurrent-run 拒绝等少数路径不经过 handleRunFailure）——用户主动停止（`signal.aborted`）不算失败：pi-agent-core 已落 `stopReason:'aborted'` 终态消息（前端灰色「已停止」），此时跳过合成并清 `state.errorMessage`，状态面板不把用户停止报成 error；非用户中止的失败（超时/HTTP 等）仍照常合成错误消息。

**createAgent 的持久化时机（fork 可见性）**：`createAgent` 带非空 `messages` 创建时（fork、seeded 会话）会在返回前 `persistSession(session)` 写一次权威记录。原因是常规的首次 `session_created` 广播只在首条用户消息 `message_end` 触发，而该分支在消息已预置时被 `sessionCreatedEmitted = messages.length > 0` 直接跳过——不补这次写入，fork 只存在于内存，会话索引里查不到，侧栏要等用户再发一条消息才出现。该写入不调 `emitSessionEvent`（避免在创建期消耗 `stateVersion` 或与首帧 SSE 竞争），并通过 `typeof config.persistedStateJson !== 'string'` 排除 restore 路径（那些记录已存在），无消息创建（延迟新对话、ACP、定时任务）仍保持惰性持久化。

**拆分出的模块**（均为纯机械搬移，行为与注释语义不变；导出面由 `tests/server/agent-manager-exports-contract.test.mjs` 锁定）:
- `agent-session-store.mjs` — 模块级可变状态唯一 owner：`agentSessions` / `pendingRestores` / `stashedSubagentErrorDetails` 及 stash/take 访问器。
- `agent-session-events.mjs` — 共享事件核心：`agentEvents` emitter、`emitSessionEvent` 与 split-message 分帧转换、消息构造器、tool timing / runtime tool execution 合并、context usage 估算。**消息裁剪不在这里做**：`emitSessionEvent` 发出完整事件（带 `logVersion`），按连接裁剪由 `message-log.mjs` 的 `createConnectionProjector` 负责。
- `message-log.mjs` — 会话消息日志：`logVersion`（只随消息真的变化递增）、`tailWindow` / `projectSessionSnapshot`（尾部窗口 + `messagesAfter` + 绝对 seq 的 goal 标记）、`createConnectionProjector`（每连接一份投递游标，`messages_replaced` / 总数回退视为替换）。见 `docs/architecture/message-log-consistency.zh-CN.md`。
- `event-log.mjs` — 全局 SSE 事件环：全局单调 `seq`、轻量帧（无消息体、流式帧不入环）重放、`since(lastSeq)` 的缺口判定（缺口 → 客户端 `resync`）。
- `agent-compaction.mjs` — `/summary` / `/compact` / `/clear` 会话压缩业务（`summarySession` / `compactSession` / `compactSessionNow` / `clearSession`）。`compactSessionNow()` 是 REST 版的同步压缩：与斜杠命令同一套 `compactSessionInPlace()`，但失败不往对话里插 assistant 文本——调用方是脚本，结论走响应体。
- `agent-prompt-commands.mjs` — 斜杠命令状态解析（`resolveCommandState`）与 `/plan` `/init` `/review` `/commit` `/skill` `/agent` 及自定义命令 prompt 模板。
- `agent-approval-orchestrator.mjs` — 工具审批 / ask_user / ACP 审批三类 Promise 编排（自动压缩不再需要审批，其 Promise 已删除）。
- `agent-subagent-runner.mjs` — `run_subagent` 生命周期：`runSubagent`、临时 profile、超时/中止进度摘要、**部分成果回传（partial work report）**、错误 details 构建、trace 截尾与 `SUBAGENT_*` 常量。部分成果回传：成功/运行期失败/超时/父运行中止四路径都把「Work done 报告」（工具调用清单 + 全量 assistant 正文）追加到 toolResult 正文回传父模型，父模型可据此了解 subagent 内部行为、续接部分成果或只重派剩余工作；不做条数/行数限制，唯一截断是工具参数单行摘要（`SUBAGENT_TOOL_ARGS_SUMMARY_LIMIT` 200 字符）；成功时最终回复置顶并按索引跳过报告中与之重复的那条正文；超时/中止错误首句（含进度摘要）逐字保留为前缀、通用失败首行保持上游原文（前端 subagent trace 去重以 trace 终态错误文本精确比较，快照先于追加、自洽不受影响），报告经 toolResult output 块在运行详情展示；全量 messages 仍只进 `details`（`omitDetailsForLlm` 不送 LLM），报告是父模型了解过程的唯一通道。实时 trace、终态与错误终态 details 复用同一个 `subagentRuntimeDetails`：`model` 在继承模式下合并实际模型的 `provider/id/name`（保留 `mode/inherited`），并写入已解析的 `thinkingLevel`，供前端运行详情「运行信息」行展示。
- `agent-access-mode.mjs` — 访问模式常量与纯归一化（`normalizeAccessMode` / `yoloModeFromAccessMode` / `hasFullAccess`，facade re-export `hasFullAccess`）。
- `agent-persistence.mjs` — 会话持久化：CAS 权威快照（`persistAuthoritativeSessionState` / `persistSessionUnlocked`）、`persistSession` / `persistSessionState`、400ms debounce、慢持久化日志与 persist 降级标记。慢日志阈值 `SLOW_PERSIST_LOG_MS = 200`，字段除 `durationMs`（**含排队等锁**）与内存 `messageCount` 外，还带 `messageStoragePlan`（body-only / append / replace）、`messagePlanRows`（本次计划真正写入的行数，body-only 为 0）与 `storedMessageCount`（写后存储总数）——只报内存条数会让人把「追加一行」误当成「全量重写」，而这两者的开销差着量级。
- `agent-session-lease.mjs` — 会话写入租约的进程内装配层：把纯租约表（`session-lease.mjs`）接到 `agentSessions` 与 `emitSessionEvent`，向上导出 `acquireSessionLease` / `takeOverSessionLease` / `releaseSessionLease` / `getSessionLease` / `canWriteSession` / `clearSessionLease`（facade 原样 re-export，路由层按既有风格从 `agent-manager.mjs` 取值）。租约变化以 `session_lease` 帧经全局事件流广播。
- `session-file-backups.mjs` — 会话级影子备份位于 `~/.quickforge/cache/global/session-backups/<sessionId>/`：`write_file`/`edit_file` 首次写入保存 before 内容/hash（新建文件登记 created），先持久化 pending 与预期写入 hash，写盘后提交 `afterHash`；每次续写校验旧内容与上次 after 的连续性，已发现的外部改动、不完整写入或旧备份不会因后续写入被重新标为安全。缺少可信 after/路径元数据的旧备份拒绝撤销；Windows 路径别名须验证同一文件后合并，重复索引、不可验证别名及不可信路径（含符号链接/硬链接、工作区根变更）拒绝处理。`getSessionFileChanges` 保持原摘要结构，但不读取不可信目标。备份 entry 已版本化（per-turn-artifact-cards）：每次受控写盘都在 `versions[]` 追加一条独立 blob 快照 `{turnId, toolCallId, created, beforeHash, blobName, beforeBytes, afterBytes, afterHash, timestamp}`（新建文件首版本复用 entry 级 blob），entry 级 `beforeHash`/`backupName` 恒锚定首版本，会话级/单文件回滚行为不变；旧格式 entry 视为隐式单版本（`turnId:null`），轮级查询不可见。
  - `session-file-lock.mjs` 提供全局进程内锁，串行化受控写入的读取/日志/写盘/after 提交及摘要、预检、撤销；不阻止编辑器或其他进程。`getSessionFileRollbackPreview` 返回整批及每项独立 revision；`rollbackSessionFiles` 校验整批 revision，剩余文件全安全才开始；`rollbackSessionFile` 按 `{path, revision}` 仅校验并撤销选中项，普通兄弟项冲突或 legacy 不阻止安全单项，但会话忙、索引异常及失败/未完成的回滚 intent 仍全局阻止。两者执行前再次检查选中范围，执行期间逐项复查，I/O 等失败立即停止，如实返回已恢复/删除计数并保留备份与执行记录，不自动补偿，不保证对外部进程的文件系统原子性。
  - 回滚先持久化独立 `rollback-intent` marker，再提交索引与逐项执行状态；marker 仅在最终索引提交成功后清除，失败路径保留已持久化 intent 并启用不可用保护，避免重启或旧索引把失败误认为可重试。成功项标记 `completed`，从剩余 preview/summary 排除；尚有剩余项返回 `partial`，全部完成才返回 `completed`。再次写入已完成项以当次 before 新建记录，整批完成后的新写入另起批次；物理 blob 留待 7 天 TTL 清理（新备份时触发、至少间隔 1h）。仅覆盖带会话上下文的 QuickForge `write_file`/`edit_file`，子 Agent 同类工具归因父会话；不涵盖 shell 或 MCP 独立写入，也不操作 Git index。
  - 轮级回滚（per-turn-artifact-cards）：`getSessionTurnRollbackPreview` / `rollbackSessionTurn` 按 `turnIds` 集合（一轮 = 原 run + 重试 run 的全部 turnId）只读预检与执行，复用全局文件锁、pending `rollback-intent` marker、双 preflight（整批 revision + 逐项 fresh 复查）、失败即停不补偿与 blob TTL 清理等既有纪律；只执行安全子集，不安全文件按文件返回 `conflicts:[{path,reason}]` 而非整体阻断（存在冲突时返回 `partial`）。版本按集合匹配（`version.turnId ∈ turnIds`），安全判定 reason 枚举：`modified-after-turn`（集合首匹配版本之后该文件还有 turnId ∉ 集合的版本写入，含无归属写入——此时恢复会静默撤销集合外轮次的工作）、`external-change`（磁盘 hash ≠ 该轮最后版本 afterHash，含外部删除）、`stale-backup`（版本记录不完整 / blob 校验失败 / 路径校验失败）；`restore` = 写回集合首匹配版本 before，`delete` = 删除该轮新建文件。集合内无任何记录返回空 files（合法答案，前端据此识别不可撤销轮）。
- 拆分期间的内部共享导出（`resetIdleTimer` / `createServerTools` / `currentSessionTurnId` / `attachTurnIdGetter` / `hasFullAccess`，登记于契约测试 `INTERNAL_SHARED_EXPORTS` 清单）现实现于对应职责模块、经 facade re-export：`resetIdleTimer` 在 `agent-idle-recycler.mjs`，`createServerTools` / `attachTurnIdGetter` 在 `agent-tool-assembly.mjs`，`currentSessionTurnId` 在 `agent-turn-ids.mjs`，`hasFullAccess` 在 `agent-access-mode.mjs`；导出名集合保持契约锁定不变。


**功能**:
- Agent 创建（`createAgent`）：初始化 QuickForge Agent，按传入配置解析模型、权限上下文、system prompt 与消息历史；已有内存会话复用并仅更新 idle retention。
- Provider 请求重试与流超时：主 Agent、Subagent、对话压缩和辅助模型生成默认设置 `maxRetries: 3`，即首次请求失败后最多再重试 3 次（最多共 4 次请求）；是否可重试及退避由各 Provider 实现决定，模型连通性探测显式保持不重试，`maxRetryDelayMs` 只限制服务端要求的单次等待上限。统一 AI 流包装默认等待首个实质事件 90 秒；首个实质事件（任意非 `start` 流事件，包括文本、thinking、tool call）到达后，空闲超时切换为 3 分钟，另有 20 分钟总时长硬上限；同步等待模型完成的 4 个路由接口（模型连通性探测 60 秒、Agent Profile AI 填充 3 分钟、定时任务自然语言解析与 Git 提交信息生成各 2 分钟）按场景覆写更紧的 total 预算，常量位于 `ai-provider-options.mjs`。仅首个实质事件前的 idle 超时可透明重建上游流，最多重试 2 次；已有实质内容、用户中止或总时长超时均直接失败且不重建。显式 `idleTimeoutMs` / 兼容 `deadlineMs` 仍同时覆盖首事件与后续 idle 两档，但不改变“已有内容后不重试”的规则；超时会中止 Provider signal。
- Git 提交信息 AI 生成同样接收 `modelRef` 并通过统一 resolver；客户端提交的完整模型仅作兼容识别，不能覆盖 Provider Base URL。
- 默认工作目录：全局会话（无 `projectId`）会合成默认 workspace 上下文（`defaultGlobalWorkspaceContext`，根目录 `~/.quickforge/workspace`，合成 project id 为 `default`），使「对话」与「项目」享有相同的文件工具（读/写/编辑/grep/命令）、工作区面板、终端和 Git 能力；文件操作受该目录沙箱约束，默认权限下读类工具放行、写入/命令/MCP/Plugin 等可能影响系统的工具走审批，完全访问权限则在既有沙箱与敏感文件限制内自动执行；`projectContextFromId` 找不到项目时同样回落到该默认 workspace。`@` 文件引用是更窄的项目会话契约，不支持合成默认 workspace/global 会话
- 工作区敏感路径保护：默认（`allowSensitive` 未开启）按大小写不敏感规则拦截 `.git`、`.env*`、密钥/证书、token、credentials/secrets 等；完成 realpath 与 workspace 边界检查后还会对真实目标再检查一次，防止内部符号链接伪装指向敏感文件。显式 `allowSensitive:true` 的既有 Workspace Inspector search/children/Reader 行为保持不变
- 消息运行（`runPrompt`）：执行 AI 对话，管理消息历史。可选 `contextReferences` 仅接受最多 8 个项目文件引用；`server/context-references.mjs` 以已恢复 session 的 `projectId/projectContext.workspaceRoot` 为权威，校验 POSIX 项目相对路径、普通文件、非敏感、realpath 不逃逸并去重，绝不读取正文。canonical `{type:'file',projectId,path,name}` 覆盖客户端伪造 details 后持久化到用户消息；本轮 transient prompt 只列相对路径并要求相关时用 `read_file` 精确读取。顶层 `selectedCapabilities` 同样不信任消息 details：`server/selected-capabilities.mjs` 仅接收合法对象/字符串，裁剪长度、按 `type+pluginName+name` 去重、保持顺序且最多 4 项，以请求体 canonical 结果覆盖实际 user message `details.selectedCapabilities`（快照只持久化 type/pluginName/name/label；空数组删除伪造或陈旧字段，保留 contextReferences 等其他 details），并由同一规范化结果生成可含 description 的本轮 capability prompt；details 经 `message-converters.mjs` 在 LLM 转换时统一剥离，用户正文、标题和复制逻辑不混入插件标签。两类本轮提示可共存且 finally 清理。retry/continue 从对应最后 user message details 读取并重新规范化 selectedCapabilities、重新校验 contextReferences，再重建两类提示后生成，因此复用原插件与文件；失效文件在改写历史前失败。重试有两种模式：默认（请求体无 `message`）截断最后 user message 之后的内容原地重生成；当该轮已产生 `toolResult` 时客户端改传 `POST /continue { message }` 走追加模式——保留整段历史（含已完成的工具调用与 `toolResult`），把这条「继续」消息经同一套 canonical details 覆盖后追加到末尾再续跑，避免模型丢失已执行的工具副作用而重复改文件或重跑命令；追加消息只采用客户端的 role/content/timestamp 与 attachments，`quickforgeClientMessageId` 由服务端新铸，因此不会复用上一轮的幂等键。**按位置重试（2026-11-29）**：请求体可带可选 `fromSeq`（会话绝对 seq，`continueSession(…, { fromSeq })`），截断点改为「`≤ fromSeq` 的最近一条 user message」而不是最后一条——客户端重试历史里的某一轮时用它；`fromSeq` 落在回答行上会往前找到本轮开头的用户消息（与回滚的锚点解析同义），越界 / 非法时退回默认行为。Shared 非空文件引用明确拒绝；共享输出仍剥离 `details.contextReferences`，但明确保留 `selectedCapabilities` 供分享页显示历史插件标签
- turnId 生命周期（per-turn-artifact-cards）：`runPrompt` 与 `continueSession` 重试均生成独立 `randomUUID` 轮标识（同一归因规则：重试 run 是自己的一轮，前端把它与原 run 的 turnId 归为同一轮集合），记入模块级 `sessionTurnIds` Map（导出 `currentSessionTurnId(sessionId)`，无轮为 `null`）；toolContext 每会话构建一次，其 `turnId` 必须以 `Object.defineProperty` 访问器注入（`attachTurnIdGetter`）才能跟随每轮变化——用对象展开 `...{ get turnId(){} }` 会立即求值并固化成构建时的静态值（主 Agent 路径恒为 null 的历史 bug），该访问器把 turnId 暴露给 write/edit 备份版本记录与 toolResult `details.turnId`；`agent_end` / catch / finally 清除。一轮 = 一组 turnId（原 run + 重试 run），轮级回滚按集合归因。合成路径（`textResponse`、`/summary`、`/compact` 等非主 run 消息）不生成 turnId；`agent-subagent-runner.mjs` 中 subagent 写盘归因父会话时透传父轮 turnId（`getTurnId: () => currentSessionTurnId(parentSession.sessionId)`）。
- SSE 事件流管理：向连接的客户端广播 Agent 事件；session/global 两类 SSE 的 keepalive/event 写失败与 request/response socket error 均记录结构化 WARN（仅 stream scope、sessionId、failure type、error name，不记录 event payload）；连接级幂等守卫确保同一连接故障只 WARN 一次、cleanup/release/end 只执行一次，正常 close 只 cleanup、不记录 failure，不改变 SSE 帧协议；`message_update` 走 50ms trailing 合并（`SSE_MESSAGE_UPDATE_THROTTLE_MS`，任何非 message_update 事件到达前先 flush pending 以保证顺序，cleanup 时 dispose），`res.writableLength` 超 4MB（`SSE_BACKPRESSURE_BYTES`）时丢弃可丢弃帧（`message_update`/`tool_execution_update`/keepalive ping），终态帧永不丢弃、不 await drain
- 后台任务运行（`runTask` / `abortTask`）
- Agent 恢复（`restoreAgent`）：从持久化状态恢复会话；Web 冷加载通过 `POST /api/agents/:sessionId/restore` 在一次请求中恢复并返回权威快照，`GET state` 仅在内存会话不存在时回落恢复，避免重复读取完整 Session。恢复关键路径不等待 MCP 连接/重连：restore 以 `mcpToolsMode:'cached'` 立即用当前连接快照（仅已连接 server）生成 MCP 工具（无连接时为空），同时 fire-and-forget 后台刷新（含 disconnected 重连）；工具集变化经 `subscribeMcpToolsetChanged` 订阅触发 `refreshAllSessionTools()` 重建活跃会话工具并广播 `state` 事件，新会话创建、subagent、`/api/tools` 与 `callMcpTool` 保持 await 语义
- **只读会话视图**（`GET /api/sessions/:sessionId/view?tail=N`）：为「打开历史会话」提供不重建 Agent 运行时的读取通道。**内存命中与冷会话都返回尾部窗口**（默认 200 条）：活跃会话复用 `getSessionState` 以保留待审批/流式/上下文用量/`tools` 等运行时字段，但裁剪消息——直返完整列表会让 1279 条会话产生 9.5MB/1946ms 响应、首屏 3202ms，裁剪后 592KB/7ms；冷会话走 `readSessionStateTail` 从 SQLite 只取末 N 条与总数，**绝不调用 `restoreAgent`**——后者会重建 system prompt、扫描 skills、构建工具集、解析模型、连接 MCP，与「显示一段历史」这个目标无关。响应形状与 `getSessionState` 对齐（可空字段用 `null` 以在 JSON 序列化后保持形状稳定）；只在窗口被截断时下发 `messagesSummary = { count }`；不返回 `systemPrompt`（体量大且不参与历史渲染）。前端 `ServerAgent.loadView` 消费，任何失败都回退完整 `restore`；首帧上屏后在后台 `GET /state` 校准并 `hydrateFullHistory()` 补齐全量（增量对账只往后拉、不补前缀，缺这一步用户看不到窗口之前的历史；补齐前捕获阅读锚点以免视口跳变）。实测首屏 `click → first-paint` 3202ms → 608ms。设计与交互契约见 [会话打开快路径](../../architecture/session-open-fast-path.zh-CN.md)
- 模型配置即时刷新（`refreshAllSessionModels`）：`custom-providers` 存储（模型定义、Max Tokens 等）经 storage 路由（PUT/DELETE key、DELETE 整 store）或备份恢复变更后，遍历内存活跃会话重新解析 model 绑定（跳过 streaming 中会话——由下一次 `runPrompt` 的 `refreshSessionModelBinding` 刷新），仅当 `session.model` 实际变化时 emit `state` 事件推送前端；模型被删除导致的解析失败只记日志并保留最后绑定，由下一条消息复现原报错。前端 `ServerAgent` 复用既有 `case 'state'` 更新 `state.model`，`useAgentManager` 同步 `activeModelRef` 并 bump `chatPanelRevision` 触发重渲染。
- Subagent 工具：`run_subagent` 在父会话内创建短生命周期临时 Agent；运行条件是父会话已解析出有效 `projectContext.workspaceRoot`，因此项目对话和合成默认 workspace 的全局对话都可使用，不再要求必须存在真实 `projectId`。可调用启用的 Agent Profile。内置 `explore` 是只读仓库调研的首选，用于文件发现、源码搜索、调用链追踪、测试/文档/wiki 发现和影响面分析，可执行安全的检查/诊断命令但不能修改文件；内置 `general` 适合有边界的复杂多步骤实现或更广泛独立任务，可使用完整内置工作区工具但不含 MCP/Skills。自定义 Agent Profile 也可通过白名单工具执行。`run_subagent` 还支持 AI 按需传入一次性 `temporary` profile spec；服务端会校验名称、工具、`capabilityPolicy` 和模型引用，将该临时 subagent 写入 `~/.quickforge/cache/global/tmp/agents/<session>/<run>/*.md` 后再执行，并在结果 details 中返回 `profilePath`、`source`、`lifecycle`、`capabilityPolicy` 和实际模型信息。子 Agent 不作为普通会话持久化，默认不能递归调用 `run_subagent`。父会话会在内存中保留正在执行的工具快照，`getSessionState()` / SSE 初始 state 会将尚未进入权威消息历史的 `run_subagent` partial trace 和 `pendingToolCalls` 返回给刷新后的页面；运行期 trace 更新（150ms 节流）的 `details.messages` 只携带最近 50 条（`SUBAGENT_TRACE_MESSAGES_LIMIT`）并附 `messagesTotal` 总条数，终态 `toolResult` 的 `details.messages` 保持全量；该快照不写入持久化会话，也不进入 LLM 上下文，最终权威 `toolResult` 出现后自动去重清理。执行链将 `run_subagent` 的 `toolCallId` 透传至 Subagent runtime；profile/task/workspace/model 等前置校验通过后立即生成子 session ID 并记录 `started`，后续模型解析、工具创建、system prompt、Agent 构造或 prompt 任一失败均由终态守卫只记录一个 `failed`，同时保留 `timeout_triggered`、`parent_aborted`、`settled_after_abort`、`completed` 既有语义和不重复终态日志。字段仅包含 timeout/duration/toolCalls、abort 后等待与 outcome 等元数据，不记录 task/context/messages/system prompt/工具正文/profilePath/完整错误正文。Subagent 内部 AI stream retry/timeout 使用仅内部白名单日志上下文关联同一组 ID，该字段在进入 Provider 前删除。Subagent 运行时长默认与硬上限均为 2 小时（`SUBAGENT_DEFAULT_TIMEOUT_MS` / `SUBAGENT_MAX_TIMEOUT_MS`；内置 explore/general、自定义与文件 profile 的默认 `max-runtime-ms` 同步上调，旧安装的内置 markdown 由启动物化按全内容比对自动重写）。超时错误正文在既有首句后追加进度摘要（工具调用数、被中断时仍在执行的工具、最后一条 assistant 文本压缩空白并截断 600 字符），使父模型在 `details` 不进入 LLM 上下文的前提下也能了解部分成果；同时父 Agent 的 `afterToolCall` 会把抛错前暂存的 `quickforgeSubagentDetails`（与成功终态同构：`timedOut:true`、全量 `messages`、`toolCalls`、`pendingToolCalls` 等，按 toolCallId 暂存并即取即删，遗留条目按 TTL 兜底清理）注入错误 `toolResult.details` 持久化，刷新/恢复会话后 Inspector 仍可见完整过程，前端按 `details.timedOut` 判定错误态；父运行中止（`aborted with parent run`）复用同一机制：正文追加 `Progress before abort:` 同构摘要，details 以 `aborted:true` 标记注入（前端 `details.aborted → error` 判定同样为既有逻辑）；其余运行期失败（如 subagent 内部模型流错误）由内层 catch 统一附带同构 details（不带终止标记、错误正文保持上游原文以维持前端 stripTerminalErrorFromTrace 的去重匹配），因此任何错误 toolResult details 均携带可恢复的过程信息
- Agent Profile 执行：`createAgent` 支持传入 `agentProfile`，在默认系统提示词后追加 profile 系统提示词，并按 `allowedTools` 限制可用工具（workspace 工具加两个只读笔记工具 `list_memory_notes` / `read_memory_note`；笔记写/移工具不在白名单内，见 [记忆体系](../../architecture/memory-system.zh-CN.md)）；定时任务可绑定 profile 执行。自定义 Profile 可将模型和思考等级设为继承或固定值；运行时先解析最终模型，再解析思考等级，非推理模型统一降级为 `off`。内置 Profile 的定义保持只读，模型、思考等级和 `allowMcpTools` / `allowAgentSkills` 可通过 `agent-profile-overrides` 覆盖，关闭项会清除对应覆盖字段。
- 工具管理：基于 Skills 和 Agent 权限模式动态构建工具列表；`generate_image` 工具及其服务端实现已整体移除（历史会话图片文件与会话资产只读路由仍保留）。会话在创建时快照 skills 选择（`session.globalSkillNames` / `projectSkillNames`，供工具枚举、`<available_skills>` 目录与 subagent 继承保持同一视图），但快照不再终身有效——每个轮界（`runPrompt`、`continueSession` 重试、v2 与 Legacy goal 轮）都经 `refreshSessionRuntime` 与当前配置对账，设置页开关 skills 后下一轮即可用（详见 skills.mjs 小节）。默认权限下安全读取工具自动通过，写入、命令、MCP/Plugin 等可能改变状态、产生费用或影响外部系统的工具需要审批；完全访问权限等同开发者授权，在 workspace 沙箱和命令级限制内跳过审批；`/init` 当前轮允许调研仓库、运行必要的只读命令、调用 subagent 并写入根目录 `AGENTS.md`，但仍受正常审批、工作区沙箱和敏感文件保护约束；`/plan` 当前轮使用只读白名单，仅允许读取/搜索（含 `list_memory_notes` / `read_memory_note` 两个只读笔记工具）、Skill 加载和继承同样只读边界的 subagent 辅助调研，阻止写文件、编辑文件、运行命令以及未声明为允许的 MCP/Plugin/未知工具；Shift+Tab 计划模式通过结构化 command 元数据复用同一套 `/plan` 解析、prompt 和权限，并在 retry/continue 时恢复该权限；`/review` 当前轮允许读取和运行检查命令，但阻止编辑文件和 subagent 执行，用于提交前自检；`/commit [message]` 使用同样的无编辑/无 subagent 权限，只允许命令执行以验证、显式暂存当前任务文件并最多创建一个本地 commit，禁止 push/tag/release。
- 对话压缩（`compactConversation`）：手动 `/summary` 会创建总结后的新会话并保留原会话，执行期间同样发布 `compactionNotice`（`phase: 'summarizing'` + `source: 'summary'`，前端显示「正在总结交接上下文」而不是压缩文案）；手动 `/compact` 与自动上下文压缩保持一致，会在当前会话内生成/更新滚动摘要，只影响 Agent loop 输入，完整历史仍保留用于 UI 展示和持久化。自动上下文压缩会在模型请求前按配置阈值触发同一套当前会话内压缩，并在 state 里投影 `compactionNotice`（`summarizing`，空闲为 `null`），使压缩过程对前端可见；自动压缩不问用户（完整历史仍在 messages 与 UI 中，压缩只缩短发给模型的上下文），因此没有审批阶段与超时；自动与手动路径共用同一压缩点语义：摘要插在压缩发生那一刻的消息数组末尾（见下文「压缩点锚定」）。
- 上下文统计：`contextUsage` 由 `estimateSessionContextUsage()` 计算；上下文按「从最后一条压缩摘要消息开始切片」计算（方案 B：摘要本身是 messages 里的一条消息），因此统计口径是压缩后的模型实际上下文，而不是完整可见聊天历史。底层 token 估算由 `context-usage.mjs` 自己实现（`estimateTextTokens()` / `estimateMessageTokens()`，不再调用 `pi-agent-core` 的 `chars / 4` 启发式）：中日韩文字按 0.6 token/字（`CJK_TOKEN_RATIO`）、其余按 3.5 字符/token（`OTHER_CHARS_PER_TOKEN`）、toolCall 的 name 与 arguments 分别计入、图片按 1200 token 折算——`chars / 4` 对英文散文成立，但对中文低估一半以上（主流词表 1 token ≈ 1.5 个汉字，cl100k 更是 1 汉字 1 token），对代码 / JSON / 命令输出也低估两成（真实会话实测 560 条、475k 字符、CJK 8%，o200k 与 DeepSeek 都是约 2.9 字符/token：标点、引号、缩进、驼峰每个只占 1~2 字符却是独立 token）。按字符类别分别折算后，同一会话相对 provider 实报：chars/4 −23%、CJK 0.6 + 4 字符 −15%、**CJK 0.6 + 3.5 字符 −6%**；纯英文散文会高估约五成，只影响更早触发压缩，不漏判。provider usage 与 `contextWindow` 来自 `@earendil-works/pi-ai` 的 assistant `usage` 和 model 元数据；上下文用量由「最近一次提供商上报的 usage 总量 + 其后新增消息的本地估算」构成（`lastProviderUsageBaseline()`；usage 总量取 `totalTokens`，缺失时退化为 input + output + cacheRead + cacheWrite，因此**包含上一条回复的输出与缓存 token**），`percent = inputTokens / contextWindow`；真实请求的 max_tokens 由 pi-ai `clampMaxTokensToContext` 按窗口收缩，统计侧不再额外预留未来输出 token；压缩完成后会忽略保留尾部中仍代表压缩前完整上下文的旧 provider usage（`withoutStaleProviderUsage` + `minimumProviderUsageIndex`），此时的占用退回对「摘要 + 新消息」的本地估算，而不是停在压缩前的量级。`inputTokenSource` 三态：有有效 provider 基线时为 `'provider'`（基线 + 其后新增消息的本地估算）；没有任何有效基线（首轮请求前、服务商不返回 usage、或基线早于压缩点被忽略）时为 `'estimated'`，`inputTokens = systemPromptTokens + toolsTokens + messagesTokens`，前端按有效值显示并在悬浮说明里标注「本地估算」；只有空会话（没有任何可估算内容）才返回 `'unavailable'`，`inputTokens` 与 `percent` 为 0。`breakdown` 的 `systemPromptTokens` / `toolsTokens` / `messagesTokens` / `skillsTokens` / `mcpTokens` 拆分项供悬浮说明里的「本地估算明细（仅供参考）」展示。估算只对调用方传入的切片后消息做（`maybeAutoCompactSession` / `estimateSessionContextUsage` 都传 `buildAutoCompactLoopMessages` 的结果），`ae5be252` 修的「压缩后旧历史被全量重算导致虚高」不会回潮。自动压缩阈值判断按同一个 `inputTokens`（provider 或估算同口径；provider 时含上一条回复的输出与缓存 token），通过百分比配置转换为 reserve tokens 后复用 `pi-agent-core.shouldCompact()`；只有占用为 0（空会话）才返回 `unknown_usage` 不触发，估算值同样参与判定——没有 usage 的服务商也需要自动压缩。压缩后估算值正常回落（摘要 + 保留尾部），即使摘要很长仍超阈值，`hasNewMessagesSinceCompaction` 也会以 `not_enough_new_messages` 拒绝二次压缩。返回值只包含 `inputTokens`、`inputTokenSource`、`contextWindow`、`percent` 与 `breakdown`，不再返回 `totalTokens` / `knownInputTokens` / `providerContextTokens` / `estimatedInputTokens` 这些与 `inputTokens` 同义的兼容别名，也不再有只写不读的 `breakdown.lastUsageIndex` / `breakdown.localEstimatedContextTokens`；`breakdown` 提供 `systemPromptTokens`、`toolsTokens`、`messagesTokens`、`providerUsageTokens`、`trailingTokens`，以及 `isCompacted`、`originalMessageCount` 和 `effectiveMessageCount`；此外 `breakdown.skillsTokens` 仅在 `activate_skill` definition 的名称枚举证明会话存在已启用 Skills 时，从系统提示词中选择包含全部启用名称的最后一个系统生成 `<available_skills>` catalog（固定介绍结构，且包含全部启用名称），并归集 Skills 工具定义及其已关联调用/结果，项目或用户指令中的同名伪标签不会计入；`breakdown.mcpTokens` 仅归集 `tool.mcp` 为非数组对象且 `serverName` / `toolName` 为非空字符串，或名称按 `mcp/tool-name.mjs` 的真实 server 规范与 tool sanitize/encode 规则严格重建后与原字符串完全相同的 MCP definition，再统计对应 assistant toolCall/result。result 有非空 `toolCallId` 时只按已识别 MCP call ID 关联（不匹配即拒绝，不再降级到名称）；ID 缺失或空时才允许按已识别 canonical MCP `toolName` 关联；ID/name 都缺失时才以真实 `details: { mcp: true, server, tool }` 完整结构回退。Skills/MCP 是跨前三类的来源归因字段，不参与 `inputTokens`、`percent` 或系统提示词 / 工具定义 / 消息三项拆分的二次相加。
- 自定义命令处理
- 内部命令 `/skill` / `/agent`：`resolveCommandState` 在 `handleInternalCommand` 之前拦截（两者需要会话上下文）。`/skill` 校验名称属于会话已启用技能（与 `activate_skill` 工具同一来源：`loadSkillToolContext` 的全局 + 项目已选技能，含插件技能，项目覆盖全局同名），任务可省略（提示词让模型激活技能后询问用户）；`/agent` 要求名称和任务都存在，名称按会话 workspaceRoot 解析为已启用 subagent 的 Agent Profile（含项目级 `.claude/agents`、`.quickforge/agents`）。校验失败以文本消息返回用法与可用列表（已启用技能 / 可用 subagent）；通过则注入对应 commandPrompt 且不附加 permissions（保持会话默认权限）。内部命令优先于同名自定义命令
- 工具权限检查
- 会话活动跟踪（`touchSession`）
- Agent 销毁和资源清理

### run_workflow 编排（agent-workflow-runner.mjs / agent-workflow-worker.mjs / agent-workflow-tools.mjs）

**用途**: 主会话用一段模型编写的 JavaScript 脚本编排多个 Subagent 与工作区工具。`run_workflow` 只负责编排、预算与可观察性，不新增第二套 Agent/工具执行器；`agent()` 回到 `run_subagent` 的生命周期，`tool()` 复用主 Agent 的工具定义与审批。完整契约见 [工作流编排架构](../../architecture/workflow-orchestration.zh-CN.md)。

- **工具定义与包装**：`server/tools/definitions.mjs` 的 `workflowTool` 定义 `script` / `args` / `options`，标记 `executionMode: 'sequential'`。它没有 `tools/index.mjs` handler，由 `agent-manager.mjs` 的 `wrapWorkflowToolDefinition` 绑定会话后调用 `runWorkflow()`；失败时 Error 携带 `quickforgeWorkflowDetails`，包装层按 toolCallId 暂存，`afterToolCall` 再注入错误 `toolResult.details`，因此失败前的 phases/agents/logs 仍可持久化与展示。
- **worker 生命周期**：`runWorkflow()` 先校验 workspace/model/script/args/options，再用 `new Worker(new URL('./agent-workflow-worker.mjs', import.meta.url), { workerData: { script, args } })` 创建 worker；监听 `message` / `error` / `exit`。任一终态都会清定时器、终止 worker 并移除监听；`error` 或非预期 `exit` 按 `WORKFLOW_FAILED` 失败。
- **vm context 与 guest bridge**：worker 把脚本包装为 `(async () => { ... })()` 后用 `vm.Script` 在独立 context 中执行。hooks 由 bridge 在 guest 内创建；`args` 以 JSON 字符串进入并在 guest 内解析、深冻结；唯一 host 函数 `__hostCall` 为 null-prototype 且在用户脚本编译前删除，host 回复只以 JSON 字符串经 guest pump 投递，因此 host 对象不进入脚本作用域（测试覆盖 `agent.constructor` / `args.constructor` 等逃逸均为 blocked）。`console` 为 `undefined`，`codeGeneration.strings/wasm` 关闭，同步执行段限时 10 秒，worker 设 `resourceLimits`。没有 `process`、`require`、`fetch`、定时器等 Node globals；文件、网络、命令等副作用只能由 Agent 的工具完成。该隔离不是 OS 级安全沙箱，审批仍是信任边界。
- **worker 协议**：worker → 主进程为 `{type:'agent',requestId,prompt,options}` / `{type:'tool',requestId,name,args,options}` / `{type:'phase',title,at}` / `{type:'log',message,phase,at}` / `{type:'done',result}` / `{type:'error',error}`；主进程 → worker 为 `{type:'agent-result',requestId,ok,hasValue?,value?,text?,content?,error?}`。`hasValue:true` 表示返回的是 JSON Schema 校验后的对象，否则为文本；`ok:false` 时脚本侧 `agent()`/`tool()` 解析为 `null`。**`phase` 与 `log` 没有 `requestId`**：guest 内校验失败时父进程因 `id` 为空而静默丢弃（`log` 超长会先在 guest 内截断到 2000 字符），所以超过 120 字符的 `phase()` 标题不会报错、但也不会出现在 `details.phases` 里，后续 `log()` 会被归到上一个阶段。
- **有界队列**：`runWorkflow()` 维护 `queue` 与 `activeSteps`，按 `maxAgents`（默认 24、上限 64）与 `maxTools`（默认 64、上限 128）分别登记 Agent/工具，按 `effectiveConcurrency` 出队：默认权限下**固定为 1**（前端只有单个 pending approval 槽位，避免并发审批互相覆盖），完全访问下使用 `concurrency`（默认 4、上限 8）。`effectiveConcurrency = hasFullAccess(parentSession) ? options.concurrency : 1`，且 `details.concurrency` 上报的是**生效值**（默认权限下恒为 1），不是调用方传入值——UI 上看不出「配了 4 被降级」。达到预算后新的 `agent()`/`tool()` 直接返回 `null`、**不登记 record**（`agentCount`/`toolCount` 不增长）并追加 error 日志；超出并发的步骤排队；单步状态为 `queued → running → done/error/aborted`，阶段由 `phase()`、步骤的 `phase` 选项或缺失时的当前阶段确定。
- **复用 subagent 生命周期**：`agent-subagent-runner.mjs` 的 `runWorkflowSubagent()` 按 `profile`（默认 `general`）解析已启用的 Agent Profile，允许按步覆盖 `label` / `model` / `maxRuntimeMs` / `maxToolCalls`，再调用 `executeSubagentRun()`。工具集、工具审批、模型解析、预算、超时、workspace 归因与错误 details 全部复用既有实现；工作流步骤传 `trace:false`、`workReport:false`：不把子步骤流进父聊天，也不把「Work done」报告回给编排脚本（脚本只拿最终文本或 schema 值）。点进 Subagent 详情仍走同一 Inspector：运行中 `onUpdate` 与完成/失败时 runner 都从 details（或错误携带的 `quickforgeSubagentDetails`）提取 trace，连同工具名/标签、allowedTools、model/thinkingLevel、pendingToolCalls 写入 `details.agents[].subagentRun`。**trace 不裁剪**（messages/tools 全量透传，与直接 `run_subagent` 一致）；唯一的结构性控制是运行中帧只携带 running/queued 的 Agent trace（上限为 `concurrency`），已结束 Agent 打 `subagentRunDeferred` 由前端复用上一次可见快照，终态帧一次性带全部 Agent 的全量 trace。Subagent/Profile 会话构建工具时显式 `includeWorkflowTool:false`，不能递归 `run_workflow`。
- **复用主 Agent 工具集**：`agent-workflow-tools.mjs` 的 `runWorkflowTool()` 在**首次 `tool()` 调用时**懒调用 `createServerTools()` 构建当前会话工具集并在整条 workflow 内缓存复用（排除 `run_subagent` / `run_workflow` / `ask_user` / `todo_write` / `manage_global_memory` / `goal_report`；构建失败会清空缓存以便下次重试，但运行期新连上的 MCP server 不会出现在本次 workflow 里），通过 `wrapToolDefinition` 的 execute 复用参数校验、命令权限与会话 workspace 沙箱；默认权限下按 `safeReadTools`/Skill 免审批、其余工具用 `createApprovalPromise`（source `workflow-tool`，监听步骤 signal），写入仍归因父会话当前 turn。`run_command run_in_background` 在工作流内被拒绝；工具失败把该 `tool()` 解析为 `null` 并记录 error。
- **超时与 abort**：整体 `maxRuntimeMs`（默认 1 小时、上限 2 小时）到点置 `status:'error'`、`timedOut:true`、`errorCode:'WORKFLOW_TIMEOUT'`；父运行 signal 中止（含启动时已中止）置 `status:'aborted'`、`aborted:true`、`errorCode:'WORKFLOW_ABORTED'`。两条路径都会 abort 内部 controller、把排队中的 Agent/工具标为 `aborted`、把仍在运行的步骤标为 `aborted`、终止 worker 并 reject；在途步骤通过 `AbortSignal.any([controller.signal, parentSignal])` 收到中止，终态 details 不会留下 `running` 状态。
- **失败与孤儿步骤**：单步失败只把该 `agent()`/`tool()` 解析为 `null` 并记 error 日志，工作流仍可 `done`，由脚本决定是否致命；脚本语法错误、运行时异常、结果不可 JSON 序列化或超过 1MB、worker 崩溃都让整条工作流以 `WORKFLOW_FAILED` 失败。脚本 `return` 后 runner 立即 abort 未 `await` 的孤儿步骤、把它们标记为 `aborted` 并终止 worker，不等待其收尾。中止文本按步骤位置区分：队列中的 Agent 为 `Workflow stopped before this agent started.`、队列中的工具为 `Workflow stopped before this tool call started.`、运行中的步骤为 `Workflow stopped while this step was running.`（超时/父中止）或 `Workflow completed before this step settled.`（脚本已 return）。`markRunningStepsStopped` 是**同步**标记，因为 `controller.abort()` 之后在途步骤是异步 settle 的；若等它们收尾，终态帧与持久化 details 会永久留下 `running`。
- **`schema` 只做后置校验**：`agent({ schema })` 的 JSON Schema **不会下发给子 Agent**——runner 调 `runAgent()` 时只传 `prompt/profile/label/context/expectedOutput/workflowLabel/maxRuntimeMs/maxToolCalls/model`；`runWorkflowSubagent()` 里的 `schemaHint`（把 schema 拼进 `expectedOutput`）依赖 `params.schema`，而该字段不会从 workflow 路径传入。所以工作流里的 `schema` 是纯事后断言：模型看不到契约，写散文时更容易解析失败而返回 `null`。需要前置约束时请把 schema 同时写进 `expectedOutput`。
- **审批与限制**：默认权限下 `beforeToolCall` 在 worker 启动前对 `run_workflow` 审批一次，参数为**完整脚本**（≤20KB）、`args` 与 `options`，风险说明明确“以服务进程权限运行本地 JavaScript”；拒绝或 5 分钟审批超时不启动 worker。完全访问模式跳过这次审批，但每个 Agent 与 `tool()` 的调用仍走各自的审批策略（`tool()` source 为 `workflow-tool`，审批卡显示 Workflow 徽标与实际工具风险）。`/plan` 白名单、Goal planning 白名单和 `allowSubagents:false` 的命令权限都会拒绝 `run_workflow`。脚本上限 20,000 字符、`args` JSON 上限 20,000 字符；单 Agent prompt/context 各 100,000 字符、expectedOutput 10,000 字符、schema JSON 20,000 字符；`parallel` 最多 256 个 thunk、`pipeline` 最多 256 个 item；工作流结果 1MB JSON；`vm` 同步段 10 秒、bridge 初始化 5 秒；worker `resourceLimits` 为 256MB/64MB。**结果一律不截断**——脚本返回什么，模型与 Inspector 就收到什么，工具参数以结构化 `args` 透传、Agent/工具/工作流的结果预览都是完整文本，日志最多 200 条，**details 无总量预算**（不按体积裁剪，与主 Agent 一致）；超长结果由上下文压缩（`server/auto-compaction.mjs`）兜底。进度经 200ms 节流写入 `details`。workflow 步骤的 pending 审批同时监听步骤 signal，超时/中止会立即 reject，不等到 5 分钟审批超时。

details 形状（`workflow:true` / `runId` / `status` / `startedAt` / `durationMs` / 预算（`maxAgents`/`maxTools`/`concurrency`(生效值)/`maxRuntimeMs`）/ `agentCount` / `failedAgentCount` / `toolCount` / `failedToolCount` / `phases` / `agents`（含 `seq`、`promptPreview`、`context`/`expectedOutput`、全量 `subagentRun` 或 `subagentRunDeferred`）/ `tools`（含 `seq`、结构化 `args`）/ `logs` / `resultPreview` / `error` / `timedOut` / `aborted`）与前端消费契约见 [前端共享库](../src/lib/README.md#workflow-run-detailts)。details 不按体积裁剪；日志只有条数上限 200 条。单 Agent trace 全量透传，运行中帧只携带 running/queued 的 Agent trace，其余打 `subagentRunDeferred`，终态帧一次性带全部全量 trace。

### Goal v2（默认，server/goal/*）

**用途**: 以 DSH 完全相同的方式重做 QuickForge Goal——持久状态原语 + 自动续行。没有规划阶段、没有证据门禁、没有防空转检测、没有结算屏障。

- **Round Driver（DSH 对标）**：每轮都是执行轮（objective + round number），没有规划轮。轮次正常结束 → 检查 complete/blocked → 如果是则停止，否则直接调度下一轮。错误 → disarm（不 block、不重试）。轮次上限 → block `round_limit`。没有 `goalRunSettling`、没有 settlement 屏障、没有 no_progress/repeated_failures 检测。
- **模型工具**：v2 会话始终注入 `get_goal` / `create_goal` / `update_goal`，并且**不注入 `goal_report`**：v2 没有规划轮，`goal_report` 的「先提交 plan」前置条件永远无法满足，注入它只会让模型把完成上报成一次被拒的调用，而 driver 继续排下一轮。`update_goal complete` 在执行轮内直接生效（无证据检查）。`update_goal blocked` 允许执行轮或直接人类轮次。`create_goal` 可从直接人类轮次推断创建。`goal_report` 只对 legacy（v1）会话注入。
- **Round 提示词**：DSH 式 `<goal_round>` — objective + round number + 继续工作指令。不含 criteria/evidence 引导。
- **命令**：`/goal <objective>` 创建目标后返回文本响应（不产生规划模型轮次）；driver 通过 setImmediate 启动第一轮执行。
- **事件与 CAS**：`server/goal/store.mjs` 把每次变更追加为 `goal/change` 事件（v1，完整快照），`clear` 写 tombstone；加载时严格校验 revision 连续、phase 转换与轮次连续，失败 fail-closed。`server/goal/service.mjs` 是唯一写入口，按 session 串行，所有动作都要求 `{id, revision}`；`admitRound` 只在 active + armed 时推进 `roundsStarted`。
- **Round Driver**：`server/goal/runner.mjs` 在 agent idle、无 pending 工具/审批/ask、flush 成功后调度下一轮。运行结束先持久化，再按「complete/blocked → 停」「用户中止 → pause」「错误 → disarm」「否则正常结束 → 排下一轮；轮次用尽 → block `round_limit`」结算；**轮次间隙**（agent 已 idle、没有活跃 run 可结算，比如两轮之间或下一轮仍在准入中）按停止同样生效：清掉待续跑标记后直接 pause，语义与一轮结算一致，不静默丢弃；没有规划轮，也没有 pending completion / verification blocker / no-progress 这几条结算分支。排下一轮前先等 agent 回到 idle（最多 15 秒）；等不到就不派发、也不再重排，而是直接 disarm（与错误分支同一处置），把恢复交给用户 resume——否则会留下「active 且 armed、既没有 run 也没有待续跑标记」的死链，那种状态连 resume 都会被拒（`service.resume` 只接受 disarmed）。per-session 只保留一个活跃 goal。重启/fork 后 phase 保持 active、activation 置 disarmed，不自动重放。goal 轮直接调 `agent.prompt`（不走 `runPrompt`），因此每轮 prompt 前经注入的 `refreshRuntime` 做与普通轮相同的轮界对账（模型/记忆/skills），goal 运行中改设置下一轮即生效；`goal/engine.mjs` 的 `configureGoalRunner` 把该注入同时下发给 v2 与 Legacy 两套 runnerDeps。
- **模型工具注入点**：goal 工具统一在会话注册之后由 `agent-manager.mjs` 的 `appendGoalTools()` 装配（`createServerTools` 不再接收 goal 相关参数），因此引擎判定永远基于已注册的真实会话；`goal_report` 由 `createGoalReportTool()` 在 v2 返回 `null`。
- **模型工具**：v2 会话（即使尚无当前 goal）始终注入 `get_goal` / `create_goal` / `update_goal`，**不注入 `goal_report`**。`create_goal` 可从直接人类轮次推断（DSH 行为），创建后等待本轮 idle 再启动执行；`update_goal` 的 edit/pause/resume 需要直接人类轮次，`blocked`/`complete` 允许直接人类轮次或当前 goal 执行轮；`update_goal complete` 立即写入 complete（DSH 对标），是 v2 唯一的完成入口。权威判定在 `server/goal/authority.mjs`，不靠模型自述。
- **持久化与迁移**：`agent-persistence.mjs` 同时持久化 `goal` 投影、`goalEvents` 与 `goalEngine`。`createAgent` 遇到带 `phase` 的 goal 走 v2 投影（active 保留但 disarmed）；旧 13 状态快照按 `store.migrateLegacyGoal` 转换，`failed/cancelled` 转 tombstone。
- **命令与设置**：`/goal` 支持裸状态、`/goal <objective>`、`/goal edit <objective>`、`/goal pause`、`/goal resume`、`/goal clear`；动作命令不产生模型轮次。设置键 `goal-settings` 增加 `engine`（默认 `v2`，可切 `legacy`），`QUICKFORGE_GOAL_ENGINE` 可覆盖；测试默认 legacy 以保留历史契约，v2 专项测试显式 `goalEngine:'v2'`。
- **前端投影**：v2 goal 仍带 legacy `status`、`budget`、`usage`、`criteria` 字段供旧组件读取，同时提供 `phase`、`activation`、`runtime`、`plan`、`maxRounds`、`roundsStarted`、`blockerInfo`；`goal-control-strip.ts` 对 v2 显示 phase/轮次与目标行，Inspector/card 通过 `buildGoalCardViewModel` 复用。
- **相关回归**：`tests/server/goal-v2-{state,store,service,manager}.test.mjs`、`tests/frontend/goal-control-strip.test.ts`、`goal-card.test.ts`、`goal-settings.test.mjs`、`settings-normalizers.test.ts`；全量 `npm run test` 4672 passed / 2 skipped。

### Goal 预算追加与恢复

- `extend_resume` 仅接受 `{action:'extend_resume', goalId, expectedRevision}`；`goalId` 为非空字符串、`expectedRevision` 为正 safe integer，不接受客户端预算值或其他字段。仅此动作在会话 admission 锁内校验 goalId/revision CAS，旧请求返回 409 `GOAL_REVISION_CONFLICT`，不会重复追加；不可泛称所有 Goal 动作都有客户端 CAS。
- 仅静止、可恢复且预算已耗尽的目标可追加；只给耗尽轮次追加一轮满额配置预算（`server/goal-settings.mjs` 读 settings store 键 `goal-settings`，整数 clamp 1–100，缺省/读取失败回落 20），旧时间上限移除为 JSON `null`，不追加分钟。保留 goal 身份、累计 usage、计划/准则/证据。预算及恢复状态同次 persist 成功后才调度；加一次轮次仍不足则保持 paused，不调度。
- 额度足够后无 criteria → planning，有计划 → running 并记录 planConfirmed（当前含义为执行已获准，不再要求人工确认）。resume/extend_resume/revise 移除旧时间上限与 duration blocker；仅轮次耗尽阻止 resume/revise。awaiting_confirmation 兼容旧记录，允许显式 resume；恢复历史本身不自动运行、不修改终态事实。
- 新计划正常轮末且持久化成功后自动执行；工具返回到轮末仍按 planning goalRun 强制只读。异常、中止、取消、持久化失败不得启动执行。轮次 gate 与防空转/重复失败保护保留。
- 相关回归：`tests/server/agent-goal-state.test.mjs`、`agent-goal-runner.test.mjs`、`agent-goal-manager.test.mjs`、`tests/server/routes/agent.goal.test.mjs`。

### Legacy Goal 模式（agent-goal-state.mjs / agent-goal-runner.mjs，opt-in）

**用途**: 主聊天（QuickForge main chat）的 `/goal <目标>` 有界多轮执行。状态模型是纯函数（无 I/O、无会话/存储/SSE 依赖），runner 把它与既有会话/持久化/事件模块组合起来；`agent-manager.mjs` 只调用 runner 导出的 hook。runner 已按职责拆为 8 个 `goal-*.mjs` 单一职责模块（policy / session-state / waiters / budget / prompts / run-orchestration / actions / report-tools），`agent-goal-runner.mjs` 本身只保留 26 个导出名的 re-export 门面，行为零变化；共享可变状态（waiters 三容器、每会话锁、runnerDeps）各只有一份，分别唯一持有于 goal-waiters / goal-session-state / goal-run-orchestration（**范围仅指 legacy 自身**：v2 引擎的完成等待器在 `server/goal/runner.mjs` 内自成一套，`goalRunSettling` 守卫与终态判据都不同，两套不可互换，见两个文件头注释）。

- **可用范围**：QuickForge 主聊天与定时任务可用；ACP 会话（持久化 `source`）与共享会话（请求级 `source:'shared'`）仍拒绝。请求级来源只拒绝该次请求，不会永久关掉 owner 的 goal 能力。定时任务复用既有 `runPrompt`→Goal runner，不新增执行器。
- **流程**：`/goal` → 只读规划 → plan 内部 awaiting_confirmation 过渡 → 正常轮末与持久化屏障 → 自动 running → complete 可信证据检查及正常轮末持久化 → completed。定时任务通过 `waitForGoalCompletion` 复用 runner 的持久化终态屏障与 idle；仅 `completed` 才 schedule 成功，`paused`/`blocked`、预算耗尽与 awaiting 等继续视为 running 并保留 serial。关联聊天可 resume/cancel；静止后的 cancelled/failed 才使定时任务失败。当前 needs_review 报告落 blocked 并说明无法验证原因，不伪造 passed，不要求人工签字；历史 human evidence 与旧 accept API 保留。
- **预算与超时**：默认 20 轮（settings 键 `goal-settings` 可配置，设置·通用页「Goal 最大轮次」数值项写入，整数 clamp 1–100，读取失败回落 20；新建 goal 预算与追加额度同源），无累计时间限制（maxActiveDurationMs: null）；Goal 豁免普通 1h/Profile 墙钟超时，新 Goal 不创建 duration watchdog，累计用时继续记录。审批、轮次、工具超时不提升或取消；不使用 Infinity 或巨型 timer。恢复历史保持旧数值，显式 resume/extend_resume/revise 才移除旧时间上限。普通任务超时语义不变。
- **生命周期纪律**：每轮结束只有在运行真正结束且最终状态持久化成功后才调度下一轮（fail-closed：持久化失败则暂停为 `paused`/`blocker:'persist_failed'`）；`goalRun` 结算窗口用显式 barrier（`activePromptPromise`）与 abort generation 观测用户中止，避免 aborted 后仍继续。goal body 随会话 CAS 权威快照持久化，metadata 只存 `{id,status,updatedAt}` 投影；重启沿用 stale-run failed，Goal paused 不自动重放任何轮次。goal waiter 持有 idle eviction 保护，避免等待期间 Agent 被驱逐。
- **会话级准入**：同一会话同时最多一个活跃 goal；不同会话（含共享同一工作区的多个全局对话、两个 projectId 指向同一目录）互不阻塞、可并行执行，`/goal` 不再返回工作区冲突 409。start/confirm/resume/revise/extend_resume 经按 `sessionId` 串行的 admission 队列执行"锁内 re-check + 提交所有权"，同会话并发请求不会各自提交活跃 goal；锁内 re-check 后只允许一个成功，其余返回 `already has an active goal`。
- **用户动作**：`POST /api/agents/:sessionId/goal` 的 `confirm` / `pause` / `resume` / `cancel` / `revise`（需新 `objective`）/ `accept`（仅兼容旧 `needs_review`；当前 UI 不提供 confirm/accept，规划自动执行）。`pause` 在忙时先置 `pausing`；`cancel` 终止并持久化后拆除 run/watchdog（失败则保持活跃以便重试）；`resume` 只继续执行，从不隐式完成目标。
- **人审与证据**：`goal_report` 是会话专用工具，仅在会话有活跃 goal 时注入，不进入 `workspaceTools`/`GET /api/tools`，也没有 REST handler。证据只能引用真实成功工具结果的 `toolCallId`（`run_command` 还要求 exit code 0 且无中止/超时/信号；`read_file`/`grep_files` 只要求传输成功），控制面/委派/Skill/记忆类工具永不作为证据；工具成功只是证据来源，不等于目标的语义验证。`accept` 由用户 API 写入 `source:'human'` 证据与 `acceptedAt`/`humanAcceptedAt`，模型无法伪造；required 准则为 `failed` 时拒绝接受，需先 `resume` 修复。
- **与其他机制的关系**：规划轮只读（无写/命令/MCP/插件，子 Agent 仅只读）；报告 `complete` 后本轮剩余只允许只读检查；needs_review 转 blocked 后只允许 read_file/grep_files 与必要 ask_user，本轮不允许更多写入、命令、委派或 goal_report，问答或错误结束均不自动续跑；Profile 获准的 `goal_report` 不受 workspace 工具白名单过滤，但不扩展 workspace 能力。活跃 goal 期间普通 prompt/retry/steer/follow-up/消息回滚均被拒（`GOAL_ACTIVE`），终止后随下一条普通消息清除卡片；审批/ask/用户停止会驱动 goal 状态（`awaiting_approval`/`awaiting_input`/`paused`）。Goal 模式不会自动执行文件撤销或 git 提交/发布，这些仍由用户显式操作。

### acp/ — ACP Agent 适配层

**用途**: 通过 `@agentclientprotocol/sdk` 的 `AgentSideConnection` 将 QuickForge 暴露为 stdio ACP Agent。入口命令为 `quickforge acp` / `qf acp`，供支持 ACP 的 IDE/客户端启动并通信。

**核心文件**:
- `acp/server.mjs` — 创建 stdio ACP 连接，处理 `initialize`、`session/new`、`session/load`、`session/set_config_option`、`session/prompt`、`session/cancel`、`session/list`、`session/delete`、`session/close` 和 `document/didOpen` / `didChange` / `didSave` / `didClose` / `didFocus`，并把 QuickForge Agent 事件转换为 ACP `session/update`。

**行为约束**:
- ACP stdio：`quickforge acp` 在创建 Agent 前先完成 JSON storage 与 SQLite 基础库初始化，连接关闭或启动失败时在 `finally` 幂等关闭 SQLite；动态导入避免 public-api 先设置 dataDir 的时序被顶层 import 固化。
- stdout 保留给 ACP NDJSON 协议；日志走 QuickForge logger 的 stderr / 日志文件。
- 新会话会校验 ACP `cwd` 并记录 `additionalDirectories`；当 `cwd` 等于全局默认工作区时，会话保持 `global` scope，不会把该目录注册成项目；其他 `cwd` 会注册/激活 QuickForge 项目。额外目录会作为 ACP 上下文注入 prompt，但不会在当前实现中直接放宽 QuickForge workspace 工具的写入边界。项目路径匹配采用规范化 + 大小写不敏感比较（`sameProjectPath`），确保同一目录在 Windows 等大小写不敏感文件系统上始终命中同一已注册项目，而非被重复注册成新的 projectId。**比较两侧都会先解析符号链接**（`isDefaultWorkspaceCwd` / `cwdMatchesProjectPath`）：`cwd` 由 `assertSafeAcpCwd()` 返回 `fs.realpath` 的结果，而默认工作区与项目路径是按用户配置原样存的，macOS 上 `/var` 是 `/private/var` 的符号链接，只比字符串会把「本来就是默认工作区」的目录判成某个项目、或把已注册项目当成新目录再注册一次。
- `session/list` 会合并 QuickForge 持久化 `sessions-metadata` 与当前内存 active sessions；`session/load` 恢复会话后会通过 ACP `session/update` 回放历史 user/assistant 消息。
- ACP document 事件会维护当前打开/聚焦文档缓存，并在当前轮模型上下文中临时注入 `<acp_context>`，使“当前文件/打开文件”类请求能获得 IDE buffer 上下文；该内部上下文不会写入可见用户消息、持久化会话或历史回放。
- ACP prompt 启动失败、取消、删除或关闭会话时会统一移除 pending prompt、Agent EventEmitter 和 AbortSignal 监听器；同一会话的并发 prompt 会只拒绝后发请求，不中断已运行请求。
- 上下文用量映射：事件带 `contextUsage` 时转成 ACP `usage_update`，其中 `used` 取 `inputTokens`、`size` 取当前模型 `contextWindow`（ACP 的字段名不是 `inputTokens`/`contextWindow`，早期实现按错误的字段名判断导致该 update 从未推送过）；没有 provider 上报值（`inputTokens <= 0`）或窗口缺失时不推送，避免客户端把 `used: 0` 读成「上下文是空的」。
- `session/new` / `session/load` 会返回 ACP `configOptions` 模型和 Thinking Level 下拉选项，模型来源于统一 Model Catalog，包含当前允许的自定义模型；当前 ACP 会话已经使用的隐藏模型会保留在该会话的选项中，但不能由其他会话重新选择。客户端调用 `session/set_config_option` 后会通过统一 resolver 校验并切换当前 ACP 会话配置。切换到不支持 reasoning 的模型时会自动将 Thinking Level 置为 `off`。新建会话时初始 Thinking Level 与 Web UI 保持一致：读取「最近一次选择的思考等级」（`settings['active-thinking-level']`），非推理模型强制 `off`，从未记录过则回落推理模型 `high`（见 `resolveInitialThinkingLevel` 与 `src/lib/pi-chat.ts resolveNewSessionThinkingLevel`）。
- 工具审批事件会转成 ACP `session/request_permission`，客户端选择 allow/reject 后调用现有 `approveToolCall` / `rejectToolCall`。

### storage.mjs (199 行)

**用途**: 文件存储层。管理 JSON 文件的读写、存储布局迁移。

**存储位置**: `~/.quickforge/`

**目录结构**:
```
~/.quickforge/
├── config/                # 配置数据（按 store 拆分为多文件）
│   ├── config.json        # 仅元数据/迁移标记
│   ├── settings.json      # 应用设置
│   ├── mcp-servers.json   # MCP 服务配置
│   ├── providers.json     # 自定义服务商 + API 密钥
│   ├── plugins.json       # 插件配置
│   ├── agent-profile-overrides.json # 内置 Agent 的模型/思考等级覆盖
│   └── projects.json      # 项目注册表
├── storage/               # 会话数据和索引
│   └── conversations/
│       ├── global/{sessions,assets}/
│       └── projects/<projectId>/{sessions,assets}/
├── cache/                 # 缓存数据（含 cache/global/tmp/agents 临时 subagent Markdown）
├── agents/                # 用户 Agent Profile；agents/builtin 下生成内置 explore/general Markdown
├── workspace/             # 全局对话的默认工作目录（合成 project id=default）
└── logs/                  # 日志文件
```

**功能**:
- 存储布局迁移：早期 v1→v2 布局迁移 + 配置按 store 拆分（`migrateSplitConfig()`，单体 `config.json` → `settings`/`mcp`/`providers`/`plugins`/`projects` 多文件）
- `readStore` / `writeStore` / `atomicUpdate` — 通用存储操作（各配置 store 独立文件与写入队列）
- 根数组型 store（`rootArrayStores`，当前含 `hook-executions` → `storage/hook-executions.json` 与 `plugin-audit` → `storage/plugin-audit.json`）：文件根为纯 JSON 数组而非 keyed records，`readStore` / `writeStore` / `atomicUpdate` 走独立分支（读坏回落空数组、写非数组归一为空数组）并复用每 store 写队列与原子写；`recordPluginAudit` 即用 `atomicUpdate` 做一趟读改写，hook 引擎仍自行整表 flush
- `atomicSessionValueUpdate` — 在会话数据写队列中原子更新单个会话，供自动归档等后台维护任务避免覆盖并发持久化
- 会话分桶存储（按 scope 和 projectId）：global metadata 为 `storage/conversations/global/sessions-metadata.json`，每个完整会话为 `storage/conversations/global/sessions/<sessionId>.json`；project 对应 `storage/conversations/projects/<projectId>/sessions-metadata.json` 与 `sessions/<sessionId>.json`。会话图片资产位于同一 bucket 的 `assets/<sessionId>/`，永久删除会话时同步清理
- `readSessionStoreScoped` — 作用域会话查询
- `readPhysicalSessionMetadataBuckets` — 按真实文件路径枚举所有 metadata bucket，路径决定 scope；供可重建索引使用，不读取敏感文件
- `atomicSessionMetadataUpdate` 与 bulk `writeStore('sessions-metadata')` 在 JSON 原子提交后调用可注册 best-effort hook；hook 失败不改变 JSON 成功语义
- 写操作的原子锁队列
- 目录大小计算

### sqlite/ — SQLite 存储基础层

**用途**: 为四个业务域（会话 / 分享 / LAN 访问 / 定时任务运行）提供统一的 `node:sqlite` 文件连接、PRAGMA、append-only migration、同步事务与 health；详细设计见 [`docs/architecture/sqlite-storage-foundation.zh-CN.md`](../../architecture/sqlite-storage-foundation.zh-CN.md)。

- 默认路径 `<QUICKFORGE_DATA_DIR 或 ~/.quickforge>/storage/quickforge.sqlite3`；内部支持 `dataDir` / `databasePath` 测试覆盖，不新增公开环境变量。
- migration 链是**一条 baseline 加 append-only 迁移**：`server/sqlite/migrations.mjs` 的 baseline（`BASELINE_VERSION = 19`）一次建出 14 张表 + 12 个索引，之后追加 v20 删掉旧的 `dreaming_note_stats`——`schema_migrations`；会话 `sessions`/`session_messages`/`session_tombstones`/`session_state_maintenance_lock`；分享 `share_sessions`/`share_tokens`/`share_maintenance_lock`；LAN 访问 `lan_access_state`/`lan_access_tokens`/`lan_access_maintenance_lock`；定时任务运行 `scheduled_task_runs`/`scheduled_runs_maintenance_lock`；Dreaming `dreaming_runs`。兼容期对象（`session_states`、`session_index`、`session_json_mirror_queue`、`session_storage_state`、`share_storage_state`、`lan_access_storage_state`、`share_json_mirror_queue`、`lan_access_json_mirror_queue`、`scheduled_runs_state` 及全部 `*_v10_backup`）一律不建；历史演进（migration 1..18、v10 覆盖索引、v11 会话域 v2 重建、v12 删除 `record_digest`）见 [`docs/architecture/sqlite-storage-foundation.zh-CN.md`](../../architecture/sqlite-storage-foundation.zh-CN.md) §4.1 与 F5/F10/F11 存档文档。新增迁移只允许 append-only 追加（版本连续；迁移的 schema 变更与 `schema_migrations` 记录、`PRAGMA user_version` 更新同事务提交）。退役的 v1..v18 链冻结在 `server/sqlite/legacy-migrations.mjs`，只用于旧库自动升级，不再参与新库建表。
- 版本门禁：`user_version` 高于代码支持版本、或 `user_version` 与 `schema_migrations` 行不一致时在业务初始化前 fail closed；落在 1..18 的兼容期旧库由 `server/sqlite/legacy-migrations.mjs`（冻结的 v1..v18 链，不再追加）在启动时自动升级到 baseline，升级前用 `VACUUM INTO` 写出 `<db>.pre-v19-from-v<旧版本>-<时间戳>.bak` 一致性快照，升级后执行一次 `VACUUM` 应用 `auto_vacuum=INCREMENTAL` 并回收兼容期对象；详见 [`docs/architecture/sqlite-storage-foundation.zh-CN.md`](../../architecture/sqlite-storage-foundation.zh-CN.md) §4.3。
- 统一校验 `busy_timeout=5000`、`foreign_keys=ON`、`journal_mode=WAL`、`synchronous=NORMAL`（2026-08-26 用户决策切回，覆盖 §3.1 早前 FULL 定案：接受 OS 崩溃/断电回滚 checkpoint 以来已提交事务的有界窗口，进程崩溃安全）、`auto_vacuum=INCREMENTAL`（仅新库生效，配合删除后 `incremental_vacuum` 回收空间）；migration 使用 `BEGIN IMMEDIATE`、`PRAGMA user_version` 和同事务记录。
- 会话域存储 v2 单一事实文档（三表布局、写入/删除/空间回收、一次性 JSON 导入、逃生通道、已知取舍）见 [`docs/architecture/session-storage-v2.zh-CN.md`](../../architecture/session-storage-v2.zh-CN.md)；F8/F9 与 F5/F10/F11 等历史设计文档保留为历史决策记录（其中 cutover/phase 描述已不再代表现状）。
- `transaction()` 默认 immediate，支持 deferred/exclusive 和嵌套 SAVEPOINT；callback 必须同步，Promise/thenable 会回滚并拒绝。
- `sqlite/session-state-worker-protocol.mjs` / `session-state-worker.mjs` / `session-state-worker-client.mjs`（2026-09-07 新增）把会话域**重操作**搬进 worker_threads 专职线程：白名单 op（`save/saveMany/applyBatch/replaceMessages/appendMessages/delete/deleteBySessionId/replaceAll/exportSnapshot/verifyIntegrity/checkpointWal/readMessagesPage`）经 `postMessage` RPC 在 worker 侧自开的 DatabaseSync 连接上执行，消息编码与同步大事务不再阻塞主事件循环（所有运行时统一受益：desktop fork/inline、`qf` CLI/npm web、ACP stdio）。双连接分区：主线程保留全部小读（get/findBySessionId/messageCount/readLastMessage 等）与 share/lan/scheduled-runs/session-index/maintenance-lock；正确性靠既有 revision CAS + `BEGIN IMMEDIATE` + busy_timeout（worker 侧另有 SQLITE_BUSY 有限重试），postMessage 天然 FIFO 保持 per-session 串行。错误序列化保留 `statusCode/errorCode/expectedRevision` 控制流属性（CAS 冲突重试在主线程不变）；worker 崩溃时在飞请求以 `SESSION_STATE_WORKER_CRASHED` 拒绝、下次调用自动重建（懒启动、按数据库路径键控，close/reopen 循环透明重连）；`closeSqliteStorage` 经 `registerSqliteStorageCloseHook` 先关 worker 连接再关主连接。环境变量 `QUICKFORGE_SQLITE_WORKER=0` 为 kill-switch（回退主线程直连同步路径）；`configureSessionStateService({ repository })` 注入的测试/维护 repository 恒优先（heavyOp 直连注入对象，不经 worker）。
- `scheduled-task-runs-repository.mjs` 所有单行操作使用 `(taskId,runId)`；提供 idempotent full upsert、事务 `replaceAll`、unknown/legacy round-trip、复合键裁剪、当前 task IDs 与 task-title keyword IDs 过滤，以及 `started_at,id,task_id DESC` 的真实 SQL count/page。
- `scheduled-runs-maintenance.mjs` 持有 `scheduled_runs_maintenance_lock` 表（owner/fencing/heartbeat/expires），供 restore、权威 backup 与维护操作跨进程串行；`initializeScheduledRuns…` 不再有 cutover coordinator、phase 提交或 JSON 瘦身步骤，启动只做 restore-plan recovery 与 stale running 修复。
- `scheduled-task-runs-service.mjs` 单路径 SQLite：runs 恒写 `scheduled_task_runs`（不再有 hybrid JSON-first 影子），task API 仅按需补最近 5 条，history 直接 SQL 分页且隐藏孤立行。
- `scheduled-runs-backup.mjs` 保持 backup version 1：权威模式将 SQLite runs 逻辑挂回 scheduledTasks；restore 拆分 metadata/runs，使用维护 gate、补偿和持久化计划文件。
- `session-index-repository.mjs`（存储 v2 重写）为 `sessions` 表的**只读直查层**：`session_index` 派生表已退役（migration v11 RENAME），权威表自身携带提升列表列；提供 LIMIT/OFFSET `listPage` 与 count（scope/archive/pinned 过滤 + 排序）。**`lastModified` 排序不是单键**：先按置顶分组 `(pinned_at IS NOT NULL) DESC, pinned_at DESC`，再按 `json_extract(meta_json, '$.lastModified')` 倒序（保持历史列表序）；只写最后一级键会把置顶会话顶到最前，按「越界即收手」翻页的调用方（如工作台 TODAY 统计带）会在第一页就整段归零。无 sync/shadow/rebuild。`session-index-service.mjs` 相应为直查消费层，不再从 JSON buckets rebuild 或经 storage hook 增量同步。
- `session-state-repository.mjs`（存储 v2 重写）以复合 bucket key 写入 `sessions` 小行 + `session_messages` 消息行，单个 immediate 事务内原子提交（CAS revision/stateVersion → UPSERT sessions 行 → 消息写入 → 同事务重算 message_count）；`save` 统一抽取任何 body 携带的 `messages` 数组（body_json 永不内联消息、带 `messageStorage:'split'` 标记），`replaceMessages`/`appendMessages` 提供 replace/append 两种行写入模式（append 按 `message_id` IN 分批去重，无 id 整批尾 digest 一致时跳过重试批）；`readMessagesPage`（seq 稳定排序，offset/afterSeq，≤5000 行/页）、`messageCount`、`exportSnapshot`/`verifyIntegrity`（快照 digest 覆盖消息表）；delete 走 FK CASCADE 级联删消息行 + 墓碑 + 事务外 best-effort `incremental_vacuum(512)` 回收空间。消息编码经 `sqlite/canonical-json.mjs` 单遍 canonical 序列化器（与旧 round-trip+canonicalize+stringify 流水线字节级等价，差分测试 `tests/server/canonical-json.test.mjs` 钉死），`encodeMessagesChunked` 分批（默认 50 条）编码并在批间 `setImmediate` 让出事件循环，replace 输入可携带对齐的 `messagesEncoded` 预编码行跳过事务内同步编码（该旁路仅读 messages 长度做对齐校验，不对 messages 做深拷贝——编码产物字符串在编码瞬间即为不可变快照），`normalizeRecord` 对 body 仍深拷贝——大会话持久化的编码 CPU 不再一次性独占事件循环（SQLite 事务本身仍同步原子）。
- `session-state-service.mjs`（存储 v2）恒走 SQLite repository（无 phase 路由、无 mirror drain）；`messageStoragePlan` 决定增量写计划（body-only / replace / append：长度对齐时尾 digest + 中部采样校验，防中部原位编辑丢失）；**body-only 只写 body**：消息数组在交给 repository 之前摘掉（`messageStorage` 标记仍补上，否则读侧不再拼回消息行），否则 `normalizeRecord` 会把每条消息重新编码一遍、repository 又按 replace 把全部行重写一遍——15000 条的会话每次 body-only 要 ~260ms，摘掉后 ~2ms；批量 set 走同一把尺子：`applySessionBatch`（前端 `SessionsStore.save()` 归档/恢复会话即 `POST /api/storage/batch`）的 body-only 分支也必须摘掉 `messages`，否则同一份 `record` 会让 repository 重编码并把全部行按 replace 重写——15000 条会话实测 230ms vs 1ms；`saveSessionStatePair` 为 async 且带 `expectedRevision`（CAS 保护）时走 `savePairChunked`：入口对 messages 浅拷贝冻结调用时快照（防让出间隙调用方 push 进后续编码批次），先分批让出式编码（`encodeMessagesChunked`，仍在主线程、保快照契约）再把预编码行交 `heavyOp` 在 worker 线程跑事务，yield 间隙的并发写入由 revision CAS 转为 conflict 重试；`synchronize` 只深拷贝 body、messages 仅浅拷贝（写入字节与全量深拷贝路径一致）；无 CAS 的调用方同样经 `heavyOp`（worker 或 kill-switch 直连）。重操作方法（`saveSessionBody/saveSessionMetadata/deleteSessionState/updateSessionMetadataBucket/replaceSessionStateStore/applySessionBatch/exportSessionStateSnapshot/replaceSessionStateSnapshot/getSessionStateDiagnostics/readSessionStateStore/readSessionStateValue` 及内部 `savePair*`/`assembleState`）均为 async 并路由 worker（见上条）；小读（`readSessionStateRecord/storedMessagesState/readSessionKeys/hasSession/readSessionIdentityRows/readSessionMetadataBuckets/readSessionStorageState`）保持同步主线程。异步化打开的 pin-vs-persist 交错窗口由两侧 CAS 有界重试兜底（`atomicSessionMetadataStateUpdate` 重试须 `return await` 才能捕获异步 conflict；storage.mjs 的 `atomicSessionMetadataBucketUpdateViaFacade` 按 service 同款 maxRetries=3 用新鲜桶状态重算 updateFn）。返回 `messageStoragePlan`/`messageCount`/`messagePlanRows`（本次计划真正写入的行数：body-only 为 0，其余等于计划交给事务的行数；`messageCount` 是写后存储总数，单看它分不清「整表重写」与「追加一行」），`storedMessagesState`（行数 + 尾部行 digest）供 agent-manager 冲突检测；`readSessionMetadataBuckets` 只读 `meta_json` 投影（不物化正文与消息行）；`readSessionStorageState` 返回常量 `authoritative` + 实时会话数。启动链见下条 import。**轮次索引的跨页合并**（`readSessionTurnIndex`，供 `GET /turns`）：分页扫库时页首若不是「用户真正说出的消息」（`conversation-user-message.mjs` 的口径，与前端一致），这一页开头到第一条用户消息之前的所有行都属于上一轮的后半——由 `turn-index.mjs` 的 `extendLastTurnWithRows` 把助手文本与 `endSeq` 并回上一轮；整页没有任何用户消息（一个跑了几千次工具调用的 agent 轮）同样整页并回。对接只认存储行的绝对 seq。旧实现依赖 `pageTurns[0].seq === 上一轮 endSeq`，而页内投影在第二页起从 0 重新计数、且页首无用户消息时不产出任何轮，合并等于从未生效——被页切开的那一轮回答在轨道上悬停预览为空。
- `session-state-import.mjs`（存储 v2 新增）执行一次性 JSON 导入：空库 + 物理会话 JSON 文件存在时（`server/index.mjs` 启动链在维护窗口内触发），流式遍历旧 JSON 树、每会话一个事务幂等 `repository.save`、失败条目 skipped + diagnostics 不中断整体、结束 WAL checkpoint；JSON 全程只读。用户重导路径 = 删库文件（及 `-wal`/`-shm`）重启。`session-state-maintenance.mjs`（自退役的 cutover 模块抽出）持有 `session_state_maintenance_lock` 跨进程维护锁（owner 存活 + fencing + TTL 心跳），供 restore/verify 维护操作串行。
- `agent-manager.mjs`（Phase 3）维护 `persistedMessageStorage`/`persistedMessageCount`/`persistedTailDigest`：权威保存显式按 plan 传 delta（append/replace），CAS 冲突按拆分表示（body 规范化 + 消息行 count/tail digest）判定 agent-owned 变更；`getSessionState` 增加 `messageStorage` 字段；拆分会话的 SSE `state`/`message_end`/`agent_end`/`messages_replaced` 帧只发 `messagesSummary` 与增量尾部（`messagesAfter`/`messagesIncremental`），不再携带全量 messages；路由新增 `GET /api/agents/:id/messages?after=N` 分页拉取，`GET /state`、`POST /restore` 与 SSE 初始 state 帧对拆分会话下发轻量 summary（stateVersion 语义不变）。存储 v2 下所有会话均为拆分表示（消息恒在 `session_messages`）。
- `GET /api/agents/:id/context-usage`（上下文预算「油表」）：只读，返回 `{ sessionId, modelId, modelRef, messageCount, usage }`，`usage` 来自 `estimateSessionContextUsage`（`inputTokens` / `inputTokenSource` / `contextWindow` / `percent` / `remainingTokens` 由调用方算 / `breakdown`），会话不在内存时先尝试 `restoreAgent` 再 404。**刻意不并进 `/status`**：那条快照被客户端在流式期间轮询，而估算器要遍历全部消息；单独一条路由让热路径保持便宜。也不并进 `/state`，因为 `/state` 会回整段消息，而调用方只想看数字决定「还能干活」还是「该收尾交接」。
- `POST /api/agents/:id/compact`（会话主动压缩上下文）：`quickforge-api` skill 的 `compact` 子命令打的就是这条。**时机判定在服务端，所以响应有两态**——会话空闲时同步走 `compactSessionNow()` 压完并回 `{ scheduled: false, compacted: true, summary, usageBefore, usageAfter }`；会话正在跑时绝不抢那一轮，只置一次性 `session.forceCompaction` 并回 `{ scheduled: true, reason: 'deferred_to_next_model_request' }`，由 `transformSessionContext()` 在下一次模型请求前消费，压缩完成后同一轮继续跑。这条路由存在的唯一理由就是「会话没法给自己发 prompt」：`/compact` 要求 `isStreaming === false`，而请求方正是它自己，必然 409。压缩可逆（原文保留、摘要只是插进去的一条消息），所以不像删会话那样禁止。**写租约的检查点因此在 running 判定之后**（由调用方把 `assertWriteAccess` 回调注入 `requestSessionCompaction()`）：运行中分支只写内存标记、不落库，且请求方自报 `x-quickforge-agent-session` 等于目标会话时整段跳过守卫；空闲分支会插摘要并持久化，仍必须持有租约。放在路由入口一刀切会让「会话在跑时压自己」永远 409——那一刻租约几乎必然被正在浏览该会话的窗口持有。
- `share-store.mjs` 为分享记录/令牌的读写入口：全部读写路径经 `share-repository`（单事务、CAS 409、supersede/revoke/update/delete 失效事件、7天/≤50/authVersion 语义），不再有 JSON 读写分支、phase 路由或 mirror 物化，`conversation-shares.json` 只在备份导出/导入边界出现；维护锁持有期间写路径返回 423。`share-repository.mjs` 提供 `share_sessions`/`share_tokens` 严格对象映射与白名单、单事务 create/update、CAS revision、read/list、restore/tombstone delete、token issue/verify/prune 与不透明字段 roundtrip：同 session 其他记录被 supersede 时置 revoked/superseded、清 tokens 且 `authVersion+1`；更新当前记录未提供密码字段时保留 tokens，密码变化时清 tokens；issue/prune 同步 `updatedAt`/revision，issue 另更新访问计数与最后访问时间。snapshot count/digest 仅用于 backup/restore/export 和离线维护边界，不是在线行权威。
- `share-service.mjs` 只剩 repository 访问器与注入：`configureShareService({ repository })`、`getShareRepository()`、`readShareStorageState()`（恒 `authoritative` + 实时分享数）、`initializeShareService()`、`stopShareService()`；phase 状态机、`share_storage_state`、`share_json_mirror_queue` drain 与 `requestShareJsonMirrorDrain` 均已删除。`server/index.mjs` 启动链在 session state 之后接入 `initializeShareService() → recoverShareRestorePlan()`；`shutdownRuntime` finally 调 `stopShareService()`。
- `share-maintenance.mjs` 提供 share 域跨进程维护锁（表 `share_maintenance_lock`，PID+expiry+fencing+heartbeat）：`acquireShareMaintenanceLock`/`renewShareMaintenanceLock`/`releaseShareMaintenanceLock`/`isShareMaintenanceActive`/`currentShareMaintenanceContext`，供 backup/restore 维护边界使用（对应 `session-state-maintenance.mjs` 的既有模式；原 `share-cutover.mjs` 已删除）。
- `session-state-backup.mjs` 提供权威导出（维护锁内 quick_check + count/digest 校验）与带计划文件/补偿的 restore（merge/replace、startup roll-forward/rollback recovery）；Phase 3 修复 `snapshotValues` 对「已组装」拆分会话记录的 messages 清空问题，拆分会话 backup/restore 后 digest 精确往返。
- `share-backup.mjs` 提供 share 独立域的权威导出（share 维护锁内 quick_check + verifyIntegrity + exportSnapshot，count/digest fail closed）与带计划文件/补偿的 restore（`share-restore-plan.json`，merge 保留 local-only / replace 全量替换，startup `recoverShareRestorePlan` roll-forward/rollback）；只触碰 share 三表，不破坏 F5/F7/F9；v1 conversation-shares.json 形状导入归一化。
- `lan-access-store.mjs` 为 LAN 访问配置与令牌的读写入口；全部读写路径经 `lan-access-repository`（单事务、CAS 409、settings authVersion+1 清 tokens 与配置更新同事务、unlock 签发+裁剪≤100 同事务、verifyToken 版本号+常数时间哈希 fail-closed），不再有 JSON 读写分支、phase 路由或 mirror 物化。`lan-access-repository.mjs` 提供 `lan_access_state` 严格列映射 + `extra_json` 未知字段 roundtrip、`lan_access_tokens`、单事务 settings/issue、CAS revision、单条 revoke/logout revoke/revoke-all、`replaceAll`/`exportSnapshot`/`verifyIntegrity`/`count`/`digest`；不保存在线行 `record_digest`，snapshot count/digest 仅用于 backup/restore/export 和离线维护边界。
- `lan-access-service.mjs` 只剩 repository 访问器与注入：`configureLanAccessService({ repository })`、`getLanAccessRepository()`、`readLanAccessStorageState()`、`initializeLanAccessService()`、`stopLanAccessService()`；`lan_access_storage_state` phase 状态机与 `lan_access_json_mirror_queue` drain 均已删除。`server/index.mjs` 启动链在 share 之后接入 `initializeLanAccessService() → recoverLanAccessRestorePlan()`。shutdown `stopLanAccessService()`。
- `lan-access-maintenance.mjs` 提供 lan-access 域跨进程维护锁（表 `lan_access_maintenance_lock`，PID+expiry+fencing+heartbeat）：`acquireLanAccessMaintenanceLock`/`renewLanAccessMaintenanceLock`/`releaseLanAccessMaintenanceLock`/`isLanAccessMaintenanceActive`/`currentLanAccessMaintenanceContext`（对应 `session-state-maintenance.mjs` 的既有模式；原 `lan-access-cutover.mjs` 已删除）。
- `lan-access-backup.mjs` 提供 lan-access 独立域的权威导出（lan-access 维护锁内 quick_check + verifyIntegrity + exportSnapshot，count/digest fail closed，配置含 token 哈希非明文、剔除 revision）与带计划文件/补偿的 restore（`lan-access-restore-plan.json`，replace 全量 / merge 保留本地配置字段与 tokens、backup 同 key 覆盖，恢复覆盖 enabled 开关，startup `recoverLanAccessRestorePlan` roll-forward/rollback）；只触碰 lan-access 三表，不破坏 F5/F7/F9/F10；v1 lan-access.json 形状归一化导入。
- `sqlite/database.mjs` 的 `runSharedSqliteQuickCheck()` 为权威 backup/export、restore 边界、显式完整性维护和离线工具统一执行 `PRAGMA quick_check`：进程内按数据库路径去重 + 数据库同目录 marker 文件（`quickforge-quick-check.marker.json`，7 天内跳过真扫），失败照抛且不写 marker 不缓存；`verifyIntegrity` 支持 `forceQuickCheck`，环境变量 `QUICKFORGE_SQLITE_QUICK_CHECK=force` 可全局强制真扫。四域常规启动都不触发 `quick_check`，数据库门禁由 `initializeSqliteStorage()` 统一负责（详见 `docs/architecture/sqlite-storage-foundation.zh-CN.md` §6.1）。
- `server/maintenance/export-scheduled-runs-v1.mjs` 提供停机离线 `quick_check` + 完整 runs v1 导出；不复制 live DB/WAL/SHM。
- `server/maintenance/export-session-state-v1.mjs` 提供停机离线会话权威 v1 导出（`sessionState` phase/count/digest envelope，phase 恒 `authoritative`，仅为兼容旧客户端保留；拆分会话导出时重组完整 body）。
- `server/maintenance/downgrade-session-state-v1.mjs` 提供停机**纯导出**逃生通道：把权威 SQLite 会话库物化回 v1 JSON 布局（逐会话 body 文件 + 每桶 `sessions-metadata.json`，拆分会话重组完整 body，清理已删会话的残留文件）；`--dry-run` 只读报告。不做相位切换——SQLite 恒权威，导出的 JSON 是供旧版本/人工读取的副本。
- `server/maintenance/export-share-v1.mjs` 提供停机离线 share 权威 v1 导出（`shareState` count/digest envelope，无 phase 字段；记录含 token 哈希）。
- `server/maintenance/export-lan-access-v1.mjs` 提供停机离线 lan-access 权威 v1 导出（`lanAccessState` count/digest envelope，无 phase 字段；配置含 token 哈希非明文、剔除 revision）。
- share / lan-access / scheduled-runs 的 `downgrade-*-v1.mjs` 已全部删除：没有可切回的 JSON 权威，逃生只能导出 + 重建空库 + 导入。
- 业务模块只能使用受控 handle，不得自行关闭连接或改基础 PRAGMA；生命周期由 Server/ACP runner 管理。MED-9 已解决：authoritative history 的 total/page/filter 在 SQLite 中完成。

### runtime-diagnostics.mjs (238 行)

**用途**: 服务端运行时诊断采集（event loop lag / 在途请求 / 慢请求），供 `GET /api/diagnostics`（仅本机）查询，并在超阈值时打 WARN。

- 默认开启；`QUICKFORGE_DIAGNOSTICS=0`（或 `false`/`off`/`no`）关闭采集，关闭后所有采集函数退化为 no-op，快照返回 `{ enabled: false }`。
- event loop lag：`node:perf_hooks` 的 `monitorEventLoopDelay`（resolution 20ms），每 `QUICKFORGE_DIAGNOSTICS_INTERVAL_MS`（默认 5000ms）采样一次 p50/p99/max/mean 并 `reset()`；p99 ≥ `QUICKFORGE_DIAGNOSTICS_LAG_WARN_MS`（默认 100ms）时 `logger.warn('Event loop lag high')`，同一 30s 内节流。采样定时器 `.unref()`，不保活进程。
- HTTP 请求：`beginHttpRequest` / `endHttpRequest` 记录在途请求与耗时；`endHttpRequest` 幂等（finish/close 各触发一次只结算一次）；路径按 `normalizePathKey` 折叠动态段（数字 / uuid / 长 hex → `:id`）后聚合，最多 200 个 key；非流式请求耗时 ≥ `QUICKFORGE_DIAGNOSTICS_SLOW_REQUEST_MS`（默认 1000ms）时打 `Slow HTTP request` WARN 并写入最近 20 条环形缓冲。
- SSE / NDJSON 长连接不计入慢请求与路径耗时，只累计 `streamingSettledCount`（已结算流式响应数，**不是**当前打开数）；当前连接占用看快照的 `sockets`（活跃 TCP 连接数）与 `sse.globalStreams`（全局 SSE 监听器数）。
- 与 `server/index.mjs` 接线：`createServer` 回调内 begin / finish / close 埋点、启动链末尾 `startRuntimeDiagnostics()`、`shutdownRuntime()` 内 `stopRuntimeDiagnostics()`。

### auto-archive.mjs

**用途**: 按设置自动归档长期未更新的历史对话。

- 设置保存在 `settings['auto-archive-settings']`，默认关闭。
- 开启时立即扫描，服务启动时检查一次，之后每 24 小时检查一次。
- 以 metadata、完整会话及消息时间戳中的最新活动时间判断是否超过 30 天；归档写入用 revision CAS 并在写入前再次校验，避免旧 metadata 造成误归档（SQLite 权威模式下会话持久化按 session 分锁，与归档 runner 不再共用全局队列，交错正确性由 CAS + 写前重校验保证；JSON 镜像模式两者仍共用全局锁）。
- 超过 30 天且非空、非运行中的对话写入与手动归档相同的 `archivedAt`；不会删除会话数据。
- 普通会话索引默认排除带 `archivedAt` 的记录；“已归档对话”页可查看、恢复或永久删除。
- 关闭开关只停止后续自动归档，不恢复已有归档。

### hooks/ — Hooks 事件钩子

**用途**: 按 Agent 事件触发用户配置的命令或 Webhook（设置页「Hooks」）。事件流：`agent-session-events` 的 `agentEvents` 全局总线 → `hook-engine` 过滤（总开关 / 单 Hook 开关 / 事件订阅）→ `hook-executor` fire-and-forget 执行 → 执行记录（持久化，不阻塞、不反向影响 Agent 事件流）。

- `hooks-settings.mjs` — 设置规范化与 fail-open 读取：settings 键 `hooks-settings`（`{enabled, hooks[]}`），与前端 `src/lib/hooks-settings.ts` 保持同构；动作二选一（command 需非空命令 / webhook 需 http(s) URL），非法动作的 Hook 整体丢弃，坏数据回落默认（enabled + 空 hooks），超时 clamp 1–300s（默认 10s）。
- `hook-engine.mjs` — 事件引擎：订阅 `agent_event`，支持 6 种事件（`agent_start` / `agent_end` / `tool_execution_start` / `tool_execution_end` / `tool_approval_required` / `error`），从会话 `projectContext` 解析 `{{session.project}}` / `{{session.projectPath}}` 变量。模块级设置缓存在启动时加载（fail-open），此后每次 `hooks-settings` PUT 由 `routes/storage.mjs` 调 `refreshHooksSettings()` 刷新（刷新失败只记日志、不影响写盘本身）；**同一 Hook 串行**——同一时刻最多一次执行，其间到达的匹配事件直接丢弃而不是排队（队列会随事件速率无界增长，只是把堆积推后），丢弃次数记在该次执行记录的 `skippedEvents` 上，因此一个 300s 上限的构建型 Hook 不会在多轮 `agent_end` 上并发跑成多份；执行记录持久化 store `hook-executions`（`storage/hook-executions.json`，根数组）：内存 buffer 为权威读路径（`getHookExecutionsPage` 分页，索引 0 最新），启动加载（fail-open）+ 3s 防抖落盘 + `stopHookEngine` flush，上限 300 条（尾部裁最旧，`silentOnFailure` Hook 的失败记录不入日志）。`startHookEngine` / `stopHookEngine` 挂在启动初始化链（`timedStartupStep('hook-engine')`）。
- `hook-executor.mjs` — 执行器：命令经 `spawn(shell:true)`（输出截尾 4000 字符，超时由 `terminateProcessTree` SIGTERM→SIGKILL 兜底）；Webhook 经 `fetch`（POST 默认发送 JSON 事件上下文，支持自定义 header 与 body 模板）。`{{variable}}` 占位符替换，未知变量置空。所有失败模式（非零退出、非 2xx、超时、spawn 崩溃）收敛为执行记录（`status: 'success' | 'error' | 'timeout'`），从不 throw。REST 见 [routes/hooks.mjs](routes/README.md#hooksmjs-52-行)；手动测试用合成 `event:'test'` 上下文，不入执行日志。

### global-memory.mjs

**用途**: 管理一份跨项目、跨会话共享的全局用户记忆。

- 设置项保存在 `settings['memory-settings']`，默认开启；设置页入口为「设置 → 记忆」，可直接查看、自由编辑、重新加载并原样保存完整 Markdown。
- `GET /api/memory` 在开关关闭时也允许查看已有文件；`PUT /api/memory` 仅在开启时原样保存，并检查大小和敏感信息。
- 记忆正文保存在 `~/.quickforge/memory/MEMORY.md`，不要求固定标题、列表、分类或条目 ID；用于记录对未来对话有帮助的长期偏好、习惯、背景、工作方式和目标。
- 开启时，`buildInstructionsPayload()` 会把精简后的记忆注入 `<global_user_memory>`，并附加 `<memory_policy>`；主 Agent 可在普通对话中主动识别并保存长期有价值的信息，也会响应用户明确的记住、修改或忘记要求。
- 主动记忆会排除仅适用于当前任务的要求、临时项目细节、基于单次行为的推断和不确定猜测；没有有价值的变化时不调用工具，不确定时不保存或向用户确认。
- `manage_global_memory` 工具**只写不读**：当前文档已经作为 `<global_user_memory>` 注入提示词，模型直接用那份即可，不必再花一次调用去读；工具只负责整份覆盖写入，写入时去重、更新冲突信息，同时保留无关内容和原有格式。写入不弹审批，并拒绝密码、Token、API Key、Cookie、私钥等敏感信息。
- 关闭后不注入记忆内容或主动记忆规则，并停止记忆工具的写入，但保留 `MEMORY.md`；运行中的会话会在下一次发送消息前刷新 system prompt 和工具列表。
- Subagent 和自定义 Agent Profile 默认不获得记忆写入工具，避免临时 Agent 修改全局用户信息。
- 记忆分三块，各管各的：`MEMORY.md` 是用户写的（设置页走 `GET`/`PUT /api/memory`，Agent 走只写的 `manage_global_memory`）；`~/.quickforge/memory/notes/` 是「这件事现在是什么样」的活笔记；`~/.quickforge/memory/experiences/` 是「以后遇到同类问题怎么做」的经验库。三者都是纯 Markdown 文件，互不覆盖，因此不需要标记、不需要保存时重拼。
- bot 会话的落点不是全局文件：bot 的系统提示注入的是自己工作区根上的 `MEMORY.md`（`buildInstructionsPayload()` 在 `project.kind === 'bot'` 时用它顶掉全局记忆块），所以同一个 `manage_global_memory` 在 bot 会话里写 `<workspaceRoot>/MEMORY.md`（`writeWorkspaceMemory()`，与全局那份共用同一套校验、敏感信息拒收与写锁），其余会话照旧写全局。落点判据只来自会话上下文（`scope` + 项目记录的 `kind`，缺失才按 `projectId` 查一次项目记录），判不出来就抛 `Bot memory file is unavailable for this session.`——**绝不悄悄退回写全局**，那个回退正是 bot 整篇覆盖用户记忆的成因。
- 读方向同一条规矩（2026-11-16 修）：`readWorkspaceMemoryPrompt()` 返回的是 `{ source, content, enabled }`，**不是裸字符串**——`composeSystemPrompt()` 判 `globalMemory.enabled`，返回字符串时整段 `<memory_policy>` / `<global_user_memory>` 会被跳过（bot 写进自己的记忆、醒来一个字看不到），`?? readGlobalMemoryPrompt()` 那层回退则会让「还没写记忆的 bot」在提示词里看到用户的全局记忆。现在 bot 分支只读自己那份，没有文件就给空文档；普通会话不受影响。
- 注入策略分三级：`readGlobalMemoryPrompt()` → `<global_user_memory>`（全文）；`readExperiencesPrompt()` → `<experiences>`（路径、规则 + 最多 15 条 / 900 字符的 Top-N 活跃标题锚点，当前项目优先，按需 `list_memory_notes` / `read_memory_note`）；`readWorkingMemoryPrompt()` → `<working_memory>`（路径、规则 + 最多 15 条 / 900 字符的 Top-N 活跃标题锚点，支持 `project:` 标注）。`reconcileSessionRuntimeConfig()` 在轮次边界同时追踪全局/Bot 工作区 `MEMORY.md`、工作记忆目录与经验库目录的轻量指纹，发生 0↔非0 或变更时自动刷新系统提示词与工具集。完整设计见 [记忆体系：工作记忆 + 经验库](../../architecture/memory-system.zh-CN.md)。

### note-store.mjs / experiences.mjs — 笔记文件与经验库

**用途**: 两个记忆目录共用的文件层（`note-store.mjs`）与经验库的索引/注入（`experiences.mjs`）。

- 共用契约：一个 `.md` 一件事、**文件名就是结论那句话**、正文第一行 `# 标题` 必须与文件名一致；正文长度不设上限。
- **没有删除**。退休一篇笔记 = `move_memory_note` 挪进 `_archive/`。归档可逆，删除不可逆，所以这一层干脆不提供删除。
- `moveNoteFile()` 改名时会把 front matter 的 `title` 一起改掉（只改那一行的值，含 ` #` 之类的值自动加引号，其余字节不动）：`writeNoteFile()` 要求两者逐字相同，只搬文件会让这篇笔记此后再也写不进去，而改名通常是「先改名、再更新内容」的前半步。返回值里的 `titleSynced` 报告这次有没有改写（`null` = 本来没有或不用改，`true` = 已改，`false` = 需要改但没改成：写盘失败，或标题是 `title: |` 多行块标量——值不在键行上，硬改会留下孤立的旧标题，所以整份文件不动）。`false` 时 `toolMoveMemoryNote` 的回复会带一句「再写会被拒，先读出这篇把 `title:` 行改成新名再存」——返回值只有模型看得到，工具文案是它唯一能被告知的地方，静默降级等于悄悄退回修复前的状态。没有 front matter 的笔记（工作记忆的 `# 标题` 写法）内容一字不动，也不会被塞进一个 front matter 头。
- `normalizeNoteName()`：拒绝 `/ \ : * ? " < > |`、控制字符、以点开头、含 `..`；`.md` 后缀可省略。`writeNoteFile()` 拒绝空正文——「写空 = 删除」是最容易被一次截断回复触发的破坏，直接不给。
- `index.md` 由 `readExperienceIndex()` 每次读取时扫描目录重建（写入只在内容变化时发生）：一行一条，**只放文件名**；`candidate_skill: true` 的条目前加 `★`，`general: false` 的行尾加 `（特殊）`。去掉 `—— 何时用` 是有意的：文件名本来就是结论句，再抄一遍 `description` 等于为同一句话付两次钱。上限 200 行 / 20000 字符（按最宽的一行算，200 行约 1.4 万字符，所以先撞到的是行数上限），超出的旧条目掉出索引但文件仍在——索引是指针，不是副本。
- 经验的文件头是 front matter（`title` / `description` / `general` / `candidate_skill`），由 `experienceMetaOf()` 交给 `frontmatter.mjs` 的 `parseFrontmatter()` 解析——那个子集解析器本来就在给 agent profile 用，不引依赖。`general` 缺省 `true`，`candidate_skill` 在代码里与 `general` 做与运算：技能会加载进所有项目，特殊经验不能是候选。
- `readExperiencesPrompt()` 在没有经验时返回 `null`（不注入空块）。
- **调用时间尾注与检索分页**：真实会话经 `toolReadMemoryNote` 提取工作记忆或经验库笔记时（`countUsage !== false`），`recordNoteRecall()` 会按文件串行加锁，在笔记末尾维护 `<!-- recall-meta ... -->`（`calls`、`last_recalled`、最多保留最近 5 条的 `recent_recalls`，格式 `YYYY-MM-DD HH:mm:ss`），并用 `fs.utimes` 恢复原 `mtime` 以免污染内容最后更新时间；`writeNoteFile()` 覆写已有笔记正文时自动保留并合并原有尾注；`queryNoteFiles()` / `list_memory_notes` 默认按综合活跃度 `max(updatedAt, lastRecalled)` 排序（当前项目优先）以防高频老笔记掉出列表，并支持 `query` / `project` / `sort`（`activity` / `recent_edit` / `recent_recall` / `most_recalled` / `oldest`）/ `offset` / `limit` 与显式截断提示，同时支持 `archived: true` 只读查看 `_archive/`；`listExperiences()` 先排除 `index.md` 再截断，不再占掉 200 条名额；整理员巡检（`countUsage: false`）与读取 `index.md` 或归档笔记不计次。
- 使用统计在 `sqlite/experience-usage-repository.mjs`：`experience_reads` 一条经验一行（`read_count` / `last_read_at`），由 `read_memory_note`（scope `experience`）读取成功后单行 upsert（计数在 SQL 里 `+1`、时间取 `MAX`，所以并发读不会少算、晚到的旧时间戳也不会盖掉新的）；`moveExperience()` 改名时同步 `renameEntry()`、归档时 `deleteEntry()`，快照回滚时重建 `index.md` 并 `pruneMissing()` 清理孤儿行；`GET /api/dreaming/experiences` 合并 SQLite 与文件尾注 `recall-meta` 的较大计数与最新时间，消除三源分裂。**整理员那一侧显式传 `{ countUsage: false }`**：它每轮为了去重会打开很多篇，那是维护不是使用。

### dreaming/ — 记忆整理员

**用途**: 每天定时把已结束的会话回看一遍，**整理工作记忆目录**，并把反复出现或解法明确的做法沉淀成经验；设计见 [记忆体系：工作记忆 + 经验库](../../architecture/memory-system.zh-CN.md)。

- 数据：只有 `dreaming_runs`（运行记录 + 逐会话报告 + 快照路径 + 模型原始回复）。
- 流程：`collectSessionEntries()` 按窗口取会话（**只取 user 消息与 assistant 最终回答**，工具调用与工具输出不进 prompt；单会话 30k 字符封顶；`allowSensitive: false` 时调用 `redactSensitiveText()` 真实脱敏密钥、Token、JWT、URL Basic Auth、私钥与敏感环境变量）→ 整目录快照 → **Phase 1 逐会话**起一轮 agent（`runCuratorTurn()`；若全部会话失败则直接失败并保留水位线，不进入 Phase 2）→ **Phase 2 独立目录巡检**（`runHousekeepingTurn()`，每轮末尾固定执行一次，用 `sort: "oldest"` / `"most_recalled"` 处理高召回晋升与 30/60/90 天冷笔记/经验诊断；0 新会话静默期受 7 天冷却节流保护，手动触发不受冷却限制）→ 重建 `index.md` → 记 run（`operations.housekeeping` 落库并在前端详情页展示）。
- 前置门禁：当工作记忆关闭**且**经验库为空时才跳过（与全局 `MEMORY.md` 彻底解耦）；工作记忆关闭但经验库非空时，Dreaming 与对话工具装配均只放行 `scope: "experience"`（对话端只读，Dreaming 端禁止触碰 `working` 目录）；全局会话、Goal 规划期与默认权限模式均按一致的只读/读写边界放行记忆笔记工具。目录指纹只追踪文件名与秒级 `mtime`，读取写回 `recall-meta` 不击穿下一轮 Prompt Cache；`move_memory_note` 同时支持双锁重命名、大小写改名与从 `_archive/` 单篇恢复。
- **取会话有分层配额**：先取用户会话（保底主份额），`bot-*` / `scheduled-*` 走独立查询、单轮最多 2 个（`MAX_BOT_SESSIONS`）；合并 transcript 那条路径里 bot 部分字数不超过总预算的 20%（`MAX_BOT_CHAR_RATIO`，超限直接跳过、不借用户额度），逐会话的 curator 路径不套合并预算、只有 200 会话安全上限（`MAX_SESSIONS_PER_CURATOR_RUN`）；前缀判定用 `GLOB` 而非 `LIKE`，防 ASCII 大小写误判。原因是 bot 心跳与定时任务每几分钟就改写一次会话，纯「最新优先」的窗口会被这些空转轮次占满，把用户真正开的会话挤出去。

- **一次一个会话、串行、从旧到新**：逐会话处理让上下文短、任务明确，单个会话失败只影响自己。从旧到新是工作真实发生的顺序，后面的会话可以修正前面立下的笔记。
- **整理员是 agent，不是流水线**：`server/dreaming/curator.mjs` 直接 `new Agent(...)`（不走 `AgentManager`，因为后台任务不需要持久化会话、生成标题或审批），`systemPrompt = CURATOR_SYSTEM_PROMPT`，工具只有四个记忆工具。`createCuratorToolGuard()` 是唯一的安全闸：非记忆工具一律 block，工具有调用预算（默认 60 次）；无人值守场景绝不发起审批。
- **快照先拍再改**：`snapshotMemory()` 把两个目录整份复制到 `~/.quickforge/memory/snapshots/<runId>/`，**快照失败则整轮不执行**（能改记忆却没有回头路的 agent 比不整理更糟）。保留最近 10 份，`pruneSnapshots()` 清理。
- 整理员准则（`server/dreaming/prompt.mjs`）：只负责一个会话；先列目录再写，已有同类就改写；文件名与结论不一致必须改名；不删只归档；单轮最多写 5 篇、最多做 5 条最明确的归档；输入附带 `Current time`，结合列表与尾注里的 `updated` / `calls` / `last_recalled` 做时间与调用双维度整理——工作记忆高频调用（≥3 次）优先晋升为经验，超过 30 天冷门且过时或一次性已完成事件归档，仍成立的冷门结论保留或仅刷新状态行；经验库严禁仅凭旧或 0 次调用归档，超过 60 天未用或 90 天未再调用时先诊断可发现性/重复替代/低频保底再决定；沉淀门槛是「3 篇以上工作记忆/会话里出现过」「真实调用 ≥3 次」或「只出现一次但步骤明确」；建新经验前先读索引；写 front matter 时 `title` 必须与文件名逐字相同，`general` 只回答「换个项目能不能照做」，`candidate_skill: true` 要求 `general: true`；不许碰 `skills/`。
- 失败语义：某个会话失败记一条并继续（全部失败才算整轮 `failed`）；时间预算（`MAX_RUN_MS`，默认 45 分钟）用尽则在会话边界停下，run 记 `operations.stopped`；把剩余会话留到下一轮。
- 触发：开启即定时（无独立开关）；`startDreamingRunner()`（interval + unref + 首跑延迟，形态同 auto-archive）按 `nextRunAt` 每日执行；窗口 `[上次成功 period_to, now]`，首次为本地零点到当前。手动走 `POST /api/dreaming/run`。进程内单飞，重入返回 skipped。
- 回滚：`POST /api/dreaming/runs/:id/restore` 用那一轮的目录快照整份覆盖回来（无快照 409）；不靠「反向执行 diff」——diff 是整理员自己的说法，用它还原等于信任一次失败的运行。`notes` 与 `experiences` 两个目录各自 staged 副本 + 两次 rename 换位，**两条分支都跑到终态才把错误抛出**（不是 `Promise.all` 那样一条 reject 就返回）：否则调用方已经拿到 500，另一侧目录还在半路被换掉，`targetPreserved` 与实际不符。快照里缺的那一侧不会按「空目录」恢复——`replaceNoteDirFromSnapshot` 的 `fs.access` 直接抛 409（此时另一侧照常换位）；首轮回滚能回到空，靠的是 `snapshotMemory()` 当时给不存在的目录建了空快照目录。
- 默认关闭（`dreaming-settings.enabled=false`）；`allowSensitive` 默认 true，设置页给一次性风险提示而非每轮确认。
- **模型选择**：`resolveDreamingModel()` 的优先级是 指定的 `dreaming-settings.modelRef` → 最近对话模型（`settings['active-model']`） → 目录第一条。指定的模型失效时降级到下一优先级而不中断 run，设置页用 `overview.model`（含 `effective`/`source`/`available`）显示实际生效的模型与原因，保存时先校验 `modelRef` 可解析（不可解析 400）。
- **输出语言由代码判定**：`detectContentLanguage()` 只采样 user 消息文本（CJK 权重 1:4），给出 `zh/en/null`，提示词里以 `## Output language` 硬要求下发；`dreaming-settings.contentLanguage`（默认 `auto`）可手动固定，判定结果记在 `dreaming_runs.content_language`。

### working-memory.mjs

**用途**: 管理工作记忆（beta）——一个跨项目、跨会话共享的笔记文件夹。

- 设置项保存在 `settings['notes-settings']`（`{ enabled, prompt }`），默认关闭；设置页入口为「设置 → 记忆 → 工作记忆」，与「用户记忆」「记忆整理」同组，导航项带 Beta 徽章。
- 笔记目录固定为 `~/.quickforge/memory/notes/`，开启时自动创建（`ensureWorkingMemoryDir()`）。一个 `.md` 文件只记一件事，**文件名就是内容的一句话总结**。
- 读写走四个记忆工具（`list_memory_notes` / `read_memory_note` / `write_memory_note` / `move_memory_note`，`scope=working`），不再用 `run_command`：目录在 workspace 之外，工具把路径锁死在这两个目录里，既不用放宽沙箱，也不用每次审批。
- 开启时 `buildInstructionsPayload()` 返回 `workingMemory`，`composeSystemPrompt()` 注入 `<working_memory>`：绝对路径 + 少量原则（**开工前先 `list_memory_notes` 列目录、只打开名字相关的笔记，都不相关就别继续翻**、**觉得任务做完时回头检查有没有值得留的东西**、允许什么都不写、文件名=一句话总结、不删只归档、禁存敏感信息）+ 笔记提示词。读触发点和写触发点写在同一块里成对出现（`look before you start, write when you stop`）：只有写触发点的版本会让模型把这个目录当成事后备查的档案，永远不会在动手之前想起它。
- 笔记提示词 `DEFAULT_WORKING_MEMORY_PROMPT` 以 `conversation-compaction.mjs` 的 `COMPACT_SYSTEM_PROMPT` 为底本改写成大白话，只保留少量原则：短句、一个文件一件事、第一行即总结兼文件名、过时的改写或合并；**不给固定小节模板**（避免笔记写成填表）。它是内部契约，设置页既不展示也不接受修改；`settings.json` 里的 `prompt` 仅作为工程师调试口，最大 4000 字符。
- `GET /api/working-memory` 只返回 `{ enabled, path }`；`PUT /api/working-memory` 只接受 `{ enabled }`，带 `prompt` 或非布尔开关返回 400（提示词不通过设置页泄露）。
- 设置页的笔记列表是只读的，走两条独立端点：`GET /api/working-memory/notes?page=1&pageSize=20` 返回 `{ notes: [{ name, title, updatedAt }], page, pageSize, total }`（**不含正文**，`listNotePage()` 只 `stat` 不读文件，避免 200 篇笔记被整篇读进内存），`page` 最小 1、`pageSize` 夹在 1–100；`POST /api/working-memory/notes/open`（body `{ name }`）在系统文件管理器里选中该笔记，路径由服务端用 `workingMemoryDir()` + `normalizeNoteName()` 拼出，**不接受客户端传路径**，文件不存在返回 404。
- 运行中的会话在下一次发送消息前由 `refreshWorkingMemoryState()` 比较开关与提示词 hash，变化时重建 system prompt（工具集不变）。新写的经验要等下一个会话才出现在索引里，不做中途热更新。
- 与另外两层的区别：用户记忆是「关于用户的长期画像」（MEMORY.md，单文件整篇注入）；工作记忆是「这件事现在是什么样」（按主题分文件、只给路径）；经验库是「以后遇到同类问题怎么做」（只给索引）。

### agent-profiles.mjs

**用途**: Agent Profile 配置层。

**功能**:
- 将内置 `general` / `explore` sub agent 映射为内置 Agent Profile，并在 `~/.quickforge/agents/builtin/*.md` 生成受管 Markdown 供用户查看。
- 使用 `~/.quickforge/agents/<name>.md` 保存 UI/API 创建的用户自定义 Agent；旧版 `custom-agents` store 会在首次加载时一次性迁移为 QuickForge-managed Markdown，并保留旧 `id` 以兼容已有引用。
- 加载文件化 Agent Profile：用户级 `~/.claude/agents/*.md`、`~/.quickforge/agents/*.md`，项目级 `<workspace>/.claude/agents/*.md`、`<workspace>/.quickforge/agents/*.md`；Markdown frontmatter 放 `name`、`description`、`tools`、`capabilityPolicy`、`model` 等元数据，正文作为 `systemPrompt`。`model` 默认 `inherit` 父 Agent，也可声明固定模型引用（provider + modelId，可选 api/baseUrl）。
- 文件化 Agent 支持 Claude 风格工具别名：`Read`、`Grep`、`Bash`、`Write`、`Edit` 会映射为 QuickForge 的 workspace tools；`general` / `explore` 是保留名，不能被文件覆盖。
- 合并优先级：内置 Agent 保留；文件化 Agent 中项目级覆盖用户级；`~/.quickforge/agents` 会覆盖 `~/.claude/agents`；旧 `custom-agents` store 仅作为一次性迁移源，不再作为新自定义 Agent 的主存储。
- 校验 Agent 名称、系统提示词、工具白名单、`capabilityPolicy`、模型引用、运行时间和工具调用预算；Markdown/API 的 `allowMcpTools` 与 `allowAgentSkills` 缺失时默认关闭。
- 为 `run_subagent`、定时任务和前端 Agents 页面提供统一列表；QuickForge 自定义 Profile 可编辑两个能力开关，外部 readonly Profile 不可编辑，内置 `general` / `explore` 仅通过 `agent-profile-overrides` 编辑这两个开关、模型和思考等级。子 Agent 只继承父会话当前实际工具集中对应的 MCP/Skills 工具，不从全局额外扩展，MCP 保持父会话审批语义，关闭 Skills 时不注入可用 Skills 目录，并禁止递归 `run_subagent`。
- 提供 AI 填充能力，生成 Agent 名称、显示名称、描述和系统提示词，工具权限仍由用户手动配置。
- 内置 Agent 的覆盖项（`config/agent-profile-overrides.json`）在**同一个写队列里一次 read-modify-write** 落盘：文件一时读不出来（半截 JSON、被占用、权限不足）就**直接报错**，不再被当成空表整表覆盖 —— 否则「改一个 agent 的思考档」会把别的 agent 的 `model` / `thinkingLevel` 覆盖一起清掉，接口还返回 200。

### skills.mjs (590 行)

**用途**: Agent Skills 的发现、加载和管理。

**read_skill_resource 分页**: `offset` / `limit` 统一走 `tools/params.mjs` 的 `clampNumber`（与 `read_file` / `grep_files` 同一条路径）——非数字退回默认（1 / 200）、小数截断、`limit` 上限 2000。此前这里是手写的 `Math.max(1, Number(…))`：模型把参数写成 `"abc"` 时 `NaN` 一路传进 `slice()`，返回的每行前缀变成 `NaN: `，`limit` 非数字时整页直接为空（11-16 22:52 修，4 例测试，先证 3 例会红）。

**Front matter 解析**: 统一走 `frontmatter.mjs`（`parseSimpleYamlMap(text, { booleans: false })`），本文件不再维护私有副本——两份实现曾经分叉：共享那份认 YAML 短横线列表，私有那份不认，于是仓库自带的插件技能把 `metadata.tags` 写成列表时被读成空串（技能面板里那三个插件的标签/触发词一直是空的，11-15 修）。值一律按字符串读（`booleans: false`）；`metadata` 里的数组压成逗号串，再由 `splitMetadataList` 切回 `tags` / `triggers`。

**搜索路径**:
1. `<quickforge>/skills/` — 随 Runtime 分发的内置全局 skills；当前包含 Anthropic `skill-creator`、`plugin-creator` 与 `quickforge-api`（驱动本机 HTTP API 自我操作，见 [QuickForge 本地 API Skill](../../architecture/quickforge-api-skill.zh-CN.md)）
2. `~/.claude/skills/` — Claude 用户级 skills
3. `~/.opencode/skills/` — opencode 用户级 skills
4. `~/.agents/skills/` — 用户级共享 skills
5. `~/.quickforge/skills/` — 用户级全局 skills
6. `<workspace>/.claude/skills/` — Claude 项目级 skills
7. `<workspace>/.opencode/skills/` — opencode 项目级 skills
8. `<workspace>/.agents/skills/` — 项目级共享 skills
9. `<workspace>/.quickforge/skills/` — 项目级 QuickForge skills
10. 启用插件贡献的 `contributes.skills` — 插件打包 skills

内置 `skill-creator` / `plugin-creator` / `quickforge-api` 会在首次运行新版本时自动加入全局已选 Skills；迁移标记写入 `~/.quickforge/config/.default-skills-v2`（v2 用于把 `quickforge-api` 推给存量安装），因此用户后续取消后不会在重启时被重新启用（`quickforge-api` 除外，见下一段）。用户级目录按上述顺序覆盖同名内置 Skill，其中 `~/.quickforge/skills` 优先级最高；Runtime 更新只替换内置副本，不覆盖用户文件。上游来源、固定 commit 和许可证记录在 `skills/skill-creator/UPSTREAM.md`。

**强制启用的内置 skill（`requiredGlobalSkillNames`，当前只有 `quickforge-api`）**：它不是用户偏好而是产品能力——`<continuity>` 与 `<bot_identity>` 两段系统提示词教的路（给自己排班、把项目活派给子会话）全在它的脚本里，而那两段是按「它在不在这份技能清单里」决定写不写的。名单一旦能被清空，要么两段提示词教模型用不存在的东西，要么干脆消失。所以三条路一起堵：①`loadSelectedGlobalSkills()` 无论调用方传的名单里有没有它都并进来（会话的工具枚举、`<available_skills>`、`/skill`、`available=true` 都走这里，用户级同名覆盖仍按原优先级生效）；②`PUT /api/skills/global` 经 `withRequiredSkills()` 落盘时一定留下它（旧配置 / 旧备份里没有它，下一次保存任何勾选就补回来）；③`GET /api/skills?scope=global` 经 `withoutRequiredSkills()` 把它从设置页列表里去掉——用户看不到它的行和开关，「内置」分组计数也随之少 1。它不写回会话上的 `globalSkillNames`（对账比较的仍是配置文件里的名单），所以不会让每轮都重建工具集。技能详情接口（`/api/skills/content`）不拦：按名读说明书仍可用。以后再加强制 skill 在 `requiredGlobalSkillNames` 登记，三条路自动跟上。

`quickforge-api` 是本项目自己的 skill：`SKILL.md` 讲什么时候用、哪些端点绝对不给出口，`scripts/qf-api.mjs` 是零依赖的最小客户端（每个子命令映射一个写死的端点，不接受任意 method/path），`references/endpoints.md` 是白名单速查。它能成立的前提是 `server/runtime-info.mjs`：`server/index.mjs` 在 listen 回调里 `setRuntimeInfo()`，`toolRunCommand` 再通过 `buildChildProcessEnv(context)` 给每个子进程注入 `QUICKFORGE_API_BASE` / `QUICKFORGE_SESSION_ID` / `QUICKFORGE_PROJECT_ID` / `QUICKFORGE_WORKSPACE_ROOT`。运行时信息只存进程内存不落盘——dev 与正式实例、自定义端口共用同一个文件只会互相覆盖。详见 [QuickForge 本地 API Skill](../../architecture/quickforge-api-skill.zh-CN.md)。

**功能**:
- `listGlobalSkillSummaries()` / `listProjectSkillSummaries()` — 技能列表
- `loadSelectedGlobalSkills()` / `loadSelectedProjectSkills()` — 按选择加载
- `mergeSkills()` — 合并全局和项目 skills
- `filterKnownGlobalSkillNames()` / `filterKnownProjectSkillNames()` — 保存勾选时的白名单过滤，第三个参数是「当前已启用名单」：只挡从没启用过的野名字，**已启用、此刻却解析不出来**的名字要保留。SKILL.md 正被写到一半、文件被占用、插件临时停用，loader 都把它当成不存在；若照样整表覆盖，用户保存任意一次勾选（甚至只是清空）就会把它永久关掉，故障恢复也回不来
- `readSkillResource()` — 读取技能资源文件
- `summarizeSkills()` — 导出的摘要函数（剥离 instructions/rootDir/location），`/api/skills?available=true` 合并视图与 `loadSkillToolContext` 共用同一口径
- Skill 验证：标准 Skill 必须以目录内固定入口 `SKILL.md` 提供非空正文；其 frontmatter `name` 是唯一权威 ID，会按 `trim + lowercase` 归一化并继续执行 slug/长度校验，Skill 目录名可与该 ID 不同。同名发现与覆盖均按 canonical `name` 判断，资源仍从实际 Skill 目录读取；`description` 仍需非空且不超过 1024 字符。配置中的 `SDD` 和工具调用 `activate_skill({ name: 'SDD' })` 会匹配 frontmatter `name: SDD` 归一化后的内部 `sdd`；面向用户的名称应使用 `metadata.displayName`（兼容 `metadata.title`），而不是依赖目录名或改变 canonical ID。旧 `skill.json` fallback 规则保持不变。
- 会话消费（实时生效契约）：`createAgent` 把 `config.globalSkills` 与 `projects[].skills` 快照到会话（`sessionSkillsContext` 是唯一读取口，`activate_skill`/`read_skill_resource` 枚举、`<available_skills>` 目录、`/skill` 列表与 subagent 继承共用该视图）；每个轮界由 `agent-session-lifecycle.mjs` 的 `refreshSessionRuntime` 重新对账（`readProjectConfig` 走 mtime+size 缓存，无变化时成本为一次 stat），选择变化才重建 system prompt 与工具集——设置页开关后**下一轮立即可用**，无需新开会话或重启。启用插件的启停路径另有 `refreshAllSessionTools` 即时重建。

### mcp/ — MCP Client 集成

**用途**: 管理全局 MCP Server，并把 MCP tools 适配为 QuickForge Agent tools。Playwright 仅预置普通 stdio 配置，复用现有连接、审批和设置界面，不包含额外 runtime 或浏览器管理。全栈内置 `browser`（见下）经进程内 `InMemoryTransport` 直连 `server/browser/` 宿主，桌面端、npm CLI、Web 与局域网端统一可用。

**核心文件**:
- `mcp/tool-name.mjs` — MCP server canonical 规则与工具名 sanitize/encode/parse helper；registry 生成名称与 context usage 严格回退判定共用，避免规则漂移。
- `mcp/config.mjs` — MCP Server 配置读写和校验，配置存放在独立的 `mcp` store（`config/mcp-servers.json`，内部 key 仍为 `mcpServers`）；兼容 `mcpServers` JSON 导入、`type`/`transport` 和远程 `headers` 配置；通用内置项有两个：`browser`（全栈默认启用，经 `InMemoryTransport` 直连进程内 `server/browser/`，自动清理旧配置中残留的 `desktop-browser` 项，拒绝删除与 upsert 返回 409，支持启停）与 `playwright`（默认关闭的 stdio 预置，读取不写 store，已有同名配置完整优先，拒绝删除返回 409）。启停某内置项时仅按需物化该单项（`withSingleBuiltinServer`），避免在接近 50 项上限时挤掉用户自定义服务。
- `mcp/registry.mjs` — stdio/SSE/Streamable HTTP 连接生命周期、工具发现、工具调用转发、关闭清理；支持全量刷新（`refreshMcpConnections`，对 error 状态有重试退避；可选 `reconnectDisconnected:true` 让 `disconnected` 连接也走 delete+close+重连，供后台刷新恢复被动断开的 server）和单 server 强制重连（`reconnectMcpServer`，绕过退避）；`createMcpToolDefinitions` 可选 `waitForConnections:false`：立即用当前连接快照（仅已连接 server）生成定义并 fire-and-forget 后台刷新；`subscribeMcpToolsetChanged(callback)` 返回退订函数，每次刷新完成后比较已连接 server 工具集签名（`${serverName}::${toolName}` 排序 join），变化时通知订阅者（无订阅者只更新基线）；single-flight 刷新期间 options 以首个调用方为准；连接、工具发现或工具调用超时后会取消请求并关闭异常 transport，后续调用再重连。工具定义会把 MCP `annotations` 原样透传（供审批分层使用），并导出 `isReadOnlyMcpTool(name)`：按当前连接读取 `annotations.readOnlyHint`，缺失或未连接一律按非只读处理。
- `routes/mcp.mjs` — `/api/mcp/servers`（列表与 upsert 单个）、`/api/mcp/reconnect/:name`（单 server 重连）、启停开关与删除等管理接口。

**行为约束**:
- 仅在 **Windows 服务端**额外派生默认关闭的 [`windows-mcp`](https://github.com/CursorTouch/Windows-MCP/tree/v0.9.1) 预设，已有同名配置优先。要求交互式 Windows 桌面和 PATH 中可用的 `uvx`，启用后由 `uvx --python 3.14 windows-mcp@0.9.1 serve --transport stdio` 拉起（可能下载解释器和依赖，连接上限 120 秒，超时后可手动重连）。默认 `--language auto`、`ANONYMIZED_TELEMETRY=false`，`--tools` 仅开放 `Snapshot,Click,Type,Scroll,WaitFor,ControlStatus`。使用文本控件树而非截图，完成后调用 `ControlStatus(release=true)`；用户可按 `Ctrl+Alt+Shift+Backspace` 接管。预设不是沙箱，能读桌面文字并模拟输入，启用后全局持久生效，沿用现有 MCP 审批，停用开关可断开服务。
- 当前支持 `stdio`、`sse` 和 Streamable HTTP (`http`) transport。Playwright 预置命令为 `npx -y @playwright/mcp@latest`，不追加浏览器参数（上游默认可见窗口）；设置卡片以中性“内置”标签标记，禁用删除按钮，仍可编辑、启停、重连；服务端同时拒绝删除，不能仅通过绕过 UI 删除预置服务。后端机器需有 Node/npm，首次启动通常需要网络，缺少浏览器按上游提示处理；npm/Desktop 不捆绑 Playwright 或浏览器，不提供离线保证。
- MCP 工具注入时使用 `mcp__{serverName}__{toolName}` 命名空间，避免和内置工具重名。
- YOLO 关闭时，MCP 工具调用默认需要用户审批；声明了 `annotations.readOnlyHint: true` 的只读工具（如桌面浏览器的 `snapshot` / `screenshot` / `wait_for`）自动放行——连续读页面不该反复打断用户，否则用户会改开完全访问，反而更不安全。注解缺失或 server 未连接时仍按需要审批处理。YOLO 开启时一律允许直接调用。
- restore 非阻塞 MCP：`POST /api/agents/:id/restore` 及经 `restoreAgent` 的回落入口（state/messages/status/SSE）以连接快照构建 MCP 工具，不等待（重）连接；`waitForConnections:false` 触发的后台刷新会以 `reconnectDisconnected:true` 重连被动断开的 server，工具集签名变化时通知订阅者（agent-manager 据此重建活跃会话工具），配合服务启动后的 MCP 预热共同保证恢复会话最终拿到完整工具集。

### plugins/ — Agent 能力插件系统

**用途**: 发现本地 QuickForge 插件，并把插件声明的 Agent 能力接入 QuickForge。插件系统定位为 Agent 能力包，而不是传统 IDE UI 插件：未来同一 manifest 会统一承载 Skills、Commands、Hooks、Tools/MCP、Agent/Subagent、LSP、Monitors、Context、Permissions 和 Audit。当前 V1 已落地 `contributes.tools`、静态 `contributes.skills` 和静态 `contributes.commands`。

**核心文件**:
- `plugins/manifest.mjs` — `plugin.json` 解析、校验、工具命名规范和静态 skills/commands 路径贡献规范；后续扩展更多 capability。
- `plugins/loader.mjs` — 动态加载插件入口 `index.mjs` / `main` 并调用 `createPlugin(context)`；入口内容哈希作为 ESM reload token，插件可选实现 `dispose()` 参与实例替换清理。
- `plugins/registry.mjs` — 插件搜索、启用状态、配置、缓存、事务式实例替换、非内置插件卸载删除（`deletePlugin`，先释放运行实例并校验目录位于非内置搜索根内再删除磁盘目录与清理 `plugins.json` 残留条目）、工具定义和工具调用转发；普通状态查询复用缓存，显式 reload 或配置/启停/删除变更才刷新，刷新失败时保留上一健康实例。返回状态含 `bundled` 标记区分系统内置与外部插件；内置插件规范名称为 `documents`、`presentations`、`spreadsheets`、`inline-cards`，旧 `openai-*` 配置会一次性迁移，且新名称配置优先。
- `routes/plugins.mjs` — `/api/plugins`、启用/禁用、配置、reload 和 `DELETE /api/plugins/:name`（需 app client 鉴权，内置插件返回 409）API。
- `plugins/ui-schema.mjs` — 声明式 UI 的节点 DSL 校验与限额（13 种白名单 type、剥离 `style`/`className`/`html`、单 slot 20 顶层/200 总节点/深度 6/64KB），并维护 slot → `ui:*` 权限映射；`plugins/manifest.mjs` 在 apiVersion 2 归一化 `contributes.ui` 并计算不含绝对路径的 `uiDigest`。
- `plugins/audit.mjs` — `plugin-audit` root-array store（滚动 300 条），记录每次 UI action 的 slot/action/结果/耗时/拒绝原因。
- registry 增加 `getUiSnapshot()`（`getSlots` 产出的节点按 2s TTL 缓存，`refreshPlugins` 与成功动作都会失效；元信息与 KV 每次现算）、`dispatchUiAction()`（action 白名单 400、缺权限 403、单插件并发 4 返回 429、返回节点二次校验失败则丢弃）与 `getPluginKv`/`setPluginKv`（每插件 64KB、单值 8KB，存在 `plugins.json` 的 `kv` 段，不新增文件也不迁移）；UI hook 的超时由 `loader.mjs` 在调用边界上包（`handle` 5s → 504、`getSlots` 2s → 回退静态节点），registry 不重复计时；只有声明了工具或 UI 的插件才会被实例化。
- `routes/plugins.mjs` 增加 `GET /api/plugins/ui`（冷加载快照）、`POST /api/plugins/:name/ui`（动作，需 app client 鉴权）、`GET|PUT /api/plugins/:name/kv`、`GET /api/plugins/audit`、`GET /api/plugins/:name/assets/*`（仅声明 panels 的插件、仅插件目录内、仅白名单静态类型）。
- 前端 `src/lib/plugin-ui-client.ts` 维护单一快照 store + 独立 toast 队列；`src/components/plugins/PluginSlot.tsx` 是白名单渲染器（未知 type 渲染 null、`ErrorBoundary` 兜底、空贡献不渲染外壳），`PluginFrame.tsx` 用 `sandbox="allow-scripts"`（**不加** `allow-same-origin`）承载 L2 面板，postMessage 只放行 `kv.get`/`kv.set`/`notify`/`callTool` 并校验 `event.source`（`callTool` 由 `src/lib/plugin-ui-bridge.ts` 限制为本插件自有工具，再交给 `/api/tools/:name` 的既有门禁）。
- 插件只能插入固定 slot（`composer.actions` / `session.header` / `sidebar.footer`），不能改写宿主界面；行为类扩展走服务端 hooks，不做 CSS 注入与选择器 patch。
- 内置技能 `skills/plugin-creator/`（SKILL.md + manifest/ui-slots/examples 参考 + `scaffold-plugin.mjs` / `validate-plugin.mjs`）用于创建与本地校验插件。
- 可拔插特性能力（`contributes.features`）：`manifest.mjs` 解析插件声明的 `features` 字符串数组，`registry.mjs` 维护递增 `pluginsRevision` 与 `getEnabledPluginFeatures()` / `isPluginFeatureEnabled()`，`routes/plugins.mjs` 暴露 `GET /api/plugins/features` 并在启停/重载时通过全局 SSE 广播 `plugins_changed`；活跃会话通过 `reconcileSessionRuntimeConfig` 监测 `pluginsRevision` 自动热刷新系统提示词。
- 内置可拔插插件 `plugins/inline-cards/`（默认开启，`contributes.features: ["inline-cards"]` + `skills/inline-cards/SKILL.md`，依赖 `simple-intelligent-ui`）：开启后在 `system-prompt.mjs` 注入精简 `<inline_cards>` 速查（明确与 `ask_user` 的边界），前端 `AssistantMessage` 通过 `src/lib/plugin-features-client.ts` 与懒加载 `src/components/chat/inline-cards/InlineCardContent.tsx` 流式渲染内联卡片（`src/lib/inline-cards-parser.ts` 保护普通代码围栏防止误劫持），后端 `server/inline-cards/`（`parser.mjs` / `repository.mjs` / `service.mjs` / `submission.mjs`）配合 SQLite v23 `session_inline_cards` 表（外键随会话级联清理）与 `/api/agents/:id/inline-cards/*` 路由实现草稿按字段增量保存、CAS 版本防冲突提交冻结、结构化紧凑回执气泡（`details.inlineCardSubmission`）与草稿附言合并、排队提示与失败重试（`retry-dispatch`）、SSE `inline_cards_updated` 同步、下轮静默修改上下文注入以及会话压缩保真摘要。

**行为约束**:
- 当前 V1 支持 `<quickforge>/plugins`、`~/.quickforge/plugins`、`~/.agents/plugins` 和 `<project>/.quickforge/plugins` 本地目录发现；同名插件优先级为 `project > user > shared-user > builtin`。
- 插件工具注入时使用 `plugin__{pluginName}__{toolName}` 命名空间。
- 启用插件贡献的静态 Skills 会自动参与项目 Agent 的 available skills catalog；启用插件贡献的静态 Commands 会自动参与项目 slash command 发现。
- 首版插件是本地可信 Node.js ESM 代码；manifest 权限目前用于展示和后续强校验，不提供完整沙箱。
- 详细架构见 `docs/architecture/agent-plugin-system.zh-CN.md` 和 `docs/architecture/plugin-system.zh-CN.md`。

### terminal/ — 本地交互式终端

**用途**: 基于 `node-pty` 管理多开终端会话，并通过 WebSocket 连接前端 `xterm.js` 面板。

**核心文件**:
- `terminal/terminal-manager.mjs` — PTY 创建、输入输出转发、REST/WS 输入写入、resize、会话上限、断线保留和关闭清理。已连接的终端不会因为无输入输出而自动销毁；最后一个客户端断开后默认保留 30 分钟，便于页面刷新、休眠恢复或前端重连。
- `routes/terminal.mjs` — `/api/terminal/capabilities`、`/api/terminal/sessions`、`/api/terminal/sessions/:id/input` 和 `/api/terminal/sessions/:id/ws`。
- `routes/system.mjs` — 系统状态、服务重启、关于信息和 QuickForge Runtime 更新 API；`GET /api/system/update/check` 检查 npm 分发的 Runtime 版本（非阻塞状态快照：立即返回 checking/ok/error，registry 后台刷新，弱网失败不再 500，前端 `src/lib/update-check-poll.ts` 轮询），`POST /api/system/update` 仅允许 localhost 请求并要求 `x-quickforge-action: update`，会启动外部 `update-supervisor.mjs`，让当前服务退出后再执行全局 npm 更新并自动重启；Desktop 客户端更新不走该 npm 更新入口，而是通过 GitHub Releases / 桌面包分发。

**PTY 运行时加载**:
- `loadPty()` 优先加载仓库自带的 vendored 运行时 `vendor/node-pty/lib/index.js`（约 5MB，含 win32-x64/arm64、darwin-x64/arm64 四平台预编译，由 `scripts/vendor-node-pty.mjs` 从 node-pty devDependency 同步生成，来源版本记录在 `vendor/node-pty/VENDOR.json`）；失败时回退 `require('node-pty')`（如用户自装），两者皆不可用时 capabilities 返回 503 降级，报错文案见 `PTY_UNAVAILABLE_MESSAGE`。
- vendored 目录带 `{"type":"commonjs"}` package.json 标记（仓库根是 ESM），布局与上游一致（`lib/` 与 `prebuilds/<platform>-<arch>/` 为兄弟目录，`lib/utils.js` 的 `loadNativeModule` 按相对路径解析），二进制为 N-API 构建，跨 Node 版本 ABI 稳定，无需安装期编译。
- 上游 node-pty 1.1.0 未提供 Linux 预编译：Linux 上终端依赖外部安装 node-pty（npm 包已不再自动安装该依赖），缺失时优雅降级；win32/darwin 开箱即用。macOS 上 node-pty 会直接 `posix_spawn` 执行 `prebuilds/darwin-*/spawn-helper`，因 Windows 打包的 tarball 会丢失可执行位，`loadPty()` 成功加载 vendor 后经 `ensureVendoredSpawnHelperExecutable()` 在 darwin 上自愈补执行位（git index 已对这两个文件标记 100755，Windows 重新生成后需重设，见 vendor README）。
- 许可合规：上游 MIT `LICENSE` 与 `licenses/` 下的 winpty/conpty 第三方文本随 vendor 目录分发。

**安全边界**:
- 终端接口强制仅允许 localhost 访问；LAN 分享和共享会话页面不能访问。Windows Desktop 默认启用本地终端。
- 终端运行在本机用户权限下，不是沙箱；默认 cwd 为当前项目目录。
- `QUICKFORGE_TERMINAL=0` 可关闭终端，`QUICKFORGE_MAX_TERMINALS` 可调整最大会话数；`QUICKFORGE_TERMINAL_RECONNECT_MS` 可调整最后一个客户端断开后的 PTY 保留时间，默认 30 分钟。
- 终端 Shell 配置保存在 `settings` store 中：系统会按平台和可执行文件可用性自动识别常见内置 profiles（Windows: cmd/PowerShell/pwsh；macOS/Linux: zsh/bash/fish/sh/pwsh），`terminalShellProfiles` 仅存放自定义 profiles，`defaultTerminalShellProfileId` 存放默认 profile；兼容旧的 `terminalShell` 字段。
- `QUICKFORGE_TERMINAL_SHELL` 优先级最高，会覆盖 UI 中的默认 profile 和新建终端时选择的 profile。

### update-supervisor.mjs

**用途**: 设置页一键更新的外部更新器。由当前后端以 detached 子进程启动，等待旧服务退出后，在数据目录下执行 `npm install -g <package>@latest`，将 npm 输出写入 `~/.quickforge/logs/update-*.log`，成功后重新启动后端服务。这样避免 Windows 上“运行中的服务更新自己”导致安装目录文件被占用。重启服务时传入的 `serverCwd` 是调用方的真实工作目录（不是 `projectRoot`）：打包版 `server/` 在 `app.asar` 内，归档路径不能当子进程 `cwd`。

### share-store.mjs (443 行)

**用途**: 对话分享的持久化和访问控制。

> F10 现状（单路径权威）：全部读写经 `share-repository`（SQLite 单事务 + CAS），没有 JSON 读写分支、没有 phase 路由、也没有 mirror 物化；维护锁持有期间写返回 423。API shape 不变。

**功能**:
- `createConversationShare()` — 创建或更新同一会话的固定分享链接
- `listConversationShares()` — 列出当前实例全部或指定会话的分享
- `revokeConversationShare()` — 停用分享并清除已有认证令牌
- `restoreConversationShare()` — 以新的有效期恢复分享，旧 Cookie 不会重新生效
- `updateConversationShareExpiration()` — 修改仍有效分享的到期时间
- `updateConversationShare()` — 编辑分享的权限、密码和有效期；修改/取消密码后旧 token 失效
- `deleteConversationShare()` — 永久删除分享记录
- 分享停用、永久删除、被替代或到期时，已建立的共享 SSE 连接会立即/按时关闭
- 密码哈希验证（scrypt）
- 令牌认证（7天有效期）
- 口令保护

### conversation-compaction.mjs (426 行)

**用途**: 对话历史压缩。使用 AI 将长对话压缩为精炼摘要。

**提示词（全英文）**: `COMPACT_SYSTEM_PROMPT` 是英文系统提示词（角色定位 / 目标 / 必须保留的信息 / 输出要求 / 固定九段结构 `# Compact Conversation Summary`），用户消息模板同样是英文（`Below is the conversation history that is about to be replaced by a summary...` + `<conversation_to_compact>` 包裹的 transcript）。提示词本身不随界面语言变化，只有**输出语言**按「与原对话主要语言一致」跟随会话；这样中文会话得到中文摘要正文、英文会话得到英文摘要，而提示词不与模型的目标语言互相干扰。

**不再做任何截断**: transcript 构造（`formatMessageForTranscript` / `buildTranscript` / `safeJson`）已移除全部长度上限。此前的三层截断是「单条消息 10000 字符（掐头留尾）」「整个 transcript `min(160000, max(12000, contextWindow × 1.6))`」「工具调用参数 2000 字符」。它们最伤的正是压缩存在的场景——已经把大文件/长日志贴进对话的会话，中段事实会在摘要里静默消失。现在的取舍是「宁可让 provider 因为请求过大而报错」：报错会经 `auto_compact_failed` 明确暴露，而不是产出一份看不出来不完整的摘要。仍然保留的结构性替换只有 `[image omitted: mime]`、`[attachments omitted: N]`（内容本身无法以文本上送），以及逐条 `redactSensitive()` 的**定点**脱敏（`sk-*` / `AKIA*` / `AIza*` / `Bearer *` / `key=value` 形式），脱敏是替换而非截断，因此不损失其余正文。

### ai-http-logger.mjs (452 行) / ai-provider-options.mjs

**用途**: 服务端 → 模型供应商 API 的流包装层。`streamSimpleWithAiHttpLogging` 包装 pi-ai `streamSimple`：AI HTTP 日志（`QUICKFORGE_AI_HTTP_LOG`，AsyncLocalStorage trace + header 脱敏 jsonl）与流超时治理。默认首个实质事件（任意非 `start` 流事件，包括 text/thinking/toolcall delta）等待 90 秒；产出实质内容后 idle 预算为 3 分钟，total 硬上限为 20 分钟。仅首个实质事件前的 idle 超时会透明重建底层流，`MAX_STREAM_RETRIES=2`：每次尝试使用独立 AbortController（换流时打断上一次挂起连接，total timeout 跨尝试共享且不重置）、对外吞掉重试流的重复 `start`，`result()` 等待者跟随当前流迁移；重试进度经 `options.onStreamRetry` 上报 attempt/maxAttempts，新流首个实质事件上报 `recovered:true`，前端按动态上限显示「模型连接重试中… n/2」。一旦已有实质内容，后续 idle 直接失败且不重建；用户 parent signal 已 abort、total timeout 或重试额度用尽也不重试。显式 `idleTimeoutMs` / 兼容 `deadlineMs` 仍令首事件与后续 idle 两档同值，但不改变已有内容后不重试的规则。超时按原路径报 `AI stream idle/total timeout after Xms` 并中止 Provider signal；openai SDK 层的 `maxRetries=3` + 120s timeout 只覆盖请求建立阶段，流建立后的挂死由本层负责。`ai-provider-options.mjs` 另导出同步等待场景的 4 个 total 预算常量（`AI_TEST_CONNECTION_TOTAL_TIMEOUT_MS`=60s、`AI_AGENT_PROFILE_FILL_TOTAL_TIMEOUT_MS`=3min、`AI_SCHEDULED_TASK_PARSE_TOTAL_TIMEOUT_MS`=2min、`AI_GIT_COMMIT_MESSAGE_TOTAL_TIMEOUT_MS`=2min），由上述 4 个路由接口的 options 显式传入。

### auto-compaction.mjs

**用途**: 自动上下文压缩。读取 `settings['auto-compact-settings']`，在 Agent 每次请求模型前按压缩后的有效上下文估算占当前模型 `contextWindow` 的比例；token 统计复用 `@earendil-works/pi-agent-core.estimateContextTokens()` / `estimateTokens()`，模型 `contextWindow` 和 assistant `usage` 来自 `@earendil-works/pi-ai`，占用按上报用量口径（`inputTokens / contextWindow`，其中 `inputTokens` 含上一条回复的输出与缓存 token）计算，真实请求的 max_tokens 由 pi-ai `clampMaxTokensToContext` 按窗口收缩，统计不再额外预留未来输出 token；用量未知（`inputTokens <= 0`）时阈值判断直接返回、不触发压缩；阈值判断通过 QuickForge 百分比配置转换为 reserve tokens 后复用 `pi-agent-core.shouldCompact()`；超过阈值时生成滚动摘要。后端同时在 session state 中返回同一口径的权威 `contextUsage`，聊天底部上下文百分比只展示该值；压缩完成后立即丢弃摘要前旧请求留下的 provider usage 基线，此时占用进入未知状态（前端沿用上一次上报值并标注时效），待压缩后新的 assistant usage 到达再恢复 provider 统计，百分比随即反映压缩结果。自动压缩触发只发生在下一次模型请求前，判定关卡见下文「自动压缩触发关卡」；除上面这些结构性前置外**没有人工确认或节流门槛**：不再有最小源字符数（旧 `minSourceChars=1600`；`conversation-compaction.mjs` 内部的 `MIN_SUMMARY_SOURCE_CHARS` 地板也已整段删除，`compactConversation` 唯一跳过条件是没有可压缩消息序列，手动 `/summary` 同样没有字符数下限）、30 秒压缩间隔——只要占用过阈值且自上次压缩后有新消息就会再次压缩（`not_enough_new_messages` 是结构性检查：没有新内容就没有可滚动并入摘要的增量）。**压缩不再询问用户**：它不是需要授权的动作（历史不删除、只是发给模型的那份变短），所以 `requireConfirmation` 设置、`awaiting_confirmation` 阶段、审批队列与 `lastAutoCompactAt` / `lastAutoCompactRejected` 字段一并删除，旧存储里的 `requireConfirmation` 值由 normalizer 丢弃；压缩期间只显示「正在整理上下文」，不提供取消（要停就停整个 run）。手动 `/compact` 不看 80% 阈值：压缩全部当前历史，单轮短历史也会压缩。完整 messages 仍持久化并展示在 UI 中；方案 B 之后 Agent loop 从最后一条压缩摘要消息开始读上下文，压缩点本身是 messages 里的一条 role:user 消息（details.quickforgeCompaction），界面按它的下标渲染分割线，回滚删掉它即撤销压缩。**压缩点锚定在压缩发生那一刻的消息数组末尾**：到那一刻为止的全部历史（含本轮已执行完的 tool 调用与当前用户请求）都并入摘要，之后产生的新消息天然排在线下方——与排队消息被消费时插入数组尾部的位置逻辑一致，只是渲染成时间线分割线而不是消息气泡。当前用户请求由摘要承载（COMPACT_SYSTEM_PROMPT 要求保留 user's final goal 与 current task state），不在线下重复保留；压缩刚完成时线在列表末尾、下方暂时为空，直到下一条流式消息出现，这是接受的过渡态而非缺陷（曾用 `AUTO_COMPACT_MIN_TAIL_USER_TURNS=1` 把切点前移到当前用户回合起点来回避它，代价是线被抬到用户消息上方、远离压缩实际发生的位置，已移除）。`keepRecentTurns` 设置（含设置页输入行、notice/审批事件字段与持久化投影）与 `resolveAutoCompactTailStart` / `tailStartForRecentTurns` / `DEFAULT_MAX_TAIL_CHARS` 一并删除；旧存储里的 keepRecentTurns 值由 normalizer 丢弃。run 内压缩后 pi-agent-core 的 loop 快照（run 启动时的 `state.messages.slice()` 副本）不含摘要消息，`compactionSnapshotShift()` 检测「state 恰好比传入数组多一条、且摘要正好在 compactedUpToIndex-1」后由 `compactedUpToIn()` 把派生下标平移回快照坐标，保证同 run 后续模型调用的上下文 = 摘要 + 线后全部新消息（第一条尤其不能丢）。快照里若还留着 run 启动前的旧摘要，`summaryIndexInMessages()` 会忽略它、改用 state 里的当前摘要，否则新摘要不生效，上下文不降并在下一次请求前重复压缩。

**自动压缩触发关卡（每次模型请求前）**: 触发点是 pi-agent-core 的 `streamAssistantResponse()`（内部调用 `config.transformContext`），由 `agent-manager.mjs` 的 `transformContext: (messages, signal) => transformSessionContext(session, messages, signal)` 接到 `maybeAutoCompactSession()`。所以它**不是定时器、也不是回合结束时结算**：一轮对话里每调一次工具就要再请求一次模型，每次都要完整过一遍关卡。开关与阈值来自 `settings['auto-compact-settings']`，默认 `{ enabled: true, thresholdPercent: 80 }`，`normalizeAutoCompactSettings()` 把阈值 clamp 到 50–95（因此「调到 100」不等于关闭，只能关 `enabled`）。`maybeAutoCompactSession()` 按顺序短路，任一条命中即返回 `{ compacted: false, reason }`：

| # | 关卡 | 跳过 reason |
|---|---|---|
| 1 | `session.autoCompacting` 为真（上一次压缩还没收敛） | 无，静默返回（此时**不**消费强制标记） |
| 2 | 传入 signal 已 abort | `aborted` |
| 3 | 取走一次性强制标记 `session.forceCompaction`（见下条「会话主动压缩」） | 无；取到则第 6–7 关的阈值判定整段跳过 |
| 4 | 设置为 `enabled: false` | `disabled`（**强制请求也不越过**：关掉自动压缩是用户对自己的上下文说的话） |
| 5 | 当前模型没有 `contextWindow` | `missing_context_window` |
| 6 | `inputTokens <= 0`（没有可用的上报用量） | `unknown_usage`（不打 info，只在首次打一条 warn） |
| 7 | `inputTokens / contextWindow < thresholdPercent` | `below_threshold`（最常见；这条不打 info 日志） |
| 8 | `hasNewMessagesSinceCompaction()` 为 false（压缩点之后没有新内容） | `not_enough_new_messages` |
| 9 | `buildCompactionSourceMessages()` 结果少于 2 条 | `not_enough_history` |

第 5–7 关由 `context-usage.mjs` 的 `evaluateContextCompactionGate(usage, thresholdPercent)` 一次判定，返回 `{ shouldCompact, reason }`（reason 就是表中那三个值）；`maybeAutoCompactSession()` 只负责把 reason 透传出去，**不再用 token 数二次推断原因**——早先 `below_threshold` 盖住 `unknown_usage` 就是二次推断造成的。阈值换算在该函数内部：阈值转成 reserve tokens 后复用 `pi-agent-core.shouldCompact()`，只算输入、不含预留输出。全部关卡通过后才置 `session.autoCompacting = true`、发布 `summarizing` notice 并调用 `compactSessionInPlace()`；`finally` 无论成功、跳过还是抛错都清 notice 并复位 `autoCompacting`（这是旧设计「卡在正在整理上下文」的修复点）。

**会话主动压缩（第 3 关的来源）**: `requestForceCompaction()` 只写一个 `{ reason, requestedAt }` 标记，`takeForceCompactionRequest()` 取值的同时清空并对超过 `FORCE_COMPACTION_TTL_MS`（10 分钟）的标记作废——登记后如果这一轮没走到下一次模型请求（被中止、被关闭），它不该在几小时后的某个 run 上突然生效。强制路径与阈值路径的唯一差别是第 7 关不判定，**第 8–9 关照旧**（没新内容、没足够历史就白花一次模型调用），摘要 reason 记为 `agent_compact`、引导语换成 `FORCE_COMPACT_SUMMARY_INTRO`（要求留住任务状态、未决问题与下一步，因为它发生在工作途中而不是收尾时）。副作用是这类会话在 `unknown_usage`（还没有供应商上报用量）时本来永远不会被压——强制请求是它唯一的出口。

**只有主会话 Agent 会自动压缩**: 全仓只有 `agent-manager.mjs` 主会话 Agent 构造处挂了 `transformContext`。`run_subagent` 的子 Agent、`run_workflow` 内的 Agent、后台/headless 临时 agent 都**不压缩**——它们没有这条 hook，长任务会直接撞模型窗口报错。给子 Agent 加压缩不是接线问题：它们的 messages 不持久化、没有滚动摘要的落点。

**压缩后不会立刻重压（第 7 关的作用）**: 压缩完成后紧接着的下一次检查里，第 7 关必然拦下——压缩点之后既没有更长的数组（元数据 `sourceMessageCount`），也没有时间戳晚于压缩时刻的普通消息。否则「摘要 + 线后增量」本身仍超阈值时会无休止连压。

**压缩点判定只有一套口径（第 7 关）**: `hasNewMessagesSinceCompaction()` 与 `minimumProviderUsageIndex()` 都以「消息里的摘要」作为压缩点的权威表达——`/summary` 新建的会话与 fork 出来的压缩会话没有 `contextCompaction` 元数据，只有摘要消息。判断「压缩之后有没有新内容」的顺序是：① 元数据 `sourceMessageCount` 变长；② 存在时间戳晚于压缩时刻（`compactionCutoffMs()`：优先元数据 `compactedAt`，缺失时退回摘要消息自己的时间戳）的普通消息——摘要消息与压缩提示行（`quickforgeCompaction.kind === 'summary' | 'notice'`）不算新内容；③ 一条时间戳都没有（构造数据或很旧的会话）时退回「摘要之后是否还有普通消息」。早先这里只认元数据、对上面两类会话恒返回 true，于是没有新内容也会先空压一次；现在不会了。

**压缩流水线状态投影（`compactionNotice`）**: 该模块是压缩 UI 状态的唯一来源。`COMPACTION_NOTICE_PHASES` 只有 `summarizing` 一个可渲染阶段——压缩不经过用户决策，所以不需要决策行；`setCompactionNotice()` / `clearCompactionNotice()` 在**每一次进入与退出**（成功、跳过、抛错、取消）都发布完整状态帧 `auto_compact_state`，`null` 表示流水线空闲，因此前端不需要从事件的有无推断状态。失败刻意不是服务端持有的阶段：它由 `auto_compact_failed` 临时渲染，避免投影停在某个终态。`getSessionState()` 投影 `compactionNotice`，因此刷新页面或后加入的客户端也能看到「正在整理上下文」。`/summary` 借同一投影显示「正在总结交接上下文」：notice 多带一个 `source: 'summary'`，前端据此换文案；它不传 `usage` / `thresholdPercent`（用户主动发起，与用量无关）。`/summary` 建出的新会话不阻塞在 AI 标题上：`createAgent` 直接拿 `Compacted: 原标题`（已带前缀则不重复叠加）与 `titleSource: 'fallback'` 建会话，标题补写交给 `scheduleSessionTitleGeneration()` 用干净的摘要正文（`generateAiTitle` 对 `userText` 同样裁到 2000 字）后台完成，晚到的标题由 `titleGenerationId` 守卫丢弃，用户在此期间手动改名优先。`/summary` 的摘要输入与 `/compact` 同一口径：优先沿用 `contextCompaction` 元数据或消息列表里最后一条摘要消息加增量；若压缩点之后没有新消息或待压区间只剩既有摘要一条（如刚压完再 `/summary` 或 `/summary keep=1` 只有一轮新消息），直接复用现成摘要建新会话（不报错、不重压、不发 `summarizing` 提示）；同步即可判定的历史不足也提前跳过不发提示。通知里的「原 N 条消息」与降幅仍按整段原文算（`approximateMessagesChars(originalMessages)`），否则条数会跟着输入范围缩小。旧实现的 `awaiting_confirmation` 阶段、`AUTO_COMPACT_DECISION`（`approved` / `declined` / `timed_out` / `unavailable`）、`approve-auto-compact` / `reject-auto-compact` 两个路由、`pendingAutoCompactApprovals` 队列、`createAutoCompactApprovalPromise()` 与前端 `ContextCompactionDecisionRow` 已整体删除。"

**压缩历史（`contextCompaction.history`）**: 滚动压缩每次只把「上一版摘要 + 上次切点之后的增量」交给模型，所以一次长会话会压缩多次。`compactSessionInPlace()` 因此**追加**一条历史记录而不是覆盖单值——`session.contextCompaction` 的顶层字段仍是**最新一次**（`summaryMessage` / `compactedUpToIndex` / `compactedAt` 供上下文口径与旧客户端使用），同时 `history[]` 保留每一次的 `{ compactedAt, occurredAtIndex, boundaryIndex, summaryMessage, sourceMessageCount, usageBefore, thresholdPercent }`。**历史不设条数上限**：每次压缩都是一段独立过程，截断会让第 N 次之后的记录凭空消失（代价是 `body_json` 随压缩次数线性增长，记录自带当次摘要）。压缩点锚定之后 `occurredAtIndex` / `boundaryIndex` 恒为同一处：压缩发生那一刻的数组末尾（= 摘要消息的插入下标），界面位置完全由这条消息在数组里的下标决定，history 只剩时间线与用量诊断用途。`body_json` 保存完整对象，因此该字段不需要表结构迁移；`server/session-state-service.mjs` 的 `applyMetadataToState()` 在元数据投影（扁平子集，无摘要与历史）覆盖 state 时会保留 body 侧的 `summaryMessage` / `history`，避免改标题、置顶这类元数据写入把历史降级掉；分享页 `sanitizeContextCompaction()` 对每条历史摘要同样执行消息脱敏。

**Bot 轮次自动原地整理（`maybeAutoCompactBotSessionByTurns`）**: Bot 遵循「一个 bot 一条固定 `bot-*` 会话」契约，不走前端 `/summary` fork 新会话。当 `settings['turn-summary-settings'].enabled` 开启时，`agent-run-events.mjs` 的 `afterBotTurnPersisted()` 在 `bot-*` 会话正常落库且 `activePromptPromise` 退出后调用 `maybeAutoCompactBotSessionByTurns()`：统计最近一次摘要后的对话轮次（`countTurnsSinceLastCompaction`，含人工消息与心跳，排除摘要/Goal 续跑/后台通知），达到 `suggestedTurns`（默认 40）后不需用户同意直接复用 `compactSessionInPlace` 原地收拢上下文（`reason: 'bot_turn_auto_compact'`），不受 80% 自动压缩开关阻断；等待设置期间被新轮次抢占或会话回收则中止，压缩失败恢复 `idle` 并记本轮尝试水位防死循环（下一轮到来自动恢复重试）。


### context-references.mjs

**用途**: `@` 文件引用（`contextReferences`）的服务端校验与提示合成，被 `agent-manager.mjs` 的 `runPrompt` 与 `routes/agent.mjs` 复用。

**导出**:
- `MAX_CONTEXT_REFERENCES`（=8）/ `CONTEXT_REFERENCES_DETAILS_KEY`（=`'contextReferences'`）— 引用上限与用户消息 `details` 持久化键
- `validatePromptContextReferences()` / `validateContextReferences()` — 以已恢复 session 的 `projectId` / `projectContext.workspaceRoot` 为权威校验引用：必须是 POSIX 项目相对路径（拒绝反斜杠、绝对路径、盘符、控制字符、空/`.`/`..` 段，长度 ≤1024）、普通文件、非敏感（复用 `assertSafeWorkspacePath`，含 realpath 后复查）、去重；全程 **不读取文件正文**。workspace 层错误经 `mappedWorkspaceError()` 映射为稳定错误码：`CONTEXT_REFERENCE_SENSITIVE` / `CONTEXT_REFERENCE_OUTSIDE_PROJECT` / `CONTEXT_REFERENCE_NOT_FOUND` / `CONTEXT_REFERENCE_FORBIDDEN` / `CONTEXT_REFERENCE_VALIDATION_FAILED`；形状/数量错误为 400 `CONTEXT_REFERENCES_INVALID` / `CONTEXT_REFERENCES_LIMIT`
- `contextReferencesFromMessage()` — 从用户消息 `details.contextReferences` 提取引用（retry/continue 重放路径）
- `withCanonicalContextReferences()` — 以服务端 canonical `{type:'file',projectId,path,name}` 覆盖客户端伪造的 details 后返回新消息
- `contextReferencesPrompt()` — 生成本轮 transient 提示（只列相对路径，要求相关时用 `read_file` 精确读取），可与 selectedCapabilities prompt 共存

### selected-capabilities.mjs

**用途**: 用户本轮插件选择 `selectedCapabilities` 的服务端单一规范化边界，与前端 `src/lib/selected-capabilities.ts` 使用相同规则。

**导出/语义**:
- `normalizeSelectedCapabilities()` / `selectedCapabilitySnapshots()` — 只接受数组中的合法对象与字符串字段；type 限定 plugin/skill/tool/command，pluginName/name/label/description 分别裁剪到 120/120/160/400 字符；按 `type+pluginName+name` 首项去重，保持顺序，最多 4 项。展示/持久化快照仅含 type/pluginName/name/label，description 只可保留在本轮模型临时提示中
- `selectedCapabilitiesFromMessage()` / `withCanonicalSelectedCapabilities()` — retry 从用户消息 details 读取历史快照时再次强制投影为 type/pluginName/name/label，历史 details 即使伪造 description 也会被丢弃，绝不进入 continue prompt；新 prompt 以请求体顶层 canonical 结果覆盖消息 details，空结果删除伪造/陈旧 selectedCapabilities，但保留 contextReferences 等其他 details；未知插件名不做 registry 校验，保证历史消息可继续展示
- `selectedCapabilityPrompt()` — 严格使用同一 canonical 结果生成本轮 capability prompt，不修改用户正文；`message-converters.mjs` 后续剥离全部 details，避免展示字段直接进入 LLM 正文

### custom-commands.mjs (590 行)

**用途**: 自定义命令系统。从用户级 `~/.quickforge/commands/`（所有项目共享）和项目级 `<workspace>/.claude/commands/`、`<workspace>/.opencode/commands/`、`<workspace>/.ai/commands/` 及项目配置 `commandDir` 指向的目录读取命令定义；同名命令优先级由高到低：项目配置目录 > `.ai` > `.opencode` > `.claude` > 用户级目录 > 插件命令。内置命令元数据集中在 `builtinCommandCatalog` 常量表（单一事实源），`/help` 和前端建议均据此派生。自定义命令的 front matter 解析统一走 `frontmatter.mjs`，本文件不再维护私有副本——第二份实现曾经不认 YAML 短横线列表、也不认带指示符的块标量：`description: >-` 被读成字面量 `>-`，真正的多行说明整段丢掉，命令列表里显示的就是这两个字符（11-15 修）。

**功能**:
- `listProjectCommands()` — 列出命令（含插件、用户级、项目级三层）
- `listUserCommands()` — 读取用户级 `~/.quickforge/commands/` 命令
- `findProjectCommand()` — 查找单个命令
- `resolveCustomCommandInvocation()` — 解析命令调用
- `handleInternalCommand()` — 处理内置命令，包括 `/help`（显示全部命令参考）、`/init`（调研当前仓库并生成或更新根目录 `AGENTS.md` 贡献者指南，不接受参数）、`/plan`（只生成计划，本轮禁止写入/命令执行，可调用受同样只读边界约束的 subagent）、`/review`（提交前自检，本轮禁止编辑文件）、`/commit [message]`（验证并只提交当前任务相关文件，最多一个本地 commit，禁止编辑/subagent/push/tag/release）、`/summary`（创建总结后的新会话）、`/compact`（当前会话内滚动压缩上下文）、`/clear`、`/commands`、`/command new` 等
- `parseInternalCommandInvocation()` 还解析 `/skill <name> [task]` 与 `/agent <name> <task>`（大小写不敏感；复数形式 `/skills`、`/agents` 不匹配）。两者需要会话上下文（已启用技能、workspace 级 Agent Profile），不在 `handleInternalCommand` 中执行，而是由 agent-manager 在 `resolveCommandState` 里拦截处理；内部命令优先于同名自定义命令
- `formatSkillCommandPrompt()` / `formatAgentCommandPrompt()` — 生成 `/skill`（引导本轮先调用 `activate_skill` 再按技能指示执行，无任务时先激活再询问用户）与 `/agent`（引导调用 `run_subagent` 委派执行并汇总结果）的当前轮提示词；XML 属性复用 `escapeXml` 转义
- `formatHelpText()` — 生成 `/help` 输出（内置命令区 + 自定义命令区）
- `createCommandFile()` — 在项目 `.ai/commands/` 下新建命令文件（带 frontmatter 模板，`flag:'wx'` 防覆盖），供 REST 路由和 `/command new` 复用

### 自定义命令的参数替换：`$ARGUMENTS` 与 `argument-hint`

**用途**: 一条自定义命令要「吃下」用户敲在命令名后面的那段话，靠的就是正文里的 `$ARGUMENTS` 占位符。**本节只讲用法**；紧随其后的「替换串语义」一节讲的是这条机制历史上被写坏的三笔缺陷，别拿那节当教程。

**替换规则**:

- 占位符替换成「斜杠命令名之后、第一个空白之后的剩余全文」：命令文本先整体 `trim()`，再用 `/^\/([A-Za-z0-9][A-Za-z0-9-]*)(?:\s+([\s\S]*))?$/` 切出名字与其余部分，其余部分再 `trim()` 即为参数（`parseSlashInvocationText()`，`server/custom-commands.mjs:142-154`）。
- **没给参数时替换成空串**，不是把 `$ARGUMENTS` 原样留在正文里。所以占位符前面那句引导语不能省——否则命令体读起来像「参数丢了」，而不是「这次没带参数」。
- 正文里出现**多次会全部替换**（`command.body.replace(/\$ARGUMENTS/g, …)`，`:285`，全局正则）。
- 替换走函数体 `() => invocation.arguments`，插进去的是字面量：用户在命令后面打的 `$&`、`$$`、`$1`、`$'`、以及「美元符紧跟反引号」这一组合**都不会被当成替换串解释**，用户侧不需要做任何转义（`:282-285` 的注释；让用户输入当替换串的那笔缺陷是 `b649c481`）。

**`argument-hint`**: frontmatter 字段（同时接受 `argument_hint` 别名，`:123`），**纯界面提示**——只出现在斜杠补全的用法串与提示行（`src/components/chat/command-suggestions.ts:206-207`）、以及项目命令设置页里命令名后面的后缀（`src/components/settings/tabs/ProjectCommandsSettingsTab.tsx:378`），**不参与替换、不影响任何行为**。

**`/command new` 的脚手架**: 新建命令文件的模板（`createCommandFile()`，模板在 `custom-commands.mjs:539-552`）自带 `argument-hint: "[arguments]"` 与正文末尾的 `$ARGUMENTS`，可直接当本节的例子。同处 frontmatter 的权限字段 `allow_edit` / `allow_commands` **默认是允许**：判据为 `!== false`（`:286-289`），不写即开，只有显式写 `false` 才关。

### 替换串语义：第二参是字符串时 `$` 序列会被解释（跨模块）

**本节是缺陷回顾，不是用法**: 自定义命令里 `$ARGUMENTS` 该怎么写、没给参数会替换成什么、`argument-hint` 管什么，见上一节「自定义命令的参数替换」。

`String.prototype.replace(search, replacement)` 的第二参即使只是一个普通字符串，也会被当成「替换模板」解析 `$&`、`$$`、`$n` 以及两个「复制原文」用的 token。**字面量替换串永远安全**（只命中你自己写死的字符）；**把模型输出、用户输入或运行期数据当替换串才是缺陷**——而且症状是静默改写：不抛错、不告警，只有肉眼看出多了或少了半段才发现。

修法一律 `() => 值`（函数体形式，返回值按字面量处理），不要靠手动转义 `$`。

症状 → 实际被解释的 token：

- 插入了「匹配之前」的整段前缀 → 美元符后紧跟一个反引号（两个字符连着）
- 插入了「匹配之后」的整段后缀 → `$'`
- 插入了被匹配的原文 → `$&`
- 美元符少了一半、整段塌陷 → `$$`
- 插入了捕获组内容 → `$1`（或 `$<name>`）

同族三笔缺陷（均已修，回归测试 `tests/frontend/i18n-interpolation.test.ts`、`tests/server/custom-commands.test.mjs`）：

- `925cf0ac` — `edit_file` 的 `newText`：模型给的替换文本里含前两种 token 时，写回的文件会凭空复制整段前缀（那种 `(+19 -0)` 的怪 diff 就是它）
- `b649c481` — 自定义命令的 `$ARGUMENTS` 展开：**用户输入**被当替换串，展开结果直接进 systemPrompt
- `7ec4d401` — 前端 `t(key, params)` 插值：参数值是运行期字符串，`$&` 让占位符原样留下，复制后缀那个 token 把占位符之后的正文插进来

机械判据：`x.replace(a, b)` 里 `b` 既不是字面量也不是函数时，逐个核对它是不是运行期数据。前端 `t()` 的具体口径见 `docs/wiki/src/lib/README.md` 的 `i18n.ts` 段。

### session-utils.mjs (119 行)

会话工具函数：构建系统提示词、生成会话标题。

### system-prompt.mjs

合成系统提示词。将基础提示词、workspace 上下文、多来源用户/项目指令（兼容 `~/.claude/CLAUDE.md`、`~/.opencode/AGENTS.md`、项目 `CLAUDE.md` / `AGENTS.md` 等）、Skills 目录和 Subagents 目录组装成完整的系统提示词。基础提示词将行动前确认收窄至高影响/不可逆/外部可见或存在歧义的操作（明确且可逆的本地工作可直接推进），按命令性质分流后台运行（长耗时/阻塞/常驻命令用 `run_command` 的 `run_in_background`，短平快检查同步执行，禁止用 shell 语法自行后台化），并在大范围或不熟悉的仓库调研时优先委托 `explore`（已知文件的局部查阅可直接读）。全局记忆开启时追加 `<memory_policy>` / `<global_user_memory>`（全文）；经验库非空时追加 `<experiences>`（目录路径、检索规则与最多 15 条 / 900 字符的 Top-N 活跃标题锚点）；工作记忆开启时追加 `<working_memory>`（目录路径、读写时机、内部写作提示词与 Top-N 活跃标题锚点），关闭时整段不出现；recall footer 禁改约束收口至 `write_memory_note` 工具描述。`kind: 'bot'` 项目的会话（`instructions.botIdentity === true`）在 `<workspace_context>` 之后追加 `<bot_identity>`（常驻 bot 身份 + 心跳自主推进 + 用户项目的调研/实现一律 `spawn --project` 派给子会话），项目派活段按 `quickforge-api` 是否启用条件拼接；非 bot 会话在 `quickforge-api` 可用时仅注入精简版 `<continuity>`（核心刹车与硬限制，完整续班流程按需由 `quickforge-api` 技能披露）；`<inline_cards>` 插件开启时注入常用组件速查与 `ask_user` 边界（进阶公式/容器按需由 `inline-cards` 技能披露）。`subagents.mjs` 在派生子代理时会替换父级基础提示词、保护 `<user_instructions>` / `<project_instructions>` 原文、剥离不适用于子代理的顶层区块（`<available_subagents>`、`<continuity>`、`<bot_identity>`、`<inline_cards>` 及未授权的 skills/memory 区块），且通用输出模板与 `explore` 只读边界无冲突、不再重复宣告未授予的工具。`/api/instructions` 同步拼入 `subagents` 目录，与真实会话提示词口径一致。

### project-config.mjs

项目配置管理（在 `config/projects.json` 的 `projects` 数组中）。

- `setActiveProjectPath(path)` — 注册/激活一个**已存在**的目录（要求目录存在，否则 400）。
- `validateProjectFolderName(name)` / `createProjectInDefaultWorkspace(name)` — 唯一会创建目录的项目入口：在默认 workspace 根下 `fs.mkdir(recursive:false)` 建子目录，再复用 `setActiveProjectPath` 注册并激活；失败带 `errorCode`（`INVALID_PROJECT_NAME` / `PROJECT_FOLDER_EXISTS` / `PROJECT_CREATE_DENIED`）与 `createdPath`，供前端提示「直接使用该项目」。
- `defaultGlobalWorkspaceContext()` / `projectContextFromId()` — 无 projectId 的全局会话使用 `id='default'`、指向默认 workspace 的合成项目。
- `readInstructionSources()` — 通过 `fs.realpath` + `fs.stat(..., { bigint: true })`（`dev:ino`，无 inode 时 Windows/macOS 小写路径兜底）对物理文件去重，并对完全相同内容去重，避免大小写不敏感文件系统上的 `AGENTS.md` / `agents.md`、硬/软链接或同内容副本重复注入。
- 项目列表**不设条数上限**：曾经有一句「超过 20 条就 `slice(-20)`」，打开第 21 个目录就会按数组下标静默删掉最前面一条项目配置（连 `skills` / `commandDir` 一起），而 bot 目录也登记在同一个数组里（文件工具拿它当 `workspaceRoot`），切到的 bot 会跟着失根。现在一律保留，要「最近打开」在展示层按 `lastOpenedAt` 排。

### reasoning-cache.mjs (40 行)

缓存 LLM 推理过程内容 (reasoning_content)，在流式推理中恢复。

### restart-supervisor.mjs (38 行)

分离进程，用于重启时保证旧进程退出前新进程已就绪。传给新服务的 `cwd` 是本进程的真实工作目录（不再是 `projectRoot`）：打包进 `app.asar` 的桌面版里 `projectRoot` 是归档路径而不是磁盘目录，用它当 `spawn` 的 `cwd` 会 `ENOENT`。

### lan-access-store.mjs

**用途**: LAN 共享访问会话的持久化存储和验证。

**功能**:
- `updateLanAccessSettings()` — 更新 LAN 共享设置（启用/禁用、密码、会话 TTL）
- `issueLanAccessToken()` — 签发访问令牌，并记录会话 ID、IP、User-Agent 和有效期
- `readLanAccessStatus()` — 读取 LAN 共享状态与有效登录会话列表
- `revokeLanAccessTokenById()` — 按公开会话 ID 撤销单个会话
- `revokeLanAccessToken()` — 按当前 Cookie 令牌撤销会话，用于主动退出
- `revokeLanAccessTokens()` — 撤销所有会话
- 密码哈希存储（scrypt）
- 会话数量上限保护（100 个）
- 兼容没有会话 ID/设备元数据的旧令牌记录

---

### scheduled-task-store.mjs / scheduled-task-executor.mjs / scheduled-task-runner.mjs / scheduled-task-instruction-parser.mjs — 定时任务域

2026-11-12 自 `routes/scheduled-tasks.mjs`（原 1104 行四合一）拆出的四个模块（god-module-decomposition ①），路由文件只剩薄路由层（`handleScheduledTasksApi`，约 194 行），对外 HTTP 行为与 API 契约不变：

- `scheduled-task-store.mjs`（346 行）— 任务记录领域规则与存取：输入归一化、scheduleRule 组装、`calculateNextRun`/`isRecurringTask`、任务 CRUD、SQLite 运行历史装配（内含 `taskRunsService` 单例，`readTasks: getTasks`）与循环任务状态修复（`repairRecurringTaskStatuses`）。`getTask`/`createTaskRecord`/`removeTaskRecord` 是路由层原来直接 `readStore/atomicUpdate` 的等价封装。
- `scheduled-task-executor.mjs`（445 行）— `executeTask` 会话编排（run 记录创建/补偿、模型与 Agent Profile 与绑定项目解析、`createAgent` + `runPrompt`、超时 `abortRun`、终态与元数据落库（异常终态的 run 行落库失败时，`currentRunIds` 清理仍尽力执行，避免 serial 任务被永久钉死）、`scheduled_task_started/notification` 事件）。进程内活跃 run 追踪（`runningTaskRunIds`）在此模块：`executeTask` 是唯一写入方，路由（手动 run 串行 409）与调度循环（tick 跳过、维护暂停 409）经 `hasActiveTaskRuns`/`hasInFlightRuns` 共享。
- `scheduled-task-runner.mjs`（111 行）— 常驻调度守护循环：30 秒 tick、`start/stopScheduledTaskRunner`（`server/index.mjs` 启动链直接调用，不再经 routes re-export）、`recoverStaleScheduledTaskRuns` 启动恢复、`configureScheduledRunsRuntimeHooks` 维护窗口暂停/恢复钩子（模块加载时注册）。与 `bot-runner.mjs`/`auto-archive.mjs` 同属「常驻循环放 server 根目录」一族。
- `scheduled-task-instruction-parser.mjs`（113 行）— `POST /api/scheduled-tasks/parse` 的 LLM 解析：中文自然语言 → cron 任务草稿 JSON，信息不足时 `needMoreInfo` 追问、不编造 cron；AI 总预算 `AI_SCHEDULED_TASK_PARSE_TOTAL_TIMEOUT_MS`（2 分钟）。

`scheduled-task-runs-service.mjs`、`scheduled-runs-maintenance.mjs`、`scheduled-runs-backup.mjs` 与 `utils/scheduled-tasks.mjs`（纯时间算法）不变。

---

## API 路由 (routes/)

Dreaming 的 `/api/dreaming/*` 同样采用前缀分发（`server/index.mjs` 的 `=== '/api/dreaming' || startsWith('/api/dreaming/')`）：

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/dreaming` | 设置 + 生效模型与来源 + 最近一次 run + 计数（`experiences` / `candidateSkills` / `runs`）+ 生成的 `experienceIndex` |
| PUT | `/api/dreaming/settings` | 开关 / 定时 / 模型 / 敏感信息策略 / 输出语言；启用时重算 `nextRunAt`，关闭时清空 |
| POST | `/api/dreaming/run` | 立即处理；已关闭 403，运行中 409 |
| GET | `/api/dreaming/experiences` | 经验列表（文件名、描述、`general` / `candidate_skill` 标记）+ 生成的索引 + 归档条数 |
| GET | `/api/dreaming/runs?page&pageSize` | 运行历史（分页） |
| GET | `/api/dreaming/runs/:id` | 运行详情：`run`（`operations.sessions` 逐会话报告、`operations.actions`、`operations.snapshot`、`raw_response`、`input_chars`、`model_label`） |
| POST | `/api/dreaming/runs/:id/restore` | 用该轮目录快照回滚两个记忆目录（无快照 409） |

`GET/DELETE /api/dreaming/notes*` 已随笔记列表一起退役。

进度用轮询而非 SSE：仓库里 SSE 只服务对话流。
参见 [routes/ 文档](routes/)。`run_subagent` 与 `run_workflow` 都由 Agent 会话内部执行，不开放直接 REST：`server/routes/tools.mjs` 的 `directRouteDisabledTools` 会让 `POST /api/tools/run_workflow`（含项目级变体）返回 404，`GET /api/tools` 仍返回其工具元数据。

## 工作区工具 (tools/)

参见 [tools/ 文档](tools/)。`run_workflow` 的元数据在 `definitions.mjs`，执行入口由 `agent-manager.mjs` 包装，不在 `tools/index.mjs` 的 handler 表中。

四个记忆工具（`list_memory_notes` / `read_memory_note` / `write_memory_note` / `move_memory_note`）**不在** `workspaceTools` 数组里：两个记忆目录与项目无关，无工作区绑定的会话也要能用，因此由 `createServerTools()` 无条件补挂（仍受 `allowedToolNames` 白名单约束，subagent 可用它限制能力）。它们也是记忆整理员唯一能拿到的工具。

## 工具函数 (utils/)

参见 [utils/ 文档](utils/)。

## 流式帧与附件出站投影（2026-10-29）

- `server/utils/sse-wire.mjs#toSseWireEvent` 在 SSE 写出边界删除 `message_update` 的 `assistantMessageEvent.partial` 副本；进程内事件（ACP / Goal / Hooks）不受影响。50ms trailing 合并不变。
- `server/client-attachments.mjs` 统一投影出站消息：附件删除 `content` 与 `extractedText`、仅保留 ≤128KB 的 `preview`、追加 `assetUrl`；**工具结果正文超过 `MAX_INLINE_TOOL_RESULT_CHARS`(64KB) 时换成前 4KB + 占位 + `truncated:true` + `fullTextUrl`（`/api/sessions/:id/messages/:seq/tool-result`），`details` 原样保留**——实测字节的 75% 是工具结果，一页撞上几条大的就还是 MB 级。坐标靠 `baseSeq`（快照的 `messagesAfter` 自动推；`/messages?from=` 显式传）；`sessionAttachmentUrlFor` 把 `sessionId` 挂在工厂上，无 `sessionId` 的入口（分享页）不裁；**单条 SSE 定稿帧不裁**（帧里 `messagesAfter` 是尾窗首条的 seq，不是 `event.message` 自己的）。作用于 `/state`、`/restore`、`/messages`、`/rollback` 的 session、agent SSE、`/api/sessions/:id/view`（含 `?beforeSeq=`），shared payload 与 shared SSE 只做附件投影。
- 新增 `GET /api/sessions/:sessionId/attachments/:attachmentId` 与 `GET /api/shared/:shareId/attachments/:attachmentId`（share 走既有 cookie/token 鉴权）；`?raw=1` 返回字节，默认 JSON 返回 `content` / `extractedText` / 元数据。
- 查找：热会话扫 `getSessionState`；冷会话用 `session_messages` 的 `instr(message_json, JSON.stringify(attachmentId))`，命中后再校验精确 id（`server/message-attachment-lookup.mjs`、`session-state-service#findSessionAttachmentRecord`）。
- 存储与 `serverConvertToLlm` 不变：模型请求仍从已存储的 base64 组多模态内容。
- `server/routes/static.mjs` 按 `Accept-Encoding` 协商 `.br` / `.gz`；压缩文件由 `scripts/precompress-assets.mjs` 在 `npm run build` 末尾生成。
