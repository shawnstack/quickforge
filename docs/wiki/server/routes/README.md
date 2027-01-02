# `server/routes/` — API 路由处理器

每个文件处理一组相关 API 端点。路由在 `server/index.mjs` 中分发。

`server/index.mjs` 内置一个启动相关端点（不经 routes/ 文件）：

- `GET /api/health` — 健康检查；启动维护窗口内返回 `{ok:true, maintenance:true, ...}`，启动失败返回 `{ok:false, startupError}`（进程保持存活、业务 API 持续 503），就绪后返回完整系统状态。它是维护窗口内唯一放行的 API（`server/startup-state.mjs` 的 `MAINTENANCE_API_WHITELIST` 只含此项），前端的启动失败详情也直接读这里的 `startupError`。

启动维护窗口（后台初始化链未完成或失败）内，除 `/api/health` 外的所有 `/api/*` 请求统一返回 503 `{ok:false, maintenance:true, state}` + `Retry-After: 5`；非 `/api` 路径（静态资源、`/share/`）不受限，前端页面可先加载并显示启动画面。进程状态只有 `starting`/`ready`/`failed`：没有 `migrating` 状态，也没有迁移进度页——`GET /api/migration-status` 与 `src/lib/migration-status.ts`、迁移进度 UI 已删除。

---

