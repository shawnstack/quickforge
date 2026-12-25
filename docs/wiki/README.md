# 速构 QuickForge — Wiki 文档

> AI chat application with Agent access modes for local workspace tools.
> React 19 + Vite 8 + Tailwind CSS 4 frontend, local Node.js storage server.

> **改这份 wiki 之前请先知道**：文中所有「某文件 + 行数」都由 `npm run check:wiki` 自动对账（CI 与提交前用 `npm run check:wiki:strict`），改完顺手跑一次。
> 输出怎么读：`DRIFT` = 数字对不上，改文档；`SKIP` = 这处声明解析不到，改写法或补 `NON_REPO_FILES` 白名单；`COUNT MISMATCH` / `TOO FEW CLAIMS PARSED` = 校验器自己出问题了（正则被新写法打穿），不是文档写错。
> 硬约束见下文「行数声明的写法约束」：数字紧跟文件名、表行两种形态、历史叙述带括号、第三方库名进白名单。

## 目录结构

```
quickforge/
├── android/           # Capacitor Android 原生工程（远程客户端薄壳）
├── bin/               # CLI entry point
├── desktop/           # Electron desktop entry point for Windows/macOS/Linux builds
├── server/            # Local API + storage server (Node.js ESM), including ACP stdio agent adapter
├── src/               # React frontend (TypeScript/TSX)
├── scripts/           # Build/packaging helper scripts
├── public/            # Static assets (favicon)
├── docs/              # 项目文档（wiki 开发文档 / architecture 设计文档 / archive 归档）
├── plugins/           # 本地插件（manifest 与 UI/工具实现）
├── skills/            # 内置 Agent Skills
├── tests/             # 测试（server/、frontend/、fixtures/、helpers/）
├── vendor/            # 第三方运行时（node-pty）
├── .github/           # CI workflows, issue/PR templates
├── index.html         # HTML entry
├── vite.config.ts     # Vite + Tailwind config
├── tsconfig*.json     # TypeScript config
├── eslint.config.js   # ESLint flat config
├── package.json       # npm package definition
└── ...                # Other root config files
```

## 行数声明的写法约束

`npm run check:wiki`（`scripts/check-wiki-line-claims.mjs`）会扫描 docs/wiki 下所有 README，把「某文件 + 行数」的写法与仓库真实文件对账。它不是人眼，只认固定几种形态——写歪了要么误报，要么被静默跳过（后者更危险：看起来全绿，其实没查）。本节是硬约束，改文档前先读。

### 1. 数字必须紧跟文件名（60 字符内）

识别规则是「文件名出现后，60 个字符内出现括号数字 + 行」。中间夹太多说明文字、或把行数放到句子末尾，都认不出来。一行里写多个文件时，每个文件各自带自己的数字。**中间不能夹括号**——正则不允许跨越 `（）`，带括号的说明会把这一处挤掉，甚至让引擎把后面的另一个文件名和前面的数字错配（今天在目录树里就踩到过）。

### 2. 表格行只有两种合法形态

```
| 文件 | 说明 | 行数 |
| ---- | ---- | ---- |
| [foo.mjs](相对路径) | 说明文字 | N |
| `foo.mjs` | N |
```

链接式与反引号式都支持；但**表头有行数列就必须每行都给数字**，缺格会被当成没声明（不会报错，只是漏检）。**补行前先数原表列数**：原表只有「文件 | 说明」两列时，不要多粘一列行数。

### 3. 历史叙述必须带括号，否则请别写数字

`原 N 行`、`旧 N 行 → 新 M 行` 这类叙述，校验器是**靠括号先匹配到、再按「原」和箭头排除**的。写成不带括号的散文（例如「…原来五百多行，现在收敛到一百多」），正则根本匹配不到，等于这处数字游离在护栏之外——将来文件再变，没人会提醒你。

