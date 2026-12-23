<div align="center">

![QuickForge Logo](./desktop/assets/icon.svg)

# 速构 QuickForge

### 让 AI 真正在你的项目里持续工作，而不只是停留在聊天框里

**本地优先 · 模型自选 · 权限可控 · 可长期值守的 AI 工程工作台**

QuickForge 将对话协作、本地与 Remote-SSH 代码工程、实时 Diff 审查与 Git / Worktree、`/goal` 多轮目标推进、`run_workflow` 多代理编排、长期驻守的专属 Bot、三层本地记忆，以及内联交互卡片整合在一个轻盈克制的本地应用中。

先理解代码再动手，关键操作由你把关，所有数据默认留在你自己的电脑里。

[下载桌面版](https://github.com/shawnstack/quickforge/releases/latest) · [界面一览](#界面一览) · [快速开始](#快速开始) · [核心能力](#核心能力) · [安全与隐私](#权限安全与隐私) · [更新记录](./CHANGELOG.md) · 当前版本 **2.7.2**

[![npm version](https://img.shields.io/npm/v/%40shawnstack%2Fquickforge?color=2563eb&label=npm)](https://www.npmjs.com/package/@shawnstack/quickforge)
[![npm downloads](https://img.shields.io/npm/dm/%40shawnstack%2Fquickforge?color=0f766e&label=downloads)](https://www.npmjs.com/package/@shawnstack/quickforge)
[![GitHub release](https://img.shields.io/github/v/release/shawnstack/quickforge?color=7c3aed&label=release)](https://github.com/shawnstack/quickforge/releases/latest)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.19-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![License](https://img.shields.io/github/license/shawnstack/quickforge?color=16a34a)](./LICENSE)

</div>

![QuickForge 主工程工作台：三栏布局、工具调用折叠、内联交互卡片与实时代码审查 Diff](./docs/images/readme/01-hero-workbench.png)

> 左侧导航与项目会话 · 中间对话流（思考/工具折叠 + 内联交互卡片 `<card>` + 上下文占用环）· 右侧实时 Diff 审查与 Git 工作流

---

## 为什么选择 QuickForge？

多数 AI 工具要么停留在“复制粘贴代码”的聊天窗口，要么把你的代码和凭据锁进黑盒云端。QuickForge 为真实日常研发打造：

| 核心优势 | 你将获得什么 |
|---|---|
| **🔌 你的模型，你来选择** | 不绑定单一厂商，无需注册 QuickForge 云端账号。同时支持 **OpenAI 兼容接口** 与 **Anthropic Messages API**，自由接入 Claude、GPT、DeepSeek、Qwen、OpenRouter、LiteLLM、Ollama 等云端或本机模型，并按任务随时切换模型与 5 档思考强度（`关 / 低 / 中 / 高 / 超高`）。 |
| **🛡️ 默认安全，边界透明** | 默认权限下，只读查看与全文检索自动放行，任何写入文件、执行命令、调用 MCP / 插件或远端 SSH 变更前都会弹出**权限确认卡片**；信任项目时可一键切换为「完全访问」。路径隔离、敏感文件拦截与非沙箱 Shell 边界全部明示，不做黑盒承诺。 |
| **🧩 从调研到提交，一屏闭环** | 对话、工具调用时间线、后台命令回传、内联交互卡片、代码 Diff 审查、Git 分支图谱与 Worktree 合流、集成终端、桌面端内嵌 AI 浏览器全部原生整合在同一工作台，告别在聊天窗、终端与编辑器间反复搬运上下文。 |
| **🤖 不止被动问答，还能持续值守** | 用 `/goal` 驱动跨轮次目标闭环，用 `run_workflow` 编排多 Agent 并行调研与复验，或者创建你的专属 **Bot**——拥有独占目录、定时心跳、置顶动态摘要与对话内自省，配合**三层本地记忆**越用越懂你的仓库与习惯。 |

```mermaid
flowchart LR
    A[接入任意模型与本地 / SSH 项目] --> B[规划 /plan · 设目标 /goal · 或交办给 Bot]
    B --> C[按权限审批执行读写、命令与多代理工作流]
    C --> D[应用内 Review Diff · Worktree 合流 · 终端验证]
    D --> E[沉淀用户记忆 / 工作记忆 / 梦境经验库]
    E --> F[持续迭代或按心跳自主巡检]
```

---

## 界面一览

以下界面均严格按 QuickForge 真实前端设计语言与交互结构呈现，带你快速预览 6 大高频工程场景：

### 1. 一体化工程工作台：对话协作、内联交互卡片与实时 Diff 审查

在同一个轻盈克制的三栏界面中完成上下文阅读、代码改动与验收（见上方主视觉界面，或在下方展开细看）：

- **清晰的执行过程**：思考过程与工具调用自动归组折叠，展开时通过细连接线清晰呈现阶段归属与每步耗时。
- **内联交互卡片（`<card>`）**：AI 可直接在回复中渲染指标统计、对比条、趋势图、时间线、实时清单与交互表单，结论不再淹没在纯文本里。
- **右侧即时 Review**：改动文件增删统计、行内 Diff 预览、单文件暂存/还原、AI 生成提交信息与一键推送触手可及。

### 2. 默认安全、`/goal` 多轮推进与 Remote-SSH / Worktree 远端开发

把复杂工程任务交给 AI（无论在本机还是远端 Linux 服务器），同时牢牢握住控制权：

- **可审计的权限确认卡片**：每次写文件、跑命令或操作远端主机前，卡片明确展示目标路径、完整命令与风险提示，支持「拒绝」或「仅本次允许」。
- **`/goal` 多轮持续推进**：底部紧贴输入框的 Goal 状态条实时显示当前阶段（`执行中 / 需要你处理 / 已暂停 / 已受阻 / 已完成`）与分段验收进度，可随时暂停、继续或打开右侧目标详情面板。
- **Remote-SSH 常驻守护进程 & Git Worktree**：通过零外部依赖单文件守护进程 `qf-remote`（UDS/TCP 复用、断线重连续传、`known_hosts` 校验与系统密钥链凭证）把工具链与终端透传至远端主机，并可在独立 Worktree 隔离改动、验证通过后一键**合流回主分支**。
- **后台命令不阻塞对话**：耗时构建与测试转入后台运行，结束后自动将退出码与输出摘要回传到当前对话流。

![权限确认卡片、Goal 多轮目标控制条与 Remote-SSH / Worktree 远端执行](./docs/images/readme/02-safety-goal-approval.png)

### 3. 多 Agent 分工与 `run_workflow` 脚本化编排（支持深色模式）

面对需要多路并行调研或分阶段流水线的复杂任务，主会话可直接编排多个专用子智能体协同作战：

- **专用 Agent Profiles**：内置只读调研型 `explore` 与通用执行型 `general`，并支持自定义角色提示词、模型、工具白名单与预算上限。
- **脚本化工作流（`run_workflow`）**：在隔离 Worker VM 中用简洁 JavaScript 串联 `parallel()` 并行扇出与 `pipeline()` 阶段流水线；默认权限下先展示完整脚本审批并串行执行，完全访问模式下支持多路并发。
- **树状执行轨迹**：右侧工作流面板按阶段吸顶呈现每个 Agent 行及其缩进归属的 `tool()` 明细，点击任意 Agent 可直达独立运行详情。

![多 Agent 协作与 run_workflow 工作流编排深色界面](./docs/images/readme/03-workflow-multi-agent.png)

### 4. 专属 Bot 模式：定时心跳、置顶动态摘要与对话内自省

在侧栏顶部一键从 **「对话」** 切换至 **「Bot」**，为巡检、值守、日报整理等长期事务养出专属常驻助手：

- **独立身份与多造型互动吉祥物**：每个 Bot 拥有持久会话、独占工作目录（`~/.quickforge/bots/bot-<id>`）、独立 `MEMORY.md` 以及可定制的多造型桌宠吉祥物（软团子 / 小机宠 / 小猫等）。
- **定时心跳与主动汇报**：按设定间隔自动醒来检查仓库或收件箱，需要改代码时自动派生绑定项目的子会话执行，有实质进展时通过桌面原生通知提醒你，也支持随时「催它一下」。
- **置顶动态摘要与对话内自省**：右上角悬浮置顶摘要按你离开时段汇总进展并支持一键跳转锚点；Bot 还会定期在对话流中以五步时间线透明自省、整理私有记忆并保留快照，且严格不擅自修改项目脚本。

![Bot 模式、置顶摘要浮窗与五步对话内自省时间线](./docs/images/readme/04-bot-proactive-reflection.png)

### 5. 自适应工作台与调度台：翻页时钟、排期队列与 Bot 舰队

当你配置了定时任务或常驻 Bot 时，工作台自动呈现**调度台**视图（无排期时自动切换为「最近工作」活跃视图）：

- **高辨识度运行态势**：顶栏机械翻页时钟与跑道追光灯带一眼感知系统脉搏；高对比「下一件」焦点卡以进度环与大号倒计时标出下一次唤醒，支持一键「立即催醒」。
- **全局掌控不漏项**：未来调度时间轴、按类型筛选的排期队列（Bot 心跳 / 定时任务 / AI `[自约]` 续跑班次），搭配右侧「在跑」「活跃项目」「最近完成」「全部 bot」卡片，离席还支持翻页时钟屏保与夜间待机。

![QuickForge 自适应工作台调度台与机械翻页时钟](./docs/images/readme/05-workbench-dispatch.png)

### 6. 三层本地记忆体系：用户偏好、工作记忆与梦境经验库

让 AI 越用越懂你的项目上下文、个人习惯与踩过的坑，且全部本地留存、可检索、可回滚：

1. **用户记忆（`MEMORY.md`）**：沉淀跨项目的语言风格、技术栈偏好与协作约定，设置页随时可编辑或开关。
2. **工作记忆（`notes/`）**：共享笔记目录，一件事一篇活笔记、文件名即结论，帮助 AI 开工前按需回忆事实、完工后留存结论；过期笔记归档至 `_archive/` 永不误删。
3. **梦境记忆 · 经验库（`experiences/`）**：每日定时逐会话自动提炼可复用做法与踩坑教训，渐进式按需加载并统计实际使用频次，高频通用经验自动标记 `★ 候选技能` 供升级为 Agent Skill，每次整理前自动保留整目录原文快照以便一键回滚。

![QuickForge 三层本地记忆与梦境记忆经验库设置界面](./docs/images/readme/06-memory-and-remote.png)

---

## 快速开始

### 方式一：下载桌面版（推荐）

前往 [GitHub Releases](https://github.com/shawnstack/quickforge/releases/latest) 下载适用于 **Windows、macOS 或 Linux** 的安装包：

- **开箱即用**：内置完整运行时，无需本机提前安装 Node.js 或全局 `qf` 命令。
- **桌面原生体验**：支持 Windows 系统托盘 / macOS 菜单栏常驻、多窗口并行、开机自启（Windows / macOS）、系统原生任务完成通知，以及桌面版专属的**内嵌 AI 浏览器**。

### 方式二：通过 npm CLI 安装

需要 [Node.js 22.19+](https://nodejs.org/) 和 npm：

```bash
npm install -g @shawnstack/quickforge@latest
qf
```

运行 `qf` 后将启动本地服务并自动打开浏览器。常用维护命令：

```bash
qf status          # 查看本地服务运行状态
qf logs            # 查看运行日志
qf restart         # 重启本地服务
qf stop            # 停止本地服务
qf check-update    # 检查新版本
qf update          # 升级到最新版本
qf acp             # 以标准 stdio ACP Agent 模式启动（供兼容 IDE 接入）
```

### 配置你的第一个模型

QuickForge 不内置云端账号或默认模型。首次打开后点击 **添加模型**，填入你自己的服务商信息即可：

```text
Provider name: OpenRouter / DeepSeek / Qwen / LiteLLM / Ollama
Protocol type: OpenAI Compatible 或 Anthropic Messages
Base URL:      服务商 API 地址（OpenAI 兼容接口通常以 /v1 结尾）
Model ID:      目标模型 ID
API Key:       本地模型（如 Ollama）或免鉴权代理可留空
```

> 所有模型配置与 API Key 仅保存在本机 `~/.quickforge/` 目录（桌面端 SSH 凭证采用系统安全存储加密），请勿公开分享或提交该目录。

### 5 步实战上手

1. **添加模型**：配置一个日常主力模型，按需选择思考强度。
2. **绑定项目**：新建普通对话，或将一个本地代码目录 / Remote-SSH 远端目录添加为项目。
3. **只读摸清代码库**：先用 `/plan` 对齐方案，不改任何文件：
   ```text
   /plan 阅读这个项目，梳理入口、核心调用链和主要风险，先不要修改文件。
   ```
4. **可控执行与长任务推进**：确认方案后直接让 AI 动手，或用 `/goal` 交办需要多轮修改与回归测试的目标；高危操作由你点击确认后放行。
5. **一屏验收并提交**：在右侧 **审查** 面板核对 Diff、确认测试通过，必要时从 Worktree **合流回主分支**，再用 AI 生成提交信息完成 Git 提交。

### 内置斜杠命令速查

| 命令 | 作用 |
|---|---|
| `/init` | 调研当前仓库，生成或更新项目级 `AGENTS.md` |
| `/plan` | 切换只读规划模式，先调研、出方案，确认后再动手 |
| `/goal` | 设定带可验收标准的目标，驱动多轮持续执行直到达成 |
| `/review` | 审查当前工作区改动与潜在边界缺陷 |
| `/commit` | 核对改动并辅助验证、生成提交信息并完成 Git 提交 |
| `/compact` | 一键压缩当前长对话上下文，防止上下文窗口溢出 |
| `/summary` | 总结当前会话进展并丝滑衔接到新对话 |
| `/clear` / `/help` | 清空当前上下文 / 查看可用命令（支持用户级、项目级与插件级自定义命令） |

---

## 核心能力

### 对话引擎、可视化与运行观测

- **全掌控对话流**：流式输出、随时中断、编辑重发、精准回滚、从任意消息节点创建分支、草稿自动保存、置顶、归档与全文检索；对话末尾支持智能**下一步意图建议**与标准/宽屏内容列宽实时切换。
- **长对话防爆窗**：底部实时上下文占用圆环（悬停查看系统提示词 / 工具 / 技能 / 消息 Token 明细）、`/compact` 一键压缩、`/summary` 衔接新聊与超大工具输出按需展开。
- **内联交互卡片（`<card>`）**：内置 `inline-cards` 插件，支持统计指标、占比、趋势线、对比条、时间线、标签页、轮播、翻卡、表单、滑块、清单及本地公式计算（`{formula}` / `<calc>` / `<when>`）。
- **多格式产物预览与对话轨迹**：原生支持图片、Markdown、Mermaid 图表、LaTeX 公式、HTML/SVG、PDF、DOCX、XLSX 预览；设置中可按需开启只读**对话轨迹（Trace）**视图排查 Turn → Step → Tool 执行细节。

### 本地 & 远端工程工具、Git 与 Worktree

- **工作区受限工具链**：内置读文件、Ripgrep 全文搜索、新建与精确锚点编辑、同步/后台 Shell 命令、交互式提问（`ask_user`）与待办清单（`todo_write`）。
- **Remote-SSH 全链路远端开发**：通过零依赖 `qf-remote` 守护进程把文件读写、搜索、命令、回滚、Git 与 PTY 终端无缝透传至远端 Linux 主机，并支持会话级目标切换与全局 SSH 总开关。
- **Git Review、提交图谱与 Worktree 隔离**：支持未暂存/已暂存/全部分支/上一轮更改筛选、行内 Diff、AI 生成提交信息、可视化提交图谱，以及全局/项目级 **Git Worktree** 创建、隔离开发与一键**合流回主分支**。
- **集成终端与外部 IDE 联动**：内置交互式 PTY 终端，并支持一键在系统文件管理器、VS Code 或 IntelliJ IDEA 中打开项目或直达文件行号。

### 多代理协作、Bot 与自动化生态

- **Agent Profiles、Subagent 与 `run_workflow`**：支持自定义子代理配置、独立上下文委派与脚本化多阶段并行编排，并内置 `quickforge-api` 自省能力。
- **专属 Bot 与自约续跑（`<continuity>`）**：Bot 支持心跳唤醒、外部收件箱投喂（`POST /api/bots/:id/inbox`）、结果优先展示模式与自动自省；普通会话与 Bot 均可按需为未尽长任务安排一次性 `[自约]` 班次，完工记录结论后自动清理。
- **桌面端内嵌 AI 浏览器（仅 Desktop）**：基于独立分区的原生浏览器视图，AI 可直接打开网页、读取结构快照、点击、输入、滚动与截屏；导航与页面请求双层拦截本机与内网地址，只读浏览动作免反复审批。
- **MCP、本地插件、Skills 与 Hooks**：完整支持 stdio / SSE / Streamable HTTP 协议 MCP（预置 Playwright MCP，默认关闭）；兼容 Claude / opencode / QuickForge 格式 Agent Skills；内置文档/表格/演示插件；支持在 Agent 启停、工具前后、审批与出错节点触发本地命令或 HTTP Webhook。
- **网络代理、局域网与备份**：支持直连、跟随系统代理、手动 HTTP(S) 代理及 PAC（桌面端）；支持带鉴权与有效期的局域网访问、对话分享链接，以及按模块导出/导入的配置备份与恢复。

---

## 多端与运行方式

| 形态 | 适合场景 | 使用方式与特点 |
|---|---|---|
| **Desktop 桌面版** | 日常主力研发与 Bot 值守 | Windows / macOS / Linux 安装包，内置运行时；独享系统托盘、开机自启、多窗口、原生通知与**内嵌 AI 浏览器** |
| **npm CLI（`qf`）** | 终端重度用户与本地快速启动 | `npm install -g @shawnstack/quickforge@latest`，需 Node.js 22.19+ |
| **Node.js SDK** | 嵌入自有内部平台或工具链 | 通过 `startQuickForge()` 以编程方式启动并管理本地实例 |
| **ACP Agent** | 接入支持 ACP 的 IDE 与客户端 | 运行 `qf acp` 暴露标准 stdio ACP Agent，复用全部会话、记忆与工具 |
| **Android 远程客户端** | 离席随时看进度、收完工提醒 | 基于 Capacitor 的移动端远程壳，通过局域网 / Tailscale 直连服务端，后台接收任务完成系统通知 |

### Node.js SDK 启动示例

```js
import { startQuickForge } from '@shawnstack/quickforge'

const app = await startQuickForge({
  host: '127.0.0.1',
  port: 5176,
})

console.log(app.url)
```

---

## 权限、安全与隐私

QuickForge 可直接读写本地与远端项目文件并执行命令，所有安全边界完全透明：

| 机制 | 实际行为与边界 |
|---|---|
| **默认权限模式** | 只读读取与搜索自动放行；写文件、运行命令、调用 MCP / 插件或远端变更前均弹出审批确认 |
| **完全访问模式** | 在当前工作区与敏感路径保护内自动执行工具，仅建议用于可信项目与可信模型 |
| **工作区路径隔离** | 文件工具严格校验真实解析路径（含符号链接），防止越界读写 |
| **敏感文件拦截** | 默认阻止读写 `.env`、私钥、证书、凭据文件及 `.git/` 等敏感目录 |
| **Shell 命令边界** | 命令以当前系统（或远端 SSH）用户权限运行，**不是系统级沙箱** |
| **内嵌浏览器隔离** | 桌面端 AI 浏览器运行在独立 Session 分区，导航与页面请求双层拦截本机与内网地址 |
| **SSH 凭证与主机校验** | 支持 `known_hosts` TOFU / 指纹变更阻断，桌面端密钥与密码采用系统 `safeStorage` 加密 |
| **本地数据归属** | 所有配置、SQLite 会话与三层记忆保存在本机 `~/.quickforge/`；仅推理请求发往你自选的模型服务商 |

重要项目建议：批量修改前先做好 Git 提交或启用 Worktree 隔离；复杂变更以 `/plan` 开局；开启局域网访问或可操作分享链接时务必设置强密码与有效期。完整安全说明见 [SECURITY.md](./SECURITY.md)。

---

## 本地数据存储

默认数据目录位于 `~/.quickforge/`（Windows 为 `%USERPROFILE%\.quickforge`，可通过环境变量 `QUICKFORGE_DATA_DIR` 自定义）：

```text
~/.quickforge/
├── config/          # 应用、模型、SSH 主机、MCP、插件与项目配置
├── storage/         # 本地 SQLite 数据库（会话日志、索引、任务记录、分享与局域网配置）
├── memory/          # 三层本地记忆（MEMORY.md、notes/ 工作记忆、experiences/ 经验库与快照）
├── bots/            # 各个 Bot 的独占工作目录、心跳模板与私有记忆
├── agents/          # 自定义 Agent Profiles
├── commands/        # 用户级自定义斜杠命令
├── workspace/       # 普通对话默认工作区
├── cache/           # 可重新生成的本地缓存
└── logs/            # 服务与命令运行日志
```

> 该目录包含 API Key、项目路径、历史对话与命令日志，请勿打包上传或公开分享。

---

## 文档与帮助

- [中文使用教程](./docs/user-guide.zh-CN.md) · [English User Guide](./docs/user-guide.en-US.md)
- [代码 Wiki 与架构索引](./docs/wiki/README.md)
- [设计语言规范](./DESIGN_LANGUAGE.md)
- [更新记录](./CHANGELOG.md) · [安全策略](./SECURITY.md) · [贡献指南](./CONTRIBUTING.md)
- [GitHub Releases](https://github.com/shawnstack/quickforge/releases/latest) · [提交 Issue / 功能建议](https://github.com/shawnstack/quickforge/issues)

---

## 本地开发

```bash
git clone https://github.com/shawnstack/quickforge.git
cd quickforge
npm ci
npm run dev
```

提交改动前建议运行验证：

```bash
npm run lint
npm run test
npm run check:wiki:strict
npm run build
```

模块结构、架构文档与开发约定请查阅 [代码 Wiki](./docs/wiki/README.md) 和 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## License

QuickForge 基于 [MIT License](./LICENSE) 开源。

---

<div align="center">

如果 QuickForge 让你的日常研发更顺手，欢迎点一个 **Star** ⭐

你的反馈、Issue 和 PR，会帮助它成为更好用的本地 AI 工程工作台。

</div>