| 文件 | 行数 | 用途 |
|------|------|------|
| `agent.mjs` | 73 | Agent 会话管理、消息流式处理；SSE 传输已外提至 `sse-transport.mjs`（见下行），此处保留 re-export 以兼容既有导入 |
| `sse-transport.mjs` | 104 | Agent SSE 传输机制：流式增量 trailing 合并节流、背压丢弃、keep-alive、帧序列化缓存与写出；自 agent.mjs 外提，agent.mjs 底部 re-export 保持既有导入兼容 |
| `storage.mjs` | 402 | 存储 CRUD 操作 |
| `project.mjs` | 387 | 项目管理 |
| `filesystem.mjs` | 269 | 文件系统浏览、目录创建与本机路径打开 |
| `tools.mjs` | 157 | 工具定义和执行（直调端点拒绝 `run_command` 后台模式并绑定 HTTP 断连中止信号） |
| `skills.mjs` | 217 | Skills 管理 |
| `agent-profiles.mjs` | 250 | Agent Profile 管理 API，支持 AI 填充基础定义 |
| `models.mjs` | 290 | 统一模型目录、模型连接测试与提供商级模型发现 |
| `hooks.mjs` | 48 | Hooks 手动测试与最近执行记录查询 |
| `scheduled-tasks.mjs` | 199 | 定时任务管理路由（薄路由层）；领域逻辑拆至 server 根目录 `scheduled-task-{store,executor,runner,instruction-parser}.mjs`，支持绑定 Agent Profile 与配置单任务执行模式 |
| `shares.mjs` | 150 | 分享管理 |
| `side-chat.mjs` | 430 | Side Chat 纯模型 NDJSON 流与历史落盘路由；读取当前主会话上下文但固定 `tools: []`，不写入主 Agent，并将侧聊对话自动持久化至 SQLite `session_side_chats`（随主会话外键级联删除） |
| `inspector-state.mjs` | 70 | 右侧工作区面板（Workspace Inspector）展开态与全部标签页的 SQLite 持久化路由（`GET/PUT/DELETE /api/inspector-state`，表 `session_inspector_states`） |
| `shared-conversation.mjs` | 520 | 共享会话查看与共享图片资产读取 |
| `session-assets.mjs` | 49 | 当前会话生成图片资产的同源二进制读取 |
| `backup.mjs` | 248 | 数据备份和恢复（普通 HTTP 入口仅允许 settings sections；权威会话/分享/LAN 访问备份由内部 capability + maintenance 路径使用） |
| `lan-access.mjs` | 432 | LAN 共享访问管理 |
| `instructions.mjs` | 28 | 系统提示词 |
| `system.mjs` | 124 | 本机 Windows 文件粘贴路径、系统状态、网络代理、重启、关于信息、Runtime 更新和 Desktop 发布页检查 |
| `workspace.mjs` | 294 | HTTP 路由适配与原有 17 个公共导出的兼容入口；调用下列 workspace 服务，不重复实现业务函数 |
| `workspace-git-service.mjs` | 449 | Git 子进程、查询/解析、暂存还原（含批量 `restoreGitPaths`）、按路径精确提交/Amend、远端 Fetch/Pull/Push、AI 提交信息；历史查询/单次提交详情与历史 Diff 拆至 `workspace-git/history.mjs`；保留取消/超时和错误语义；提交信息超 4000 字符报 400 |
| `workspace-worktree-routes.mjs` | 307 | Git Worktree 管理路由（`GET/POST/DELETE /api/git/worktrees`、`GET /api/git/worktrees/safety`、`POST /api/git/worktrees/merge`、`POST /api/git/worktrees/prune`、`GET /api/git/worktrees/root`、`POST /api/git/worktrees/open-root`） |
| `workspace-browser-service.mjs` | 555 | 目录树/children、分页排序、rg 与回退搜索、严格项目 mention 浏览 |
| `workspace-presentation-service.mjs` | 60 | 本机打开与远程下载共用演示文稿路径和文件类型校验；下载时以附件形式流式返回原文件 |
| `workspace-file-service.mjs` | 305 | 文本读取（5MB 上限 + 前 8KB 二进制嗅探 `isBinaryBuffer`，命中返回 `binary: true` 与空正文）、扩展语言/MIME 映射、预览安全校验（静态预览维持 50MB）与 ETag、外部路径打开；**file 路由**（`/api/workspace/file`）缺文件/不可读映射成 404/403，文案固定且不含绝对路径；**preview 路由**错误同样映射成 404/403/400 并带稳定 `code`（`PREVIEW_FILE_NOT_FOUND` / `PREVIEW_PERMISSION_DENIED` / `PREVIEW_INVALID_PATH`），但 `payload.error` 有意保留原始 message（ENOENT 时含服务器路径，测试钉住）；本机 HTTP 门禁仍在入口 |
| `workspace-request-control.mjs` | 27 | 请求取消信号和清理、AbortError识别、复用 `process-tree.mjs` 进程树终止；Git/browser/tools 共同使用 |
| `static.mjs` | 169 | 静态文件服务；`index.html` 与可替换的 APK 下载使用 `no-cache`，其余构建资产长期缓存 |
| `bots.mjs` | 434 | Bots 常驻伴生会话管理（/api/bots*：列表、详情、创建、唤醒、消息查看、自省与带版本的记忆读写）；列表出口对心跳关着的 bot 不再带出旧 `lastError`（`presentHeartbeat`），出口统一归一化 `mascot` 以零迁移兼容旧记录 |
| `dreaming.mjs` | 245 | 记忆整理（Dreaming）设置、手动 run、经验与运行历史路由（/api/dreaming/*） |
| `mcp.mjs` | 50 | MCP 服务器配置与连接状态查询（/api/mcp*） |
| `memory.mjs` | 26 | 全局记忆 MEMORY.md 读写（/api/memory） |
| `message-attachments.mjs` | 56 | 会话附件读取（?raw=1 返回字节，默认 JSON 返回 content 与元数据） |
| `plugins.mjs` | 172 | 本地插件管理、启停、删除非内置插件、特性开关查询（`/api/plugins/features`，附带 `serverBootId`）、重载、UI 资源与审计（/api/plugins*） |
| `session-export.mjs` | 57 | `session-view.mjs` 分发的 `GET /api/sessions/:id/export?from=N`，沿用会话私有访问边界。只读全局或项目原始消息，冷会话按存储顺序分页、不恢复 Agent；复用 `server/utils/project-export-message.mjs` 仅投影可展示正文、光栅图片和工具状态。运行中、序号断裂时拒绝导出。 |
| `session-view.mjs` | 305 | 只读会话视图（/api/sessions/:id/view 尾部窗口，冷读后复查活跃态和存储修订；刚挂载且修订、消息数、尾摘要与用户轮匹配时补回持久终态及起止时间，不复活旧 running；供 qf-api result / wait 读取最新轮，按用户与助手或工具结果边界复用进程内已观察到的通知前终态与脱敏错误分类；/messages/:seq/tool-result 取回截断的工具输出；均不建运行时） |
| `terminal.mjs` | 201 | 交互式终端 PTY 会话管理与 WebSocket 升级（/api/terminal/*） |
| `ssh.mjs` | 285 | SSH 远程主机 CRUD、连接/断开、~/.ssh/config 导入、Host Key TOFU 挑战确认、远端目录浏览与 /api/ssh/events SSE 流 |
| `workspace-remote-service.mjs` | 136 | SSH 远程工作区文件树、搜索、文本读取、二进制嗅探与静态预览代理 |
| `working-memory.mjs` | 92 | 工作记忆设置与笔记路由（/api/working-memory*） |

### system.mjs

系统与运行时设置路由。网络代理端点包括：

- `GET /api/system/network-proxy` — 返回当前配置和运行时能力状态。
- `PUT /api/system/network-proxy` — 本机请求可切换 `direct`、`system`、`manual`、`pac`；手动模式仅接受包含端口的 HTTP/HTTPS 地址，PAC 模式接受 HTTP/HTTPS PAC 地址。
- `POST /api/system/network-proxy/refresh` — 重新读取操作系统代理并关闭旧连接。

“跟随系统”不读取代理环境变量冒充系统代理：Desktop inline 使用 Electron/Chromium 系统代理；CLI/SDK 使用原生 Windows、macOS SystemConfiguration 和 Linux GNOME/libproxy 能力。自定义 PAC 地址仅 Desktop inline 支持；其他运行环境会拒绝保存，并且读取到已有 PAC 配置时不会静默直连。localhost 始终直连。

---

## agent.mjs (73 行)

冷会话的 continue/rollback/access-mode/yolo-mode/model/thinking-level 操作由 manager 按需恢复，不要求客户端先调用 restore。主 model 路由在读取当前模型和解析 binding 前恢复，保留当前隐藏模型可继续使用的 `allowCurrentHidden` 规则；主路由、共享路由与 ACP 均等待异步 model/thinking setter。真正缺失仍 404；恢复失败为 500 / `SESSION_RESTORE_FAILED`（响应 `code`），已有 503 原样传播；SSE 在恢复完成前不发送流头。共享 rollback 的存储 fallback 仍仅接受 404，不吞掉恢复故障。

Agent 会话管理核心路由。

**主要端点**:
- `GET /api/agents` — 列出活跃会话
- `GET /api/agents/events` — 全局 SSE 事件流，转发 agent 事件
- `GET /api/agents/:sessionId/stream` — 会话级 SSE 流
- `POST /api/agents/:sessionId/restore` — 从内存复用或从持久化存储恢复 Agent，并在同一响应中返回完整权威快照，供历史会话冷加载使用；并发恢复（restore/state/messages/status/SSE 同时回落）按 sessionId 共享同一 in-flight Promise，只构建一个内存 Agent 实例，避免竞态覆盖泄漏
- `GET /api/agents/:sessionId/state` — 获取完整会话快照，用于 SSE 异常恢复；仅在内存会话不存在时从磁盘恢复，不再每次无条件重读 Session
- `GET /api/agents/:sessionId/status` — 获取轻量运行状态，用于 SSE 静默后的版本探测
- `HEAD /api/agents/:sessionId/stream` — 检查 SSE 可用性
- `GET /api/agents/:sessionId/lease` — 读取会话写入租约当前持有者（只读，不改状态）；无人持有时 `lease: null`
- `POST /api/agents/:sessionId/lease` — 申领/续约会话写入租约，客户端标识取自 `x-quickforge-client-id` 头（缺失回落到 body `clientId`，两处都没有返回 400 `SESSION_LEASE_CLIENT_ID_REQUIRED`；标识存在但不可用（超过 128 字符或 trim 后为空）返回 400 `SESSION_LEASE_INVALID_CLIENT_ID`，不会被误报成 409「另一个窗口在写」）；`{takeover: true}` 表示用户显式「在此窗口接管」，无条件覆盖当前持有者。他人持有时返回 409 `SESSION_LEASE_HELD` 并回带当前 `lease`
- `DELETE /api/agents/:sessionId/lease` — 释放租约；只允许持有者释放。不带 `x-quickforge-client-id` 直接 400 `SESSION_LEASE_CLIENT_ID_REQUIRED`（否则「无主释放」等于本机任何客户端都能把正在写的窗口踢成只读），旁观者调用返回 409（避免关闭旁观页把持有者的写权限打掉）
- `POST /api/agents/:sessionId/prompt` — 发送消息；`/summary` 与 `/compact` 作为内置 slash command 通过此端点触发——它们要求**目标会话空闲**，所以只适合压别的空闲会话；会话压自己走下面那条独立路由。可选 `contextReferences: [{type:'file',projectId,path}]` 最多 8 条；仅项目 QuickForge 会话支持，服务端用已恢复会话的 projectId/workspaceRoot 重新校验并持久化 canonical `{type,projectId,path,name}` 到用户消息 `details.contextReferences`，只向本轮模型注入已验证相对路径提示，不读取正文。Shared 非空引用显式拒绝；`/goal <目标>` 同样经此端点触发，创建目标并启动只读规划轮
- `POST /api/agents/:sessionId/compact` — 会话主动压缩上下文（`quickforge-api` skill 的 `compact` 子命令）。时机判定在服务端，因此响应分两态：空闲 → 同步 `compactSessionNow()` 压完，回 `{ scheduled: false, compacted: true, summary, usageBefore, usageAfter }`；正在跑 → 不抢那一轮，只置一次性 `session.forceCompaction` 并回 `{ scheduled: true, reason: 'deferred_to_next_model_request' }`，由下一次模型请求前的 `transformSessionContext()` 消费，压缩后同一轮继续跑。存在理由：`/compact` 要求 `isStreaming === false`，而请求方正是会话自己，走 prompt 必然 409。压缩可逆，不需要像删会话那样禁掉。**写租约守卫不在这条路由的入口**：它以 `assertWriteAccess` 回调交给 `requestSessionCompaction()`，由后者在 running 判定**之后**分别检查——运行中分支只置内存里的 `forceCompaction`（不落库、不广播），并且调用方自报 `x-quickforge-agent-session` 头等于目标 sessionId（即「会话压自己」）时整段跳过守卫；否则「会话在跑时压自己」永远会被正在浏览该会话的窗口持有的租约挡成 409。空闲分支会往消息数组插摘要并持久化，那是真写，必须继续持有租约（自称自我请求也不例外）。运行中 + 非自我请求的调用方行为不变，仍然 409
- `POST /api/agents/:sessionId/goal` — Goal 模式用户动作：主聊天与定时任务支持；共享/ACP 来源仍返回 `GOAL_UNAVAILABLE`。定时任务复用 `runPrompt`→runner，不新增执行器；`waitForGoalCompletion` 仅在 `completed` 时报告 schedule 成功，paused/blocked/预算/awaiting 仍 running 并保留 serial，关联聊天可 resume/cancel，静止后的 cancelled/failed 才失败。v2 引擎（默认）下 `handleGoalAction` 额外接受 `clear`，并与 `cancel` 一样清空 goal/tombstone；`confirm`/`accept` 返回 410；所有动作在 v2 service 内按 `{goalId, expectedRevision}` CAS。legacy 引擎保留既有 `{action, objective?}` 支持 `confirm` / `pause` / `resume` / `cancel` / `revise`（需新 `objective`）/ `accept`（仅兼容旧 `needs_review`；当前 UI 不提供 confirm/accept，规划自动执行）；`extend_resume` 严格只接受 `{action:'extend_resume', goalId, expectedRevision}`，goalId 非空、expectedRevision 正 safe integer，不允许自定义预算或额外字段（400）。仅此追加动作做 goalId/revision CAS，旧请求 409 `GOAL_REVISION_CONFLICT` 不重复追加；未耗尽 409 `GOAL_BUDGET_NOT_EXHAUSTED`。只对耗尽轮次追加配置轮次（默认 20，settings 键 `goal-settings`），并移除旧时间上限，保留 usage/计划证据，同次 persist 成功后才恢复；仍不足保持 paused 不调度，足够后无计划→planning、有计划→running（不需要确认）。resume 移除旧时间上限，只有轮次耗尽仍 409 并提示 extend_resume。返回 `{goal}` 权威快照；非法 action 400，无会话/无 goal 404，状态不允许或会话忙 409（`GOAL_ACTION_INVALID` / `GOAL_SESSION_BUSY`），预算耗尽 `GOAL_BUDGET_EXHAUSTED`，共享/ACP/定时任务来源 `GOAL_UNAVAILABLE`。route 先按请求级 `context.source` 判定可用性，再动态 import engine，避免非 goal 请求承担持久化/存储链的加载成本
- `POST /api/agents/:sessionId/title` — 手动重命名会话；同步更新服务端活跃状态与持久化数据，优先于待完成的 AI 标题
- `POST /api/agents/:sessionId/abort` — 中止运行
- `POST /api/agents/:sessionId/steer` — 引导 Agent；只入队，由 agent loop 在**轮边界**（`getSteeringMessages`）消费。ask_user 待答期间这一轮永远走不到轮边界，此时发起的 steer 要等该提问结算（作答/跳过/超时）后模型才看得到；因此前端在待答时把输入框文本直接交给提问卡，不再走 steer（见 `src/components` wiki 的「待答期间的输入框归属」）
- `POST /api/agents/:sessionId/continue` — 重试/续跑；无 body 时截断最后 user message 之后的内容原地重生成，带 `{message}` 时保留整段历史并在末尾追加该 user 消息后继续运行（只采用客户端的 role/content/timestamp/attachments，details 由服务端按 canonical capabilities/contextReferences 覆盖，非 user 或空正文返回 400），用于失败轮已产生 `toolResult` 的场景；可选 `{fromSeq}`（会话绝对 seq）把截断点改为「≤ fromSeq 的最近一条 user message」，供客户端重试历史里的某一轮（落在回答行上回退到本轮开头；越界退回默认行为，可与 `{message}` 并存）
- `POST /api/agents/:sessionId/follow-up` — 后续处理
- `DELETE /api/agents/:sessionId` — 销毁 Agent
- `POST /api/agents/:sessionId/access-mode` — 切换 Agent 权限模式（`default` / `full-access`）
- `POST /api/agents/:sessionId/yolo-mode` — 旧客户端兼容入口
- `POST /api/agents/:sessionId/model` — 接收版本化 `modelRef`（旧完整 `model` 仅作兼容识别），从当前统一目录解析权威模型；prompt/continue 执行前会再次解析，失效显式绑定直接拒绝
- `POST /api/agents/:sessionId/thinking-level` — 更新思考级别
- `GET /api/agents/:sessionId/file-changes` — 会话级代码变更摘要（`server/session-file-backups.mjs` 影子备份驱动）：返回 `{files:[{path,relativePath,created,added,removed}], totalAdded, totalRemoved}`，每文件为「当前有效记录的首次修改前备份内容 vs 当前文件」的对账真实 diff；已成功撤销项从摘要排除，再写入该项以当次 before 新建记录；无备份返回空。
- `GET /api/agents/:sessionId/rollback-files/preview` — 只读预检，200 返回 `{revision, canRollback, files:[{path, relativePath, revision, action:'restore'|'delete', safe, reason}], reason?}`；顶层 revision 对应剩余整批，每项 revision 独立。`canRollback` 仅表示剩余整批全安全；普通兄弟项冲突或 legacy 不阻止安全单项，会话忙、索引异常、不可用备份状态及失败/未完成的回滚 intent 则全局阻止。
- `POST /api/agents/:sessionId/rollback-files` — 提交整批 `{revision}`，恢复本会话受控 write_file/edit_file 的修改前内容、删除会话新建文件；在全局进程内锁中再次检查剩余全批，任一不安全则整批不开始。返回 `{status, restored, removedCreated, errors:[{path,message}], preview}`：200 / `completed`、409 / `blocked`、500 / `failed`。
- `POST /api/agents/:sessionId/rollback-file` — 提交预览中选中项的 `{path, revision}`，仅撤销该项，不回退整批接口；尚有剩余项返回 200 / `partial`，最后一项完成返回 200 / `completed`，409 / `blocked`、500 / `failed` 与整批共用结果结构。两接口均拒绝缺失/过期 revision，单项路径无效也以 409 拒绝；执行前复查选中范围，成功项从后续 preview/summary 排除，`partial` 不表示整体已撤销。回滚先持久化独立 `rollback-intent` marker，最终索引提交成功后才清除；失败保留已持久化 intent 与备份并阻止后续撤销/受控写入。开始后的 I/O 等失败可能已有部分写盘，计数如实保留，不自动补偿，不承诺外部文件系统原子性；物理 blob 留待 TTL 清理，不修改消息历史或 Git index。
- `GET /api/agents/:sessionId/rollback-turn/preview?turnIds=t1,t2` — 轮级只读预检（per-turn-artifact-cards），`turnIds` 为逗号分隔的一轮 turnId 集合（原 run + 重试 run；去空去重），200 返回 `{revision, turnIds, canRollback, files:[{path, relativePath, safe, reason, action:'restore'|'delete', created, beforeBytes, afterBytes}]}`（`turnIds` 回显请求集合）；`turnIds` 缺失或全空返回 400。与整批预检不同，空 `files` 是合法答案（该轮无受控写入记录，前端据此识别不可撤销轮）；版本按集合匹配（`version.turnId ∈ turnIds`），每文件 `reason` 为 `null` 或 `modified-after-turn`（集合首匹配版本后该文件还有集合外 turnId 的版本写入，含无归属写入）/ `external-change`（磁盘 hash ≠ 该轮最后版本 afterHash，含外部删除）/ `stale-backup`（版本记录不完整 / blob / 路径校验失败），不安全项仅按文件标注、不整体阻断；`canRollback` 仍受会话忙、备份不可用及失败/未完成回滚 intent 等全局 reason 约束。
- `POST /api/agents/:sessionId/rollback-turn` — 提交 `{turnIds: string[], revision}` 按轮回滚该轮（原 run + 重试 run）受控 write_file/edit_file：`restore` 写回集合首匹配版本 before、`delete` 删除该轮新建文件；只执行安全子集，不安全文件进入 `conflicts:[{path,reason}]` 而非整体阻断。返回 `{status, rolledBack:[{path,action}], conflicts, errors, preview}`：200 / `completed`（无冲突）或 `partial`（安全项已执行、存在 conflicts）、409 / `blocked`、500 / `failed`；`turnIds` 缺失、非数组、空数组或含非字符串/空项返回 400。revision 缺失/过期即拒绝，复用独立 `rollback-intent` marker、双 preflight 与逐项 fresh 复查，失败即停不自动补偿；不修改消息历史或 Git index。
- `GET /api/agents/:sessionId/command-log?path=<绝对日志路径>&limit=&offset=` — 只读读取 `run_command` 的命令日志，供工具卡「查看完整日志」入口渲染到右侧 Reader 面板。响应与 `/api/workspace/file` 同构（`{path, content, size, mtimeMs, language:'plaintext', readonly:true}`）并附加 `totalLines` 与 `truncated`（默认尾部 2000 行、上限 20000 行，避免把超大日志整体送进渲染进程）。路径校验复用 `server/utils/command-log.mjs` 的 `isCommandLogPath`（与 `read_file` 工具同一判定），只放行 `<dataDir>/logs/commands/*.log`，其余路径返回 400 `Invalid command log path`；不放宽 `/api/workspace/*` 的工作区边界（工作区外仍是 403）。

**会话并发互斥与写入租约守卫**：多窗口同时打开同一对话默认均可看可写，核心并发安全由 `server/session-operation-lock.mjs` 的按操作同步互斥锁兜底——`runPrompt` / `continueSession` / 空闲 `requestSessionCompaction` / `rollbackSessionMessages` / `rollback-turn` / `DELETE /api/agents/:sessionId` / `worktree/detach|recreate` 在任何 `await` 之前同步占坑，消除旧实现中 `isStreaming` 检查与真正开跑/写入之间的 TOCTOU 空窗；此外 `DELETE /api/agents/:sessionId` 在会话 `isStreaming` / `abortPending` / `goalRunSettling` 或处于其他独占操作时直接返回 409（`GENERATION_ALREADY_RUNNING` / `SESSION_WRITE_CONFLICT`），防止多窗口误删运行中会话。与此同时，所有会写会话的路由（`prompt` / `goal` / `abort` / `continue` / `steer` / `follow-up` / `title` / `access-mode` / `yolo-mode` / `model` / `thinking-level` / `rollback` / `rollback-turn` / `DELETE`）仍在入口保留 `assertSessionWriteAccess(req, sessionId)` 租约守卫（兼容显式申领租约的旧版/外部客户端）：无租约时直接放行；有租约时非持有者立即 409 `SESSION_LEASE_HELD`（带 `holder`）。审批与 ask_user 应答不设租约门禁；两个窗口同时操作时，服务端对已被消费的条目返回 404 + `APPROVAL_ALREADY_SETTLED` / `ASK_ALREADY_SETTLED`，前端（`lib/server-agent/approval-actions.ts`）按幂等成功收敛。**唯一例外是 `compact`**：它不在入口调用租约守卫，而是把守卫作为回调交给 `requestSessionCompaction()`，由后者在 running 判定之后检查（理由见上面 compact 那条）。

## storage.mjs (402 行)

通用存储 CRUD 路由。本机与已通过 LAN 密码认证的远程客户端具有相同 KV 读写能力，包括 Provider Key、自定义 Provider、MCP、插件、任务、Agent Profile 覆盖与会话数据；未认证远程请求由全局认证层和路由守卫拒绝。

**主要端点**:
- `GET /api/storage/quota` — 存储配额和用量
- `GET|POST|DELETE /api/storage/:store/keys/:key` — 键值操作
- `POST /api/storage/batch` — F8 窄事务端点：单请求一次提交 sessions+sessions-metadata 的 set/delete（expectedStateVersion 可选）；`SESSION_STATE_CONFLICT`/`SESSION_STATE_DUPLICATE_ID`/`SESSION_STATE_REQUIRED`/`SESSION_FULL_DELETE_REQUIRED` 稳定映射 409，会话维护锁 active 返回 423；单 PUT sessions 走 `writeSessionValueWithMetadata`（自动派生/merge metadata，不制造 body orphan），DELETE 走 `deleteSessionWithMetadata` 幂等，GET/API shape 不变
- `GET /api/storage/:store/index/:indexName` — 索引查询（支持排序、分页、作用域过滤）；会话元数据默认排除归档记录，`archived=only` 仅返回归档，`archived=include` 返回全部。F7 仅对严格合法、可证明与旧 JSON 等价的 sessions metadata 分页请求使用 SQLite `COUNT + LIMIT/OFFSET`；readiness/digest/source compatibility、duplicate/tie、repository/shadow mismatch 或 legacy 参数均保留原 JSON fallback；响应信封是 `{ values, total }`——`total` 是**过滤后的总条数**（SQL 路径取自 `COUNT`，fallback 路径取整份过滤结果的长度），与实际返回的 `values` 条数无关，客户端靠它判断「这一页是不是全部」并决定要不要继续按 `offset` 翻页（归档会话列表 1000 条静默截断就是没认这个字段）
- 写入 `settings/auto-archive-settings` 并开启时，会立即执行一次超过 30 天未更新对话的自动归档扫描

## backup.mjs

备份与恢复路由，含两套入口：**权威备份**（整机数据的完整导出 / 检查 / 导入，走维护锁与快照校验，允许本机及已通过 LAN 密码认证的远程客户端调用，未认证远程请求禁止访问）与**用户设置备份**（设置界面用的可携带配置，不含项目注册表与对话历史）。恢复前的内部安全备份仍保留项目注册表，用于同机回滚。

`scope` 的五个值 `all` / `config` / `sessions` / `shares` / `lan-access` 服务端**全部仍接受**（`server/routes/backup.mjs:28` 的 `backupScopes`）；设置界面不再提供 `all` / `sessions` 只是 UI 取舍，不是服务端契约，别据此认为旧参数已废弃。

**权威备份端点**:

- `GET /api/backup/export` — 支持 `scope`（`all`/`config`/`sessions`/`shares`/`lan-access`）与 `sections` 细分；权威模式下会话导出在维护锁内做 `quick_check` + count/digest 校验，并新增顶层 `sessionState: { phase, count, digest }`；权威模式下 `all`/`shares` scope 同时纳入 share 权威导出（share 维护锁内 quick_check + verifyIntegrity + exportSnapshot，记录含 token 哈希），新增顶层 `shareState: { phase, count, digest }`（旧客户端忽略未知字段）；权威模式下 `all`/`lan-access` scope 同时纳入 lan-access 权威导出（lan-access 维护锁内 quick_check + verifyIntegrity + exportSnapshot，配置含 token 哈希非明文、剔除 revision），新增顶层 `lanAccessState: { phase, count, digest }`（count = token 数）
- `POST /api/backup/import` — replace/merge 模式；含 conversations 的恢复在权威模式下走 `restoreSessionStateSnapshot`（维护锁 + 计划文件 + 失败补偿，只触碰会话表、不影响 `scheduled_task_runs`），维护锁占用时返回 423 `session_state_maintenance`；含 shares 的恢复在权威模式下走 `restoreShareStateSnapshot`（share 维护锁 + 计划文件 + 失败补偿，replace 全量 / merge 保留 local-only、backup 同 key 覆盖，不影响 F5/F7/F9），维护锁占用时返回 423 `share_maintenance`；v1 conversation-shares.json 形状归一化导入；空 `shares: {}` 语义：replace 清空、merge 保留；metadata-only 会话恢复在权威模式拒绝（400）；含 lanAccess 的恢复在权威模式下走 `restoreLanAccessStateSnapshot`（lan-access 维护锁 + `lan-access-restore-plan.json` 计划文件 + 失败补偿，replace 全量 / merge 保留本地配置字段与 tokens、backup 同 key 覆盖，恢复覆盖 enabled 开关，不影响 F5/F7/F9/F10），维护锁占用时返回 423 `lan_access_maintenance`；v1 lan-access.json 形状归一化导入
- `POST /api/backup/inspect` / `inspect-file` — 检查备份内容与警告（含 shares 替换警告、lan-access「将替换局域网访问配置」警告），`inspect-file` 生成一次性 import token

**用户设置备份端点**:

- `GET /api/backup/export?sections=settings,mcp,providerKeys,customProviders,scheduledTasks` — 按数据项导出用户设置备份；至少选择一项。`providerKeys` 与其他设置项一致，不需要额外开关。项目注册表和对话数据均不接受导出。
- `GET /api/backup/export?scope=all|config|sessions&includeSecrets=0|1` — 旧客户端兼容参数；用户导出不再包含项目注册表，新设置界面也不再使用 `all` / `sessions`。
- `POST /api/backup/inspect` — 检查 JSON 请求体中的备份并返回预览；高于当前格式版本的备份会被拒绝。
- `POST /api/backup/inspect-file` — 上传备份文件，按设置数据项检查并返回 `importToken`。旧完整备份中的对话和项目注册表会被忽略并明确告知；格式异常的数据项通过 `invalidSections` 返回，不阻塞其他有效项。
- `POST /api/backup/import` — 使用 `{ "importToken": "...", "sections": [...], "mode": "replace|merge" }` 恢复所选数据，也兼容直接传入 `backup`。导入令牌仅在成功后删除，失败可重试；写入前会创建包含本机项目注册表的安全备份。项目绑定的定时任务若找不到对应本地项目，会保留绑定信息并自动暂停。

## project.mjs (387 行)

项目管理路由。

**主要端点**:
- `GET /api/project` — 获取活动项目和列表
- `GET /api/project/commands` — 获取项目自定义命令（含 name、description、argumentHint、allowEdit、allowCommands、relativePath、filePath、source、pluginName）
- `POST /api/project/select-directory` — 打开系统目录选择器
- `POST /api/project/path` — 按路径设置项目
- `POST /api/project/create` — 在默认 workspace（`~/.quickforge/workspace`）下按名称新建目录并直接注册为活动项目：`{ name }` → `{ project, projects, createdPath, workspaceRoot }`；名称校验（空 / `.` / `..` / `\ / : * ? " < > |` / 控制字符 / 超 64 字符）返回 400 `INVALID_PROJECT_NAME`，目录已存在返回 409 `PROJECT_FOLDER_EXISTS`，无写权限返回 403 `PROJECT_CREATE_DENIED`；不接受 workspace 根目录本身，避免与 `id='default'` 合成项目语义重叠。不走 `select-directory` 的本地限制，远程客户端也可调用
- `POST /api/project/active` — 切换活动项目；`kind === 'bot'` 的项目只返回项目本身、不改写 `activeProjectId`（bot 目录不是「用户的当前项目」）
- `PUT /api/project/:projectId/command-dir` — 保存项目自定义 command 目录，支持一行一个相对路径或绝对路径；读取命令时与默认 `.ai/commands` 合并
- `POST /api/project/:projectId/open-in-explorer` — 在系统资源管理器中打开项目根目录
- `POST /api/project/open-path` — 在系统资源管理器中打开任意目录（相对路径基于活动项目根解析）
- `POST /api/project/command` — 在活动项目的 `.ai/commands/` 下新建命令文件（带 frontmatter 模板，`flag:'wx'` 防覆盖）
- `PUT /api/project/reorder` — 按顺序重排项目列表
- `DELETE /api/project/:projectId` — 删除项目；删除当前项目时活动项目切换到剩余列表中的后继项目，没有剩余项目时前端使用合成的默认 workspace；删除最后一个项目时后端 `workspaceRoot` 回退到默认工作区。

## filesystem.mjs (269 行)

文件系统浏览、目录创建与本机路径打开路由（供目录选择器与对话内点击项目外本地文件使用）。

roots 为 Home/Desktop/Documents/Current project/盘符（Windows 枚举 A-Z 存在盘符，POSIX 为 `/` 与 macOS `/Volumes` 挂载点），已不含 QuickForge 安装目录；allowedRoots 白名单（roots + `os.homedir()` 兜底）由 directories 与 mkdir 共用。

**主要端点**:
- `GET /api/filesystem/roots` — 获取文件系统根
- `GET /api/filesystem/directories?path=...` — 列出目录内容
- `POST /api/filesystem/mkdir` — 在 allowedRoots 白名单内的父目录下创建子目录（名称禁止路径分隔符/`.`/`..`，已存在返回 409）
- `POST /api/filesystem/open-local` — 仅限本机请求（`isLocalRequest === true`，远程客户端返回 403 `LOCAL_OPEN_FORBIDDEN`）：接受任意本机绝对路径（拒绝相对路径、UNC 路径、控制字符与 Windows 保留设备名，不存在返回 404 不泄露宿主路径）；普通文档/图片/表格用系统默认程序打开（失败时降级到文件管理器定位），目录与可执行/脚本扩展名（如 `.exe`/`.bat`/`.ps1`/`.js`/`.sh`/`.lnk` 等）只用系统文件管理器打开/高亮定位、绝不直接执行

## tools.mjs (157 行)

工具定义和执行路由。

**主要端点**:
- `GET /api/tools` — 获取工具定义列表；`manage_global_memory` 仅在 memory 设置开启时返回（且在 `directRouteDisabledTools` 中，不开放 REST 直调）
- `POST /api/tools/:name` — 执行全局工具
- `POST /api/projects/:projectId/tools/:name` — 在项目上下文中执行工具
- 按 Agent 权限模式执行审批检查

## skills.mjs (217 行)

Skills 管理路由。

**主要端点**:
- `GET /api/skills?scope=global|project` — 获取技能列表、已选项和搜索路径。**设置页的技能开关列表**：全局域经 `withoutRequiredSkills()` 过滤掉强制启用的内置 skill（当前只有 `quickforge-api`），所以它没有行、没有开关，也不计入「内置」分组；`selectedSkills` 仍原样返回配置里的名单
- `GET /api/skills?available=true[&projectId=...]` — 返回当前会话可用的已启用技能合并视图（全局已启用 + 项目已启用，含插件技能；按名称去重、项目覆盖全局，与 `loadSkillToolContext` 口径一致；无 projectId 时仅全局已启用，projectId 无效时项目侧为空）。响应 `{ available: true, skills }`，摘要不含 instructions，不影响既有 scope 响应。**强制启用的 skill 照常出现在这里**（输入框「/」菜单与 AI 的可用清单同源）——「不显示」只针对设置页列表
- `GET /api/skills/content?scope=global|project&name=...` — 获取 Skill 正文与元数据（不拦强制启用的 skill：按名读说明书仍可用）
- `GET /api/skills/global` / `GET /api/skills/project` — 获取对应作用域的已选 Skills
- `PUT /api/skills/global` — 更新全局已选 Skills。落盘前经 `withRequiredSkills()`：请求里不带强制启用的 skill、或整个清空，它都会被留下；旧配置 / 旧备份里没有它，下一次保存任何勾选就补回来。这是界面上唯一能「关掉它」的路，所以必须堵死
- `PUT /api/skills/project` — 更新指定项目的已选 Skills（强制名单只管全局域，这里不并入）
- 支持项目级技能发现；内置 `skill-creator` 首次运行时默认加入全局已选项

两个 `PUT` 都拿「当前加载得到的技能」给 `selectedSkills` 做白名单，但会把**原本已启用、此刻解析不出来**的名字留住：SKILL.md 正被编辑器写到一半、文件被占用、插件临时停用，loader 都把这个技能当成不存在，若照样整表覆盖，用户保存任意一次勾选（甚至只是清空）就会把它永久关掉，故障恢复也回不来。保留项等技能重新加载出来后自然回到勾选列表，用户那时再取消即可；从没启用过的野名字仍然被丢掉。

## agent-profiles.mjs (250 行)

Agent Profile 管理路由。

**主要端点**:
- `GET /api/agent-profiles[?projectId=...]` — 列出内置和自定义 Agent Profile；传入有效 `projectId` 时按对应 workspaceRoot 合并项目级 `.claude/agents`、`.quickforge/agents` 文件 profile，省略或无效时保持默认行为（响应形状不变，仍含 disabled，由前端过滤）。
- `POST /api/agent-profiles` — 创建自定义 Agent。
- `GET /api/agent-profiles/available-tools` — 获取第一阶段可配置的 workspace 工具列表。
- `POST /api/agent-profiles/ai-fill` — 使用默认模型生成 Agent 名称、显示名称、描述和系统提示词。HTTP 响应同步等待模型完成，AI 调用总预算 3 分钟（`AI_AGENT_PROFILE_FILL_TOTAL_TIMEOUT_MS`），不再沿用 20 分钟默认档。
- `GET /api/agent-profiles/:id` — 获取单个 Agent。
- `PATCH|PUT /api/agent-profiles/:id` — 更新自定义 Agent；内置 Agent 仅接受 `model`、`thinkingLevel`、`allowMcpTools`、`allowAgentSkills` 字段，用于设置对应覆盖。自定义 Profile 的两个能力开关缺失时默认关闭。
- `DELETE /api/agent-profiles/:id` — 删除自定义 Agent。

内置 Agent 不允许删除，其提示词、工具和运行预算不可修改；模型、思考等级以及 MCP/Agent Skills 能力开关通过 override 管理。

## models.mjs (290 行)

统一模型目录、模型连接测试与提供商级模型发现路由。

**主要端点**:
- `GET /api/models/catalog` — 返回当前可使用的公开自定义模型目录。每个条目携带版本化 `quickforgeModelRef`；不返回 API Key 或请求 Header。
- `POST /api/models/test-connection` — 用当前配置（Base URL、API Key、模型 ID）发送最小请求验证连通性。请求体 `{ model, apiKey? }`（`model` 为完整模型对象，`apiKey` 可选，用于测试尚未保存的配置）；成功返回 `{ ok: true }`，失败返回 `{ ok: false, error }`。错误统一以 HTTP 200 返回，便于前端统一解析。探测的 AI 调用总预算 60 秒（`AI_TEST_CONNECTION_TOTAL_TIMEOUT_MS`），超时按连通失败返回。
- `POST /api/models/provider-discover` — 从服务器 `{baseUrl}/models` 拉取模型 ID 列表（「从服务器拉取模型」入口）：OpenAI 兼容走 `Authorization: Bearer`，Anthropic 走 `x-api-key` + `anthropic-version`；请求体 `{ baseUrl, protocol, apiKey?, headers? }`，不要求已配置任何模型；15 秒超时，返回 `{ ok: true, models: string[] }` / `{ ok: false, error }`，供前端合并为新的模型行。

## hooks.mjs (48 行)

Hooks 设置页配套路由（引擎见 [server/hooks/](../README.md#hooks--hooks-事件钩子)）。仅本机或已认证远程客户端可访问，其余返回 403。

**主要端点**:
- `GET /api/hooks/executions?limit=&offset=` — 分页查询执行记录，返回 `{executions, total, limit, offset}` 信封：`executions` 为该页记录（newest-first），`total` 为执行日志全量条数；`limit` 默认 20、clamp 1–100，`offset` 默认 0，缺省或不可解析参数回落默认值，越界 offset 返回空页但 `total` 不变。记录由引擎持久化到 store `hook-executions`（上限 300 条，内存 buffer 权威），重启后保留。
- `POST /api/hooks/test` — `{hook}` 手动测试：服务端 `normalizeHook` 校验（动作不可用返回 400），以合成 `event:'test'` 上下文执行一次并返回 `{execution}` 记录（带 `test:true`），不写入执行日志。

## scheduled-tasks.mjs (199 行)

定时任务管理路由（薄路由层）：只做参数解析、请求校验与响应组装。领域逻辑按职责拆在 server 根目录四个模块（god-module-decomposition ①，2026-11-12）：

- `scheduled-task-store.mjs` — 任务记录领域规则与存取：输入归一化（`normalizeTaskInput`）、scheduleRule 组装、`calculateNextRun`/`isRecurringTask`、任务 CRUD（`getTasks`/`getTask`/`updateTask`/`createTaskRecord`/`removeTaskRecord`）、SQLite 运行历史装配（`taskRunsService` 单例 + `persistRun`/`getTaskRuns`/`hydrateTaskRuns`）与循环任务状态修复。
- `scheduled-task-executor.mjs` — `executeTask` 会话编排（建 run 记录 → 模型/Profile/项目绑定 → `createAgent` + `runPrompt` → 超时 `abortRun` → 终态落库），进程内活跃 run 追踪（`runningTaskRunIds`，`executeTask` 是唯一写入方）与 `scheduled_task_started/notification` 事件发射。
- `scheduled-task-runner.mjs` — 常驻调度守护循环（30s tick、`start/stopScheduledTaskRunner`、`recoverStaleScheduledTaskRuns` 启动恢复、`configureScheduledRunsRuntimeHooks` 维护暂停钩子），由 `server/index.mjs` 启动链直接调用。
- `scheduled-task-instruction-parser.mjs` — `parseScheduledTaskInstructionWithAi`：自然语言 → cron 任务草稿 JSON 的 LLM 解析。

**主要端点**:
- `GET /api/scheduled-tasks` — 列出任务
- `GET /api/scheduled-tasks/runs` — 分页查询运行历史
- `POST /api/scheduled-tasks/parse` — 使用 AI 将自然语言解析为 cron 任务草稿。HTTP 响应同步等待模型完成，AI 调用总预算 2 分钟（`AI_SCHEDULED_TASK_PARSE_TOTAL_TIMEOUT_MS`）
- `POST /api/scheduled-tasks` — 创建任务
- `PUT /api/scheduled-tasks/:id` — 更新任务
- `DELETE /api/scheduled-tasks/:id` — 删除任务
- `POST /api/scheduled-tasks/:id/pause` — 暂停任务
- `POST /api/scheduled-tasks/:id/resume` — 恢复任务
- `POST /api/scheduled-tasks/:id/run` — 手动触发任务

**调度引擎**: 内置调度器（`server/scheduled-task-runner.mjs` 的 `startScheduledTaskRunner`），支持 Cron 表达式和间隔调度。任务新建/更新保存 `modelRef + model` 展示快照；执行时以后台授权上下文从当前统一目录重新解析，自定义 Provider 已删除时拒绝运行，永不使用旧 transport 快照。任务可通过 `agentId` 绑定 Agent Profile；执行时会追加 profile 系统提示词、限制工具白名单，并在运行历史中记录 `agentId`、`agentLabel` 和 `agentSnapshot`。每个任务可配置 `executionMode`：默认 `serial`，同一任务已有运行实例时跳过新的到期执行；`parallel` 允许同一任务重叠执行。不同任务之间始终并行触发。达到 Agent Profile 运行时限后会调用 `abortRun()`，并以有界等待清理 timeout、Agent 事件监听器、内存/持久化运行 ID；循环任务超时后暂停，已保存的任务会话仍保留供查看。

**任务指令契约**：定时触发与手动运行都复用统一 `runPrompt`；内置 slash command、Skill 和项目自定义命令沿用既有解析、权限与可用性规则，定时任务来源仍拒绝 Goal，工具审批不变。首条用户消息由统一 prompt 流程持久化，路由不再预先 append/persist，因此不再保证首消息在 `onStarted` 前落盘。指令回归见 `tests/server/scheduled-tasks.commands.test.mjs`。

**手动频次请求契约**（POST / PUT 的 `task`）：

| scheduleType | 频次字段 | 语义 |
|---|---|---|
| once | `executeAt`（ISO 日期时间） | 新执行时间必须在未来；仅一次 |
| interval | `intervalValue` 正整数、`intervalUnit: minute/hour/day`、`executeAt` | 新建/切换到间隔时三字段必填；首次执行必须在未来；编辑同一间隔可保留原始过去锚点 |
| daily | `executeTime: HH:mm` | 服务端本地时间 |
| weekly | `weekDays: number[]`、`executeTime` | 非空、0–6、去重排序；保留 `weekDay` 兼容旧客户端（请求有 weekDays 优先，否则显式 weekDay 可覆盖旧数组），返回 weekDay 为首项 |
| monthly | `monthDay: 1..31`、`executeTime` | 缺日取当月最后一天 |
| cron | `cronExpression` | 五字段；支持通配、逗号列表、范围、`*/n` 与数字起点步长；新表达式严格校验，列表裸 `*` 拒绝；历史表达式运行及未改表达式的编辑保留旧范围裁剪/有效项匹配兼容 |

- 间隔校验同时检查首次锚点加一个间隔后的 Date 可表示性，避免可保存但首次推进溢出。真实 scheduler tick 回归覆盖并行启动推进、串行长任务跳槽和暂停/恢复。

- 间隔以 executeAt 为锚点取严格晚于计算基准的下一槽位，错过的槽位跳过、不积压补跑；一天固定 24 小时。历史仅有中文 scheduleRule 的 interval 仍回退解析分钟/小时/天，以原 nextRunAt 补锚点；显式结构化字段优先。每 30 秒检查到期任务，非精确秒级触发。
- 类型切换显式清除无关频次字段，客户端提交的 nextRunAt 不作为常规循环规则；一次任务保留旧 nextRunAt 入参兼容。Cron 日期和星期沿用现有 AND 匹配及最多 366 天搜索窗口；并非完整 Unix Cron 实现。
- 时间算法位于 `server/utils/scheduled-tasks.mjs`；任务记录的领域规则与存取、执行编排、调度循环、LLM 解析分别在 `server/scheduled-task-{store,executor,runner,instruction-parser}.mjs`。测试见 `tests/server/scheduled-tasks.test.mjs`、`scheduled-tasks.execution.test.mjs` 和前端 `scheduled-task-form` / `scheduled-tasks-page` tests。

## shares.mjs (150 行)

分享管理路由。

**主要端点**:
- `GET /api/shares` — 列出当前实例全部分享；可用 `sessionId` 过滤指定会话
- `POST /api/shares` — 创建或更新同一会话的固定分享链接
- `DELETE /api/shares/:shareId` — 兼容旧客户端的停用入口
- `POST /api/shares/:shareId/disable` — 停用分享，立即清除认证令牌并关闭已有共享 SSE
- `POST /api/shares/:shareId/restore` — 按请求中的 `expiresAt` 恢复分享；恢复前验证原会话仍存在
- `POST /api/shares/:shareId/expiration` — 修改仍有效分享的有效期，并关闭旧 SSE 使客户端按新配置重连
- `POST /api/shares/:shareId/update` — 编辑仍有效分享的权限、密码和有效期，修改会使旧共享状态失效
- `DELETE /api/shares/:shareId/permanent` — 永久删除分享记录并关闭已有共享 SSE

## side-chat.mjs

- `POST /api/side-chat/stream` — 接受 `{sessionId?, modelRef, messages}`，返回 `application/x-ndjson`：`meta`、增量 `delta`、终态 `done` 或流内 `error`；流开始前与结束（完成/错误/中止）后自动将侧聊历史原子落盘至 SQLite `session_side_chats`（最多 40 条，外键随 `sessions` 级联删除）。
- `GET /api/side-chat/history?sessionId=...` — 读取指定会话已落盘的侧聊历史（不要求主会话处于内存激活态）。
- `DELETE /api/side-chat/history?sessionId=...` — 显式清空指定会话已落盘的侧聊历史。
- 有 `sessionId` 时流式接口只接受当前已激活的主会话，并通过 `getSessionState` 读取权威消息、模型、thinking 与 `contextCompaction`；压缩会话使用既有 `buildAutoCompactLoopMessages` 语义。路由不会恢复/创建/驱逐 Agent，也不会写入主会话 `session_messages`。
- 主会话沿用服务端权威模型绑定，`modelRef` 通过统一 Model Catalog 重新解析。
- 模型上下文固定 `tools: []`，系统提示明确只读问答；主线上下文先复用 `buildAutoCompactLoopMessages` 与 `serverConvertToLlm`，再投影为仅含 user/assistant 纯文本的消息，忽略 system/tool/toolCall/thinking/非文本块与全部 details，并从最新向前按 120,000 字符确定性裁剪；存在 compact summary 时最多预留 20,000 字符尽量保留。侧聊历史最多 40 条、单条 12,000 字符；主线与侧聊上下文合计不超过 200,000 字符。任何 `toolcall_*` 或 `stopReason: toolUse` 都 fail closed；流随客户端断开中止，响应 `no-store + nosniff`。

## inspector-state.mjs

- `GET /api/inspector-state?sessionId=...` — 读取指定会话已落盘的右侧工作区面板展开态与全部标签页（SQLite `session_inspector_states`，随 `sessions` 外键级联删除）。
- `PUT /api/inspector-state` — 保存指定会话的 `{ open, tabs, activePanelTabId, readerNavigationVisible }`；超过 2MB 预算时自动裁剪大 subagent trace / workflow 日志并按旧到新收敛。
- `DELETE /api/inspector-state?sessionId=...` — 删除指定会话的右侧工作区面板落盘状态。

## shared-conversation.mjs (520 行)

共享会话查看和交互路由。每次请求都会校验停用和过期状态；SSE 在停用、永久删除、链接被替代时立即关闭，并在到期时按时关闭。

**主要端点**:
- `GET /api/shared/:shareId/meta` — 获取分享元数据
- `POST /api/shared/:shareId/unlock` — 密码解锁并写入分享 Cookie
- `GET /api/shared/:shareId/session` — 获取共享会话快照
- `GET /api/shared/:shareId/models` — 从统一 Model Catalog 获取可操作分享可用的公开模型
- `GET /api/shared/:shareId/events` — 订阅共享会话 SSE
- `POST /api/shared/:shareId/message` — 发送消息；非空 `contextReferences` 返回稳定错误 `CONTEXT_REFERENCES_UNSUPPORTED_SHARED`，共享 session/state/SSE 清洗会剥离历史消息 `details.contextReferences`，防止 owner 项目相对路径泄露
- `POST /api/shared/:shareId/model` — 更新模型
- `POST /api/shared/:shareId/thinking-level` — 更新思考等级
- `POST /api/shared/:shareId/abort` — 停止生成
- `POST /api/shared/:shareId/rollback` — 回滚消息
- `GET /api/shared/:shareId/assets/:assetId` — 经分享权限校验读取该会话的生成图片资产

## session-assets.mjs

- `GET /api/session-assets/:sessionId/:assetId` — 读取当前会话的生成图片资产；服务端按会话 bucket 定位文件并返回受控图片 MIME、`nosniff` 与私有不可变缓存头。
- 路由只接受服务端生成的 UUID 图片 ID，不接受任意相对路径。

## lan-access.mjs

LAN 共享访问管理路由。

**主要端点**:
- `PUT /api/lan-access/settings` — 本机更新 LAN 共享设置（密码、启用状态、会话 TTL）
- `GET /api/lan-access/status` — 本机获取完整状态、有效登录会话列表和 LAN 地址；远端只获取是否需要密码
- `POST /api/lan-access/unlock` — 密码认证并创建带 IP、User-Agent 和有效期的登录会话
- `POST /api/lan-access/revoke` — 本机按会话 ID 踢出单个局域网登录会话
- `POST /api/lan-access/revoke-all` — 本机撤销所有局域网登录会话
- 支持暴力破解保护（5 次失败后锁定 5 分钟）

## instructions.mjs (28 行)

**用途**: 提供系统提示词 API。返回基础提示词、指令和 Skills 目录。

## system.mjs (124 行)

`POST /api/system/pasted-file-paths` 接收本次粘贴的一组文件名。仅接受本机网页的动作请求，只查 Windows 文件列表格式；整批文件名按顺序一致才返回路径，不读取文件内容。

**主要端点**:
- `GET /api/system/network` — 网络信息
- `GET /api/system/about` — 包名、版本、GitHub / homepage / issues 地址
- `GET /api/system/update/check` — 检查 npm 分发的 QuickForge Runtime 更新（CLI、本地后端、Web dist、skills、plugins），返回 `channel: "npm-runtime"`、`distribution: "npm"`、`installCommand` 等信息。**非阻塞**：立即返回状态快照 `{ status: "checking" | "ok" | "error", ...结果, checkError?, checkedAt }`，registry 请求由服务端后台刷新（见 `utils/package-update.mjs` 的 `getUpdateCheckState`），网络失败落在 `status: "error"` + `checkError`，不会返回 500；`?force=1` 跳过缓存与失败退避（设置页手动检查使用），前端经 `src/lib/update-check-poll.ts` 轮询到终态。
- `POST /api/system/update` — 启动外部更新器执行 npm Runtime 更新（本机请求限定，需 `x-quickforge-action: update`）；接口返回 `202`、更新日志路径和旧 `bootId`，当前服务随后退出，`update-supervisor.mjs` 在外部执行 `npm install -g <package>@latest` 并自动重启服务。Desktop 客户端更新不走该入口。
- `POST /api/system/restart` — 服务重启

## workspace.mjs

Workspace Inspector 后端 API，同时也是工作区文件与 Git 能力路由：同一文件里既有按需读目录 / 搜索 / 预览，也有一整套 Git 写操作。

**读取端点（Inspector / Composer）**:

- `GET /api/workspace/presentation-download?projectId=...&path=...` — 远程用户手动点击演示文稿时使用。仅允许本机或已认证的应用客户端读取已注册项目内的 `.ppt` / `.pptx` 普通文件；以 `Content-Disposition: attachment` 返回原文件，不转换，也不启动服务器上的应用。
- `GET /api/workspace/children?projectId=...&path=.&limit=&cursor=` — 按需列出一个目录的直接子节点，目录优先并使用大小写不敏感主排序及确定性次级排序；相对路径统一使用 `/`。`cursor` 是当前排序结果中的 offset 编码，不是目录快照，目录在分页间变化时可能出现重复或跳过；响应必含 `root/path/entries/nextCursor/truncated`。单个超大目录仍需读取并排序整层后才能分页
- `GET /api/workspace/search?projectId=...&query=&limit=` — 独立搜索整个项目并按名称/相对路径匹配，不依赖前端已加载节点；至少 2 个字符，结果有上限。底层优先 ripgrep：`rg --files --hidden --no-ignore`（内置 `@vscode/ripgrep` 优先，回退系统 `rg`）拿全量候选清单，Node 侧做与旧遍历一致的路径子串匹配——隐藏文件、敏感文件可见与不尊重 `.gitignore` 均为既有行为，`node_modules`/`.git` 通过 glob 排除对齐 SKIP_DIRS，目录条目从文件路径的父目录推导，Windows 路径归一化为 `/` 风格；带 60 秒超时（超时杀进程树并 504）与 200k 行输出护栏。rg 不可用或执行失败时回退原有栈式遍历（保留每目录 `readdir` 前 realpath validator 与 TOCTOU 缩窗口语义，同样支持取消）。客户端断开（`req` aborted / 连接提前关闭）会中止 rg 子进程或遍历。`truncated: true` 表示还有额外匹配或达到安全上限；rg 不跟随符号链接目录（旧遍历会跟随工作区内安全链接），空目录条目在 rg 路径下不可见
- `GET /api/workspace/mention-children?projectId=...&path=.` — Composer `@` 文件引用专用目录浏览；`projectId` 必须对应仍存在的已注册项目，未知或已删除项目返回 HTTP 404 / `PROJECT_NOT_FOUND`，不会回退默认 workspace。只读取 `path` 的直接子节点并一次返回当前层全部安全文件/目录（目录优先排序），不递归、不分页；始终启用 mention 级敏感路径与 realpath/符号链接边界检查，排除 `.env*`、密钥/证书、credentials/secrets、`.git` 及指向敏感或项目外目标的链接。目录只用于逐层导航，不能成为 context reference
- `GET /api/workspace/file?projectId=...&path=...` — 安全读取 1MB 以内文本文件，返回 Monaco 语言标识；响应含 `size` 与 `mtimeMs`（F13 缓存失效戳）；`&meta=1` 轻量模式走同一安全校验与 stat，仅返回 `{path,size,mtimeMs,language,readonly}` 不读内容（供前端缓存 meta 校验）
- `GET /api/workspace/preview/:projectId/*` — 安全读取项目内静态产物文件，供右侧 Artifact Preview iframe/img 加载 HTML、CSS、JS、图片等资源，并向 Workspace Document Tab 提供 PDF/DOCX/XLS/XLSX/PPTX 二进制流（50 MiB 上限内）；采用 ETag 协商缓存：响应带 `cache-control: private, no-cache` 与强 ETag `"<mtimeMs>-<size>"`（源自 `fs.stat`，零额外 IO），请求带匹配的 `If-None-Match` 时返回 304 且不再读取文件体，文件 mtime/size 变化即生成新 ETag 立即生效；附加 `?__quickforge_check=1` 时仅执行预检并返回文件元数据（含 `mtimeMs`），错误响应包含稳定错误代码、原始报错和请求路径，供前端统一展示 404/403/413/415/500 等状态
- `GET /api/git/status?projectId=...` — 基于 `git status --porcelain=v1 -z --untracked-files=all --branch` 返回扁平的工作区文件变更列表（未跟踪目录展开为具体文件，不返回目录分组项）；`branch`/`detached` 取自同一条命令的 `## ` 头记录（不再单独跑 `branch --show-current`），该命令退出码同时用于判定仓库（非仓库 128 返回 `{ isGitRepository: false, files: [] }`）。默认附加 `git diff HEAD --numstat` 的每个文件增删行数（`additions`/`deletions`）；未跟踪/新增文件按工作区文件行数估算，最多统计排序后的 100 个文件，单文件上限 1MB、单次总量上限 10MB、并发数 6，超限文件仍返回状态但省略增删行数。`light=1` 跳过 numstat 与行数统计，只返回 branch/counts 与文件状态（供分支徽标等只需 branch/counts 的调用方；标题栏需 `additions/deletions` 走 full）。客户端断开（`req` aborted 或连接提前关闭）时中止该链路的 git 子进程（进程树清理）并静默结束，不再白跑到 2 分钟超时；取消贯穿 status/numstat/detached HEAD 兜底子进程，行数统计的文件读取不中止
- `GET /api/git/file-diff?projectId=...&path=...` — 返回单文件 `oldContent/newContent`，供 Monaco DiffEditor 展示。客户端断开（`req` aborted / 连接提前关闭）时中止内部 git status 与 `git show` 子进程（fs 读取不中止，口径同 status）

**写入与打开端点（Git 写操作、外部打开）**:

- `POST /api/workspace/resolve-path` — 将绝对路径解析为当前项目内的相对路径。
- `POST /api/workspace/open-external` — 仅接受本机请求（远程返回 403）。除在资源管理器中定位文件、用 VS Code / IntelliJ IDEA 打开工作区文件外，本机用户还可手动打开演示文稿：传入 `{projectId, path, target: 'presentation'}`，校验文件位于已注册项目内且为 `.ppt` / `.pptx` 普通文件后，交给系统默认应用打开原文件。无需新增依赖；助手生成或展示产物时不会自动启动应用。
- `POST /api/git/stage` — 暂存单个变更文件。
- `POST /api/git/stage-all` — 暂存全部工作区变更。
- `POST /api/git/unstage` — 将单个已暂存文件退回未暂存。
- `POST /api/git/unstage-all` — 将全部已暂存内容退回未暂存。
- `POST /api/git/restore` — 还原单个变更文件；未跟踪文件会被删除。
- `POST /api/git/restore-all` — 还原全部 tracked 变更并清理未跟踪文件。
- `GET /api/git/branches` — 列出本地与远端分支；客户端断开时中止 git 子进程。
- `POST /api/git/checkout` — 检出已有分支。
- `POST /api/git/create-branch` — 从当前 HEAD 创建并检出新分支。
- `GET /api/git/log` — 获取最近提交和 refs 装饰，用于标题栏 Git 图谱弹窗；客户端断开时中止 git 子进程。
- `POST /api/git/generate-commit-message` — 使用当前默认模型根据 staged/unstaged diff 生成 Conventional Commit 提交信息。HTTP 响应同步等待模型完成，AI 调用总预算 2 分钟（`AI_GIT_COMMIT_MESSAGE_TOTAL_TIMEOUT_MS`）；前置的 git diff 子进程另有 2 分钟独立超时。
- `POST /api/git/commit` — 提交已暂存内容；可选 `includeUnstaged` 时先执行 `git add -A`。
- `POST /api/git/push` — 执行 `git push`，无 upstream 等错误直接返回给前端。
- `POST /api/git/commit-and-push` — 提交后执行 `git push`。

**路径边界**:

工作区文件读取、静态预览和外部打开分别使用各自的路径校验及文件类型/大小限制；目录 children/search 会限制在 workspace 内并跳过 `.git`、`node_modules` 及不安全的符号链接。search 对每个待遍历目录在读取前重新校验真实路径，但文件系统检查与后续读取之间仍存在不可完全消除的 TOCTOU；客户端取消请求也不保证已经开始的服务端目录扫描立即停止（git 读接口（status/branches/log/file-diff）与 `/api/workspace/search` 例外：客户端断开时会中止相应 git / rg 子进程与遍历）。

**preview 是路径前缀匹配**：服务端判据为 `url.pathname.startsWith('/api/workspace/preview/')`（`server/routes/workspace.mjs:465`），实际形状是 `/api/workspace/preview/<projectId>/<任意相对路径>`，层数不限；旧文档写的单路径参数 `/api/workspace/preview/:projectId/:path` 会让人误以为只支持一层。

## static.mjs (169 行)

**用途**: 静态文件服务。从 `dist/` 目录提供 Vite 构建产物。