规则：要写历史，就写成带括号、含「原」或箭头的形态；不打算被校验的叙述，**不要写具体行数**。同理禁止「约 N 行」「N 行左右」这种模糊写法——「约」会让括号数字失配，数字也就永远没人核。

### 4. 第三方库名进白名单，不要写成本仓库文件

`xterm.js`、`highlight.js` 这类并非本仓库文件的名字，只能写在 `NON_REPO_FILES` 白名单里（脚本内常量）。直接当文件写行数，会变成永久误报，久而久之整段告警都会被忽略——噪声会杀死信号。

### 5. 口径统一 wc -l，且行数可以写多处但每处都必须被覆盖

行数一律按「数换行符」口径（wc -l），不要用把末尾空行也算上的计数方式，两者恒差一。

同一文件允许在目录树、文件清单表、小节标题里都写行数（目录树带行数对读者有信息量），前提是**每一处都能被 check:wiki 覆盖**。覆盖不到就得选一边：要么删掉那里的行数，要么把它的写法补进解析能力，不许留着没人查。

### 6. 本节的示例不得写成真实声明

写文档示例时用 `N`、`行数` 这类占位符，别写真实数字。否则示例本身会被下一次校验当成声明去对账，凭空多出误报。

### 7. 同名文件必须带路径前缀

同名文件在不同子目录时（例如同为 `message-queue.ts` 的实现有三份），声明里要带路径前缀（`panel-decoration/message-queue.ts`）；只写裸文件名会因多义被跳过，等于漏检。路径写错同样解析不到——解析不到就是没查。

### 8. 文件名按「本页源码目录 → 仓库根」两级解析，跨目录必须写仓库根相对路径

校验器先按本页对应的源码目录找，找不到再按仓库根相对路径找；裸文件名只在本页子树内解析，跨目录（`src/lib/`、`src/hooks/` 等）必然落空。识别信号：`unresolved` 涨而 `bad` 不变——那不是通过，是漏检（默认模式不影响退出码，只有 `--strict` 才拦截）。

## Wiki 导航

| 目录 | 说明 |
|------|------|
| `android/` | Capacitor Android 原生工程；内置服务器连接页，通过 Tailscale 加载远端 QuickForge 页面；`QuickForgeNotificationService` 前台服务在后台轮询 `/api/agents`，任务结束时发通知栏提醒（由 `window.QuickForgeBridge` 控制启停） |
| [bin/](bin/) | CLI 入口脚本 (`quickforge.mjs`) |
| `desktop/` | Electron 桌面端入口（Windows/macOS/Linux 构建），复用 `server/public-api.mjs`；通过隔离 preload 暴露窄系统通知与开机自启桥接，由主进程创建原生通知并在点击时恢复/聚焦窗口、打开对应会话；桌面包内置 `server/` 与 `dist/` runtime，不依赖用户本机 Node/npm/qf，且只复用同版本的本地 QuickForge 服务 |
| 内嵌 CDP 浏览器（全栈统一） | `server/browser/` 托管本机 Chromium + 原生 ws CDP 1.3 + WebSocket Screencast 实时视窗 + 进程内 InMemory MCP（`browser`），桌面端、npm CLI、Web 与局域网端统一可用；单 Chromium 运行时按 BrowserSession 隔离用户浏览器与 Agent target；详见 [全栈统一内嵌 CDP 浏览器架构](../architecture/desktop-agent-browser.zh-CN.md) |
| [server/](server/) | 后端服务 (HTTP、Agent管理、存储、路由、工具) |
| [src/](src/) | 前端 React 应用 (组件、Hooks、工具库) |
| [scripts/](scripts/) | 打包辅助脚本 |
| [public/](public/) | 静态资源 |
| [.github/](.github/) | CI、Issue/PR 模板 |
| [根目录配置](root-config.md) | 项目根配置文件说明 |

## 架构与设计文档

