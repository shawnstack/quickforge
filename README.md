<div align="center">
  <img src="./desktop/assets/icon.svg" alt="QuickForge Logo" width="96" height="96" />

# 速构 QuickForge

### 让 AI 真正在你的项目里持续工作，而不只是停留在聊天框里

**本地优先 · 模型自选 · 权限可控的 AI 工程工作台**

QuickForge 将对话协作、本地代码工程、代码审查与 Git、多轮目标推进、长期驻守的 Bot、三层本地记忆，以及自动化工作流整合在一个本地应用中。先理解项目再动手，关键操作由你把关，所有数据默认留在你自己的电脑里。

[下载桌面版](https://github.com/shawnstack/quickforge/releases/latest) · [快速开始](#快速开始) · [核心能力](#核心能力) · [多端与运行方式](#多端与运行方式) · [更新记录](./CHANGELOG.md)

[![npm version](https://img.shields.io/npm/v/%40shawnstack%2Fquickforge?color=2563eb&label=npm)](https://www.npmjs.com/package/@shawnstack/quickforge) · 当前版本 **2.5.5**
[![npm downloads](https://img.shields.io/npm/dm/%40shawnstack%2Fquickforge?color=0f766e&label=downloads)](https://www.npmjs.com/package/@shawnstack/quickforge)
[![GitHub release](https://img.shields.io/github/v/release/shawnstack/quickforge?color=7c3aed&label=release)](https://github.com/shawnstack/quickforge/releases/latest)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.19-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![License](https://img.shields.io/github/license/shawnstack/quickforge?color=16a34a)](./LICENSE)

</div>

<p align="center">
  <img src="./welcome.png" alt="QuickForge 产品界面" width="920" />
</p>

---

## 你能用 QuickForge 做什么？

把本地代码库、日常研发任务或周期性巡检交给 QuickForge，它不只是陪你问答，而是直接在你的工程环境里把事情落到实处：

- **接手并迭代真实项目**：读取目录、全文检索调用链，用 `/plan` 先做只读调研与方案对齐，确认后再精确改文件、跑测试与构建，并在应用内直接完成 Diff 审查和 Git 提交。
- **交办长任务与多代理协作**：用 `/goal` 设定目标，让 AI 跨多轮持续推进而不是一问一答；复杂任务可拆分给专用 Subagent，或用 `run_workflow` 脚本串联多代理与本地工具并行处理。
- **养自己的专属 Bot**：为巡检、值守、整理等长期工作创建独立 Bot——每个 Bot 拥有持久会话、独占目录和独立记忆，可按心跳定时醒来主动推进，有实质结果时通过桌面通知向你汇报，也可随时投喂指令或手动催醒。
- **越用越顺手的本地记忆**：从你的长期偏好（`MEMORY.md`）、跨会话共享的工作记忆笔记，到自动从历史对话里沉淀出的经验库，常用背景和踩过的坑不必每次重说。
- **桌面、命令行、IDE 与手机协同**：桌面端开箱即用（支持系统托盘、开机自启、多窗口与内嵌 AI 浏览器）；命令行可随手拉起本地服务；支持通过 ACP 接入兼容 IDE；也可配合 Android 远程客户端随时查看进度并接收任务完成提醒。

```mermaid
flowchart LR
    A[接入模型与项目] --> B[规划 /plan · 设目标 /goal · 或交办给 Bot]
    B --> C[按权限审批执行读写与命令]
    C --> D[应用内 Review Diff · Git · 终端验证]
    D --> E[沉淀工作记忆与经验库]
    E --> F[持续迭代或自动化运行]
```

## 为什么选择 QuickForge？

<table>
<tr>
<td width="50%" valign="top">

### 🔌 你的模型，你来选择

不绑定单一厂商。可同时配置 OpenAI 兼容接口和 Anthropic Messages API，自由接入 OpenRouter、DeepSeek、Qwen、LiteLLM、Ollama 等云端或本地模型服务，并按任务随时切换模型与思考强度。

</td>
<td width="50%" valign="top">

### 🛡️ 默认安全，边界透明

默认权限下，只读查看与搜索自动放行，写入文件、执行命令、调用外部工具前都会请求确认；信任当前项目时也可切换为完全访问模式。路径限制、敏感文件拦截与非沙箱命令边界全部明示，不做黑盒承诺。

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🧩 一体化工程工作台

对话、文件阅读与多格式预览、工具调用过程、后台命令输出、代码 Diff Review、Git 图谱、集成终端与工作台调度全部整合在同一界面，无需在聊天窗、终端和多个工具间来回粘贴上下文。

</td>
<td width="50%" valign="top">

### 💻 本地优先，无需云端账号

会话记录、项目配置、API Key、三层记忆、定时任务与日志默认全部保存在本机 `~/.quickforge/` 目录。模型请求直接发往你自己配置的服务商，无需注册 QuickForge 账号。

</td>
</tr>
</table>

## 快速开始

### 方式一：下载桌面版（推荐）

前往 [GitHub Releases](https://github.com/shawnstack/quickforge/releases/latest) 下载适用于 **Windows、macOS 或 Linux** 的安装包。

- 桌面版内置完整运行环境，日常使用无需提前安装 Node.js 或全局 `qf` 命令。
- 支持 Windows 系统托盘 / macOS 菜单栏常驻、多窗口并行、开机自启动（Windows / macOS）以及桌面端专属的内嵌 AI 浏览器。

### 方式二：通过 npm CLI 安装

需要 [Node.js 22.19+](https://nodejs.org/) 和 npm：

```bash
npm install -g @shawnstack/quickforge@latest
qf
```

运行 `qf` 会启动本地服务并自动打开浏览器。常用维护命令：

```bash
qf status          # 查看本地服务运行状态
qf logs            # 查看运行日志
qf restart         # 重启本地服务
qf stop            # 停止本地服务
qf check-update    # 检查新版本
qf update          # 升级到最新版本
```

### 配置你的第一个模型

QuickForge 不内置默认模型。首次打开后，点击 **添加模型**，填写服务商名称、协议类型、API 地址、模型 ID 与 API Key 即可开始。

以 OpenAI 兼容接口为例：

```text
Provider name: OpenRouter / DeepSeek / LiteLLM / Ollama
Protocol type: OpenAI Compatible
Base URL:      服务商提供的 API 地址（通常以 /v1 结尾）
Model ID:      服务商提供的模型 ID
API Key:       本地模型或免鉴权代理可留空
```

> 所有模型配置与 API Key 均保存在本机，请勿公开分享或提交 `~/.quickforge/` 目录。

### 第一次使用建议（5 步上手）

1. 添加一个常用模型。
2. 新建普通对话，或将一个本地代码目录添加为项目。
3. 先用只读模式摸清项目：

   ```text
   /plan 阅读这个项目，梳理目录结构、启动方式和主要风险，先不要修改文件。
   ```

4. 确认方案后，让 AI 动手完成一个小改动（或用 `/goal` 交办需要多轮验证的任务）。
5. 在 **Review** 面板查看改动 Diff、运行测试或构建，确认无误后在内置 Git 面板提交。

<details>
<summary><strong>补充说明：预置 Playwright MCP</strong></summary>

QuickForge 在「设置 → MCP」中预置了 Playwright MCP 配置（默认关闭）。启用后将通过 `npx -y @playwright/mcp@latest` 启动外部浏览器；该能力依赖本机 Node/npm 环境，首次启动需联网下载依赖包。如果使用桌面版，日常网页查看与交互也可以直接使用内置的桌面 AI 浏览器。

</details>

## 核心能力

### 对话、上下文与自适应工作台

- **高效对话控制**：支持流式回复、随时中断、消息编辑重发、回滚、重试、从任意节点创建对话分支，以及草稿自动保存、置顶、归档和全文搜索。
- **防爆窗的长对话管理**：支持一键上下文压缩（`/compact`）、总结并丝滑衔接新对话（`/summary`），以及可按轮数开启的换聊提醒；超大工具输出按需展开加载，兼顾长对话流畅度。
- **开箱即用的内置命令**：内置 `/init`（调研仓库并生成/更新 `AGENTS.md`）、`/plan`（只读规划）、`/goal`（多轮持续目标推进）、`/review`（代码审查）、`/commit`（验证并提交当前任务改动）、`/summary`、`/compact`、`/clear`、`/help`，同时支持用户级、项目级和插件级自定义命令。
- **丰富的本地文件与产物预览**：支持图片附件、剪贴板文件粘贴为路径标签，并内置 Markdown、Mermaid、LaTeX 公式、HTML/SVG、图片、PDF、DOCX、XLSX 等多格式预览。
- **自适应工作台与运行观测**：配置了 Bot 或定时任务时自动呈现「调度台」（翻页时钟、排期队列、运行态与 Bot 舰队）；无排期时自动切换为「最近工作」视图（近期会话、今日活跃节奏与常用项目）；离席支持夜间待机或翻页时钟屏保，并可在设置中按需开启「对话轨迹」排查视图。

### 项目工具、Review 与 Git

- **工作区受限工具链**：普通对话使用默认本地工作区，项目对话绑定指定目录；支持读文件、Ripgrep 全文搜索、新建与精确编辑文件、运行本地命令。
- **后台命令协作**：耗时的构建、测试或长驻命令可在后台运行，结束后自动将状态与输出摘要回传到对话中，运行中随时可终止。
- **内置 Review 与 Git 工作流**：支持工作区变更汇总、单文件 Diff、暂存/取消暂存/还原、AI 生成并编辑提交信息、分支查看/搜索/切换/新建、Git 提交图谱与推送。
- **终端与外部工具联动**：内置集成终端（可用性取决于运行方式和本地环境），支持一键在系统文件管理器、VS Code 或 IntelliJ IDEA 中打开项目和文件。

### Agent 协作、工作流与 Bot

- **Agent Profiles 与 Subagent**：内置只读调研型 `explore` 与通用执行型 `general` 角色，也支持自定义 Agent 的提示词、模型、思考等级、工具白名单与运行预算，将子任务清晰委托给 Subagent 执行并查看完整过程。
- **脚本化工作流编排（`run_workflow`）**：当任务需要扇出并行调研或分阶段流水线处理时，主会话可用受限 JavaScript 脚本编排多个 Subagent 与工作区工具，集中跟踪阶段进度、并发执行状态与最终结果，默认权限下仍保持审批可见。
- **Bot 模式与主动巡检**：在侧栏可一键在「对话 / BOT」间切换。每个 Bot 拥有独立持久化会话、独占目录和专属 `MEMORY.md`，可配置定时心跳自主巡检并把项目任务派发给对应项目子会话，有进展时主动通知，也支持外部收件箱投喂与手动催醒。

### 三层本地记忆

- **用户全局记忆（`MEMORY.md`）**：沉淀跨对话、跨项目的个人偏好、背景与协作习惯，可在设置中随时查看、编辑或关闭。
- **工作记忆（Beta）**：共享笔记目录，一件事一篇笔记、文件名即结论，帮助 AI 在开工前快速回忆既有事实、完工后留存关键结论；退休笔记归档保留、不直接删除。
- **经验库与自动记忆整理**：自动从历史会话中提炼可复用的做法与踩坑教训，写入经验库并按需检索读取，记录每条经验的实际使用频次，并可标记值得升级为 Agent Skill 的高频候选经验。

### 扩展、浏览器与自动化

- **桌面端内嵌 AI 浏览器（仅 Desktop）**：桌面应用内置专属浏览器视图，AI 可直接打开网页、查看结构快照、点击、输入、滚动与截屏；浏览器运行在独立会话分区中，自动拦截本地与内网地址访问，只读浏览动作免反复审批。
- **MCP 与本地插件**：完整支持 stdio、SSE 与 Streamable HTTP 协议的 MCP 服务，以及可扩展自定义工具、Skills 和命令的本地插件体系（内置文档、表格、演示文稿等扩展能力）。
- **Skills 生态兼容**：支持按需加载 Claude、opencode、共享目录及 QuickForge 格式的 Agent Skills，并内置 `skill-creator`、`plugin-creator` 与自省能力 `quickforge-api`。
- **生命周期 Hooks**：支持在 Agent 启停、工具执行前后、等待审批、出错等节点自动触发本地命令或 HTTP Webhook，方便对接通知、审计或外部系统。
- **定时任务与自约续跑**：支持一次性、每日、每周、每月、固定间隔与 Cron 定时任务；同时允许 AI 在确有必要时为未尽事项安排一次性自约班次，完成后记录结论并自动清理。
- **网络、分享与备份**：支持直连、跟随系统代理、手动 HTTP(S) 代理及 PAC 地址（PAC 仅桌面端）；支持带鉴权的局域网访问、可控权限与有效期的对话分享链接，以及按模块导出/导入的配置备份与恢复。

## 多端与运行方式

| 形态 | 适合人群与场景 | 说明 |
|---|---|---|
| **Desktop 桌面版** | 追求开箱即用的日常主力用户 | Windows / macOS / Linux 安装包，内置运行时；独享系统托盘、开机自启、多窗口与内嵌 AI 浏览器 |
| **npm CLI（`qf`）** | 开发者、服务器或终端重度用户 | `npm install -g @shawnstack/quickforge@latest`，需 Node.js 22.19+ |
| **Node.js SDK** | 需要把本地服务嵌入自有工具链的场景 | 通过 `startQuickForge()` 以编程方式启动和管理本地实例 |
| **ACP Agent** | IDE 与第三方 Agent 客户端集成 | 通过 `qf acp` 暴露标准 stdio ACP Agent，复用现有会话与工具体系 |
| **Android 远程客户端** | 离开电脑后随时看进度、收提醒 | 基于 Capacitor 的移动端远程客户端，直连桌面/服务端页面并在后台接收任务完成系统通知 |

<details>
<summary><strong>Node.js SDK 启动示例</strong></summary>

```js
import { startQuickForge } from '@shawnstack/quickforge'

const app = await startQuickForge({
  host: '127.0.0.1',
  port: 5176,
})

console.log(app.url)
```

</details>

## 权限、安全与隐私

QuickForge 能直接读写本地项目文件并执行命令，使用前请了解它的安全边界：

| 机制 | 实际行为与边界 |
|---|---|
| **默认权限模式** | 只读读取与搜索自动放行；写文件、运行命令、调用 MCP/插件等可能改变状态的操作均会弹出确认 |
| **完全访问模式** | 在当前工作区和敏感路径保护范围内自动执行工具，适合可信项目与可信模型 |
| **工作区路径隔离** | 文件工具严格限制在当前工作区内，并校验符号链接解析后的真实路径 |
| **敏感文件拦截** | 默认阻止读写 `.env`、私钥、证书、凭据文件及 `.git/` 等敏感目录 |
| **Shell 命令边界** | 命令以当前操作系统用户权限运行，**不是系统级沙箱** |
| **内嵌浏览器隔离** | 桌面端 AI 浏览器运行在独立分区，在导航与页面请求层面均拦截本机与内网地址 |
| **本地数据归属** | 所有配置、会话与记忆保存在本机 `~/.quickforge/`；仅模型推理请求发送至你配置的服务商 |

重要项目的使用建议：

- 在让 AI 批量改动代码前，先做好 Git 提交或分支隔离。
- 复杂修改优先以 `/plan` 开局，先核对方案再放行改动。
- 仅在可信模型与可信仓库下开启完全访问模式。
- 开启局域网访问或可操作对话分享时，务必设置强密码并限定网络范围与有效期。

完整安全说明见 [SECURITY.md](./SECURITY.md)。

## 数据存储

默认数据目录位于 `~/.quickforge/`（Windows 通常为 `%USERPROFILE%\.quickforge`，可通过环境变量 `QUICKFORGE_DATA_DIR` 自定义）：

```text
~/.quickforge/
├── config/          # 应用、模型、MCP、插件、项目等配置
├── storage/         # 本地 SQLite 数据库（会话、索引、任务运行记录、分享与局域网配置等）
├── memory/          # 三层本地记忆（MEMORY.md、notes/ 工作记忆、experiences/ 经验库与快照）
├── bots/            # 各个 Bot 的独占工作目录与独立记忆
├── agents/          # 自定义 Agent Profiles
├── commands/        # 用户级自定义斜杠命令
├── workspace/       # 普通对话的默认本地工作区
├── cache/           # 可重新生成的本地缓存
└── logs/            # 服务与命令运行日志
```

> 该目录包含 API Key、项目路径、历史对话和命令输出，请勿将其打包上传或公开分享。

## 文档与帮助

- [中文使用教程](./docs/user-guide.zh-CN.md)
- [English User Guide](./docs/user-guide.en-US.md)
- [代码 Wiki 与架构索引](./docs/wiki/README.md)
- [更新记录](./CHANGELOG.md)
- [安全策略](./SECURITY.md)
- [贡献指南](./CONTRIBUTING.md)
- [GitHub Releases](https://github.com/shawnstack/quickforge/releases/latest)
- [问题反馈](https://github.com/shawnstack/quickforge/issues)

## 本地开发

```bash
git clone https://github.com/shawnstack/quickforge.git
cd quickforge
npm ci
npm run dev
```

提交改动前建议运行：

```bash
npm run lint
npm run test
npm run build
```

模块结构与开发约定请查阅 [代码 Wiki](./docs/wiki/README.md) 和 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## License

QuickForge 基于 [MIT License](./LICENSE) 开源。

---

<div align="center">

如果 QuickForge 对你的日常开发有帮助，欢迎点一个 **Star**。<br />
你的反馈、Issue 和贡献，会帮助它成为更好用的本地 AI 工程工作台。

</div>