| 文档 | 说明 |
|------|------|
| [工作流编排架构](../architecture/workflow-orchestration.zh-CN.md) | `run_workflow` 脚本编排 Agent 与工具（hook 契约、并发与审批、worker 隔离） |
| [SSH 远程执行架构](../architecture/ssh-remote-execution.zh-CN.md) | 对齐业界 Remote-SSH Daemon 标准的远端执行架构：零外部依赖单文件 `qf-remote` 常驻守护进程（UDS/TCP + token 鉴权 + 断线保活与重连续传）、`ssh2` 连接池与 Single-Flight 自动部署、`known_hosts` TOFU/变更阻断、桌面端 `safeStorage` 加密凭证、`WorkspaceBackend` 全工具/回滚/PTY/Workspace/Git 透传，支持 SSH 远程项目与会话级 `executionTarget` |
| [Bot 模式（已落地）](server/bots.md) | 一个 bot = 一条持久会话 + 独占目录 `~/.quickforge/bots/bot-<id 前 8 位>` + 独立 `MEMORY.md` + 可开关心跳；左上角「对话 / BOT」分段切换（仅侧栏展开时显示，折叠态只留展开侧栏按钮）。目录名跟显示名解耦：名字可随时改、可含中文。bot 目录是 `kind: 'bot'` 的注册项目，但不算「用户的当前项目」；bot 模式下主区不显示项目/分支 |
| [Bot 主动性](../architecture/bot-proactivity.zh-CN.md) | 设计文档（**已落地**）：提示词驱动为主轴——心跳指令 = 固定头（自进化授权 + 项目活派活半径：调研和实现一律 spawn 给绑定该项目的子会话，必须带 `--project`）+ bot 可自我修改的操作模板 `.bot/heartbeat.md`（种子引导式防过拟合，缺失回退；半径不进种子）+ 固定尾（`[报告]` 首行、不 commit、不提问）；同一半径另以 `<bot_identity>` 进 bot 会话的系统提示词（只在 bot 项目 ∧ quickforge-api skill 可用时注入），覆盖「用户直接找 bot 聊项目问题」这种没有心跳的场景；`[报告]` 标记 → `bot_heartbeat_notification` → 现有 toast/桌面通知；催醒按钮、`POST /api/bots/:id/inbox` 投喂口；项目半径零代码复用 qf-api（`sessions` 自发现 + `spawn` 绑定项目的子会话）；判活扩展/单跳超时等列为阶段 3 可选 |
| [自进化回路](../architecture/self-evolution-loop.zh-CN.md) | 设计文档（**部分落地**）：把「让 AI 自己改进自己」拆成六环回路（目标→感知→诊断→生成→验证→准入 + 回滚/预算横切），给出三条架构约束（最弱环决定上限、验证者必须与生成者隔离、准入按影响半径而非对错分级）与 R0/R1/R2 三档半径闸门；§10 记录 2026-11-10 落地的 `<continuity>` 提示词块与自约任务删除边界，以及「服务端识别不了调用方时改用声明式校验」这条取舍 |
| [会话消息实时一致性](../architecture/message-log-consistency.zh-CN.md) | 消息日志版本、连接级投递游标、SSE 续传与 `applyLog` 单一投影（双端一致契约） |
| [会话存储 v2](../architecture/session-storage-v2.zh-CN.md) | 会话域存储的当前事实源（SQLite 单一权威、baseline v19 三表、写入/删除/空间回收、备份恢复入口） |
| [SQLite 存储基础层](../architecture/sqlite-storage-foundation.zh-CN.md) | `node:sqlite` 连接、PRAGMA、append-only migration 协议与 baseline v19（历史迁移链已折叠） |
| [会话状态事务化存储](../architecture/session-state-transactional-storage.zh-CN.md) | F8/F9 历史决策记录（CAS、tombstone、拆分写入） |
| [Session Index 基础](../architecture/session-index-foundation.zh-CN.md) / [查询迁移](../architecture/session-index-query-migration.zh-CN.md) | F6/F7 历史决策记录（列表分页索引与降级） |
| [定时任务运行记录 Repository](../architecture/scheduled-task-runs-repository.zh-CN.md) / [权威切换（归档）](../architecture/scheduled-task-runs-authoritative-cutover.zh-CN.md) | F3 当前 repository 契约；F5 为归档历史（phase 状态机与 cutover coordinator 已删除，现为单路径权威） |
| [分享令牌存储迁移（归档）](../architecture/share-token-storage-migration.zh-CN.md) / [LAN 访问存储迁移（归档）](../architecture/lan-access-storage-migration.zh-CN.md) | F10/F11 归档历史（phase 状态机、mirror 队列与 cutover 链已删除，两域均为单路径 SQLite 权威） |
| [插件系统](../architecture/plugin-system.zh-CN.md) / [Agent 能力插件系统](../architecture/agent-plugin-system.zh-CN.md) | 当前 V1 能力与目标架构 |
| [自定义 Agent / Agent Profile](../architecture/custom-agents-design.zh-CN.md) | Agent Profile 架构与存储 |
| [浏览器缓存策略](../architecture/browser-cache-strategy.zh-CN.md) | 应用层缓存分级与已实施范围 |
| [会话打开快路径](../architecture/session-open-fast-path.zh-CN.md) | 打开历史会话的耗时构成、交互契约红线、内容寻址渲染缓存与后续里程碑 |
| [渲染内存与附件边界](../architecture/render-memory-and-attachment-boundary.zh-CN.md) | 流式单份帧、定稿缓存、有界渲染窗口、附件引用与按需读取、首屏压缩 |
| [对话渲染性能与内存评审](../architecture/chat-render-perf-review.zh-CN.md) | 流式稳定块冻结、工具事件合并、装饰固定成本、缓存字节预算与序列化共享（含 5 项否决候选与理由） |
| [对话轨迹](../architecture/conversation-trace.zh-CN.md) | 对话区的只读运行时视图（Turn→Step→Tool 投影、三轨时间总览、检查器、不虚构耗时）；入口是设置项「通用 → 交互 → 对话轨迹」，默认关闭，视图按需懒加载 |
| [记忆体系：工作记忆 + 经验库](../architecture/memory-system.zh-CN.md) | 三层记忆（`MEMORY.md` 偏好 / `working-memory/` 活笔记 / `experiences/` 经验库）+ 生成式索引的渐进式披露 + 记忆整理员「一次一个会话」逐轮起 agent + 整目录快照回滚 |
| [QuickForge 本地 API Skill](../architecture/quickforge-api-skill.zh-CN.md) | 内置 `quickforge-api`：Agent 通过本机 HTTP API 自省与自我操作。`spawn` 默认继承父模型；`result` / `wait` 复用只读会话视图投影最新轮交付，见[使用说明](../../skills/quickforge-api/SKILL.md)。为什么是 skill 而不是通用 HTTP 工具、`run_command` 的环境变量身份注入、白名单端点与不给出口的破坏性端点；以及它为什么是**强制启用、不进技能列表**的（两段系统提示词按它在不在决定写不写） |
| [前端状态管理迁移（Zustand）](../architecture/zustand-migration.zh-CN.md) | App 级状态迁入 `src/stores/` 的 10 个 zustand store（兼容层模式、请求信号替代 window 事件桥、迁移守则与测试适配） |
| [日志系统设计](../architecture/logging-design.zh-CN.md) | 日志分级、落盘与清理 |
| [Android 远程客户端](../architecture/android-remote-client.zh-CN.md) | Capacitor 薄壳、Tailscale 直连与通知 |
| [全栈统一内嵌 CDP 浏览器](../architecture/desktop-agent-browser.zh-CN.md) | 服务端托管本机 Chromium + CDP Screencast 实时视窗、InMemory MCP、按 BrowserSession 隔离 Agent/user target、QuickForge 自端口硬阻断与分源 Fetch 安全策略、崩溃/超时自愈与无浏览器降级 |
| [小版本发布 Runbook](../architecture/patch-release-runbook.zh-CN.md) | patch 发布流程；锁文件需同时用本机 npm 和 CI 对应的精确 npm 版本预检 |
| [Bug 追踪](../bug/README.md) | server / 前端待修 bug 清单 |

## 项目概览

- **名称**: `@shawnstack/quickforge`
- **许可证**: MIT
- **技术栈**: React 19, Vite 8, Tailwind CSS 4, TypeScript 6
- **后端**: Node.js (ESM), 纯 `http` 模块, `@earendil-works/pi-agent-core`, `@earendil-works/pi-ai`
- **四端入口**: CLI (`bin/quickforge.mjs`)、SDK (`server/public-api.mjs`)、Desktop (`desktop/electron-main.mjs`)、Android (`android/` + `capacitor.config.ts`)
- **桌面运行时隔离**: Desktop 安装包包含自身的 `server/` 与 `dist/` runtime，启动时通过 Electron 自带 Node 能力调用 `server/public-api.mjs`，不要求用户安装 Node/npm/qf；server 默认以独立子进程运行（避免同步 SQLite 大事务/GC 停顿冻结 Electron 主进程），设 `QUICKFORGE_DESKTOP_INLINE=1` 才以 inline 内嵌模式运行（需要 Chromium 代理栈/自定义 PAC 地址时使用）；内联服务不得向 Electron 主进程保留 `ELECTRON_RUN_AS_NODE`，该标志仅传给明确使用 Electron 执行 Node 脚本的子进程，避免 Renderer Helper 被误以 Node 模式启动；桌面端默认使用 `QUICKFORGE_DESKTOP_PORT` 或独立端口 `5177`，与 `qf` CLI 默认的 `5176` 分离；仅当已有本地 QuickForge 服务版本与桌面包版本一致时才复用，避免新版桌面壳加载旧 npm 服务的前端资源导致样式/API 错配；复用外部服务时内嵌浏览器通道拿不到，主进程会回收自己起的浏览器 MCP server，面板显示不可用；子进程的工作目录固定为用户主目录（`app.getPath('home')`），因为打包后 `server/` 位于 `app.asar` 内、归档路径不是磁盘目录，拿它当 `spawn` 的 `cwd` 会直接 `ENOENT` 启动失败。
- **桌面托盘**: Desktop 端支持 Windows 系统托盘和 macOS 顶部菜单栏；关闭窗口隐藏到托盘，托盘菜单退出时停止桌面端启动的本地服务
- **开机自启动（桌面端）**: 关于页有开关，读写系统登录项（Windows 注册表启动项 / macOS 登录项），Linux 与未打包的开发模式不显示（开发时 `process.execPath` 是 electron.exe）。状态真相在系统里，前端不持久化；Windows 写入的启动项带 `--hidden`，因此开机拉起时只驻留托盘、不弹主窗口（macOS 用 `wasOpenedAtLogin` 判断）；portable 版写的是 `PORTABLE_EXECUTABLE_FILE` 指向的原始 exe，而不是每次启动都会变的临时解包路径
- **内嵌 CDP 浏览器（全栈统一）**: 桌面端、npm CLI、Web 浏览器与局域网端共用 `server/browser/` 引擎与右侧唯一「浏览器」标签：服务端懒启动本机 Chrome/Edge/Chromium（或附着外部 CDP），通过 `/api/browser/stream` WebSocket 实时推帧并转发键鼠/中文 IME 输入，同时以进程内 `InMemoryTransport` 注册内置 `browser` MCP（`navigate` / `snapshot` / `click` / `type` / `press_key` / `scroll` / `wait_for` / `screenshot` / `evaluate`，只读工具免审批）；安全上永久阻断 QuickForge 自身端口与云元数据地址，公网页面对本机/私网子资源与重定向由 CDP `Fetch.enable` 拦截，本机开发页可联调其他本机端口；工作区文件与图片仍走现有预览，无 Chromium 时自动降级标准 `<iframe>`。详见 [全栈统一内嵌 CDP 浏览器架构](../architecture/desktop-agent-browser.zh-CN.md)
- **ACP Agent**: `quickforge acp` 通过 `@agentclientprotocol/sdk` 的 `AgentSideConnection` 暴露 stdio ACP Agent，桥接现有 `server/agent-manager.mjs` 会话和工具事件。
- **数据存储**: 本地 `~/.quickforge/` 目录 (config / storage / cache / logs)
- **Agent 权限模式**: 默认权限允许读取/搜索当前 workspace，并对写入、命令、MCP/Plugin 等可能影响系统的工具请求审批；完全访问权限等同开发者授权，在既有 workspace 沙箱和敏感文件限制内自动执行工具
- **工作流编排**: 主会话可按需调用 `run_workflow`，用一段短 JavaScript 编排多个 Subagent 与工作区工具（`agent` / `tool` / `parallel` / `pipeline` / `phase` / `log` / `args`）；脚本在独立 worker 线程的 vm 上下文中运行，不暴露 Node globals，最终结果必须 JSON 可序列化；Agent 步骤可点击进入 Subagent 运行详情面板。脚本上限 20KB；默认权限下启动前展示完整脚本并审批一次，**步骤强制串行（并发恒为 1）**以保证审批卡可见，每个 Agent 与 `tool()` 的调用仍走既有审批；只有完全访问模式才使用配置的 `concurrency`（默认 4，上限 8）。默认 24 个 Agent、64 次工具调用、1 小时总时长，可在 `options` 中按 `maxAgents` 1–64 / `maxTools` 1–128 / `concurrency` 1–8 / `maxRuntimeMs` 1 秒–2 小时调整。不开放直接 REST 执行，Subagent 不能递归编排。详见 [工作流编排架构](../architecture/workflow-orchestration.zh-CN.md)
- **Goal 模式（v2 默认）**: 主聊天与定时任务可用 `/goal <目标>` 设定带可验收标准的目标；ACP 与 shared 请求仍拒绝 Goal。v2 使用 4 个持久 phase（active / paused / blocked / complete）+ 进程本地 armed/disarmed，goal 变更以 `goal/change` 事件日志持久化并支持 `{id, revision}` CAS；**v2 没有规划轮**，每一轮都是执行轮，正常轮末持久化后自动进入下一轮。**v2 也没有证据门禁**：`update_goal complete` 是模型自声明的完成路径（`goal_report` 那套 plan + criteria + evidence 强校验只属于 legacy 引擎，v2 会话故意不挂载它）；提示词层面要求 `blocked` 前同一阻塞条件至少连续 3 轮。重启/fork 后 active 目标保持 active 但 disarmed，必须显式 `/goal resume`；`clear` 写 tombstone。旧会话继续走 legacy 13 状态引擎（设置·通用「Goal 引擎」可切换或 `QUICKFORGE_GOAL_ENGINE=legacy`）。详见 [服务端 Goal v2 契约](server/README.md#goal-v2默认servergoal)

- **多模型供应商**: OpenAI 兼容 `/v1/chat/completions` 和 Anthropic Messages API
- **存续与自约任务（`<continuity>`）**: 内置 `quickforge-api` skill 可用时，系统提示词注入 `<continuity>`——告诉 AI 它不必只在被叫的时候存在，可以给自己排一个定时任务班次，把「想做但本次做不完的事」交给未来的自己。配套的规矩写在同一块里：三个条件都成立才值得排（本次做不完 / 下一个你能从你写下的字明白为什么 / 值得一次模型调用）、说不出第一步就闭嘴、**什么都不做是正确的选择**、最多存在一条、建前先 `tasks` 查、`instruction` 当成给下一个自己的信来写、醒来先 `tasks` + `task-runs` 认领自己、干完先把结论写进工作记忆或经验库再删掉自己、在 `[自约]` 会话里不许再排班（防指数增长）。落地细节：`task-add --self-scheduled` 会自动把标题加上 `[自约]` 前缀并把 `createdBy` 记成 `'agent'`；只有这种任务允许 `task-delete` 收掉——脚本固定带 `?selfScheduledOnly=1`，服务端据此校验并对其余任务返回 403，而界面删除不带该参数所以行为不变。存量任务没有 `createdBy` 字段，一律按 `'user'` 处理。
- **工作记忆**: 默认开启，可在「设置 → 记忆 → 工作记忆」关闭。开启后系统提示词注入 `<working_memory>`：共享笔记目录 `~/.quickforge/memory/notes/`、几条原则和内部笔记提示词（以压缩摘要提示词为底本改写成大白话，属于内部契约，设置页不暴露也不接受修改）。原则只讲机制和触发点——开工前先列目录挑相关的读（名字都不相关就别继续翻），**觉得任务做完时回头看一眼有没有值得留给下次的东西，没有就不写**，不规定固定小节模板。一个 Markdown 文件只记一件事，文件名就是内容的一句话总结；读写走 `list_memory_notes` / `read_memory_note` / `write_memory_note` / `move_memory_note` 四个工具（路径锁死在工作记忆与经验库两个目录内，不新增沙箱放宽，也**没有删除**——退休的笔记挪进 `_archive/`）。设置页的笔记区是只读的：按更新时间倒序分页列出标题与时间，每条可「打开」在系统文件管理器里选中该文件，目录行另有「打开文件夹」，不提供正文编辑。详见 [记忆体系：工作记忆 + 经验库](../architecture/memory-system.zh-CN.md)
- **经验库**: `~/.quickforge/memory/experiences/`，一条经验一个文件（文件名即结论；文件头是 front matter：`title` / `description` / `general` / `candidate_skill`，正文是「怎么做 / 坑 / 来源」）。系统提示词里**只给一句指路**（索引 `index.md` 本体不注入：它 200 行封顶、一行只有文件名，`（特殊）` 标记只对某个项目成立的条目），想看清单要自己 `list_memory_notes`，正文按需 `read_memory_note` 读——这就是渐进式披露。触发点和经验库的「名字即结论」写在同一块里：**动手做一件看起来以前解决过的事之前先列一次目录**，都对不上就别翻。`read_memory_note` 打开经验时记一次使用（`experience_reads` 表，一条经验一行：次数 + 最后时间），设置页经验列表逐条显示「用过 N 次 · 上次 X」或「还没被打开过」；这个数字只给人看，不驱动整理员的归档判断（整理员自己的读取不计入）。经验由记忆整理员自动写入、无需人工审核；`candidate_skill: true` 的条目在索引里显示 `★`，升级成 Agent Skill 仍需人点头，且只有 `general: true` 的经验才可能带 ★。「设置 → 记忆 → 梦境记忆」默认开启，每天 03:00 调用模型整理记忆。工作记忆与梦境记忆均保留已保存的关闭选择。梦境记忆页的经验库列表只读，按 20 条/页分页列出（与工作记忆笔记列表同一交互；搜索结果从第 1 页开始），每条经验可「打开」在系统文件管理器里选中该文件，工具条另有「打开文件夹」（与工作记忆的笔记「打开」同一套服务端动作，`note-store.mjs` 的 `revealNoteFile`）

## 快速链接

- [README](https://github.com/shawnstack/quickforge#readme)
- [CHANGELOG](../../CHANGELOG.md)
- [CONTRIBUTING](../../CONTRIBUTING.md)
- [DESIGN_LANGUAGE](../../DESIGN_LANGUAGE.md)
- [LICENSE](../../LICENSE)
- [SECURITY](../../SECURITY.md)
