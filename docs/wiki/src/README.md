# `src/` — React 前端

基于 React 19 + TypeScript 6 + Tailwind CSS 4 的前端应用。

## 目录结构

```
src/
├── assets/              # 图标资源：81 个 svg（Material 主题 v5.36.1 子集）+ 上游 README，共 82 个文件
├── components/          # React 组件，详见 [components 文档](components/README.md)
│   ├── chat/            # 聊天面板（含多个子模块）
│   ├── preview/          # 网页预览内容组件（iframe 加载本地 dev server URL）
│   ├── scheduled-tasks/ # 定时任务页面
│   ├── dreaming/       # 梦境记忆设置页（开关 / 定时 / 运行历史 / 经验库浏览）
│   ├── share/           # 对话分享
│   ├── sidebar/         # 侧边栏
│   ├── terminal/         # xterm.js 多终端 Dock
│   ├── ui/              # 基础 UI 组件
├── hooks/               # 自定义 React Hooks (38 个)，详见 [hooks 文档](hooks/README.md)
├── lib/                 # 前端工具库 (129 个顶层模块，另含 types/、tool-renderers/ 子目录)，详见 [lib 文档](lib/README.md)
├── stores/              # Zustand 状态仓库（App 级 UI/会话域内存状态，10 个 store；兼容层模式见 [状态管理迁移](../../architecture/zustand-migration.zh-CN.md)）
├── storage/             # 自研存储层（StorageBackend 契约 + 4 个 Store + AppStorage 单例，见 [storage/](storage/)）
├── App.tsx              # 主应用装配层 (499 行；区域组件在 components/app/，业务规则 hooks 见 hooks 文档)
├── styles/              # 全局样式入口与领域模块，详见 [styles 文档](styles/README.md)
├── main.tsx             # 入口文件，初始化补丁并注册生产环境 PWA Service Worker
├── monaco-esm.d.ts      # monaco-editor 深路径 ESM 导入类型补齐 (5 行；editor.api 复用包类型、editor.all 纯副作用)
```

## 顶层文件

| 文件 | 说明 | 行数 |
|------|------|------|
| [main.tsx](../../../src/main.tsx) | React 入口，直接挂载 App（多窗口不再拦截，并发写安全交给会话写租约），生产环境注册 PWA Service Worker | 85 |
| [App.tsx](../../../src/App.tsx) | 主应用装配层：状态声明、hooks 装配与 JSX 装配（业务规则已按职责迁出，见 hooks/components 文档） | 499 |
| [styles/index.css](../../../src/styles/index.css) | 全局样式入口（Tailwind + 有序 `@import`；领域模块在 `styles/` 下） | 45 个 CSS 文件 |

### main.tsx (85 行)

- 从 `react-dom/client` 创建根节点
- 应用全局样式入口（`styles/index.css`）
- 设置界面由 `components/settings/SettingsWorkspacePage.tsx` 以工作区式布局承载：左侧复用侧边栏背景与导航风格，右侧复用主对话区域背景；`hooks/useModelActions.ts` 负责打开设置页并选择初始 tab；`lib/settings-tabs.ts` 用 `settingsTabDefinitions` 声明导航顺序与分组并导出 `SettingsInitialTab` 类型，左侧按“基础 / AI 与扩展 / 自动化与数据”三组展示并提供设置搜索，各项内容由 `lib/react-settings-tabs.tsx` 的 `ReactSettingsTabContent` 渲染，包含模型、Agent、MCP、插件、定时任务和分享链接等管理页；「通用」页包含语言、工具展示（Tool 显示模式：简洁/详细、上下文用量显示）、上下文管理、超过 30 天未更新对话的自动归档和终端 Shell 配置；内层过程阶段（「已执行 N 个工具调用」）默认展开已固化为常量，不再是设置项；「网络与设备」合并局域网访问与网络代理，网络代理提供直连、跟随操作系统真实代理、手动 HTTP(S) 地址和 PAC 地址四种模式，自定义 PAC 地址仅 Desktop 支持，本地 API 始终直连；「数据管理」用页内子标签集中备份与恢复、已归档对话和分享链接，分享链接由 `components/share/ShareLinksSettingsPage.tsx` 统一管理当前实例全部对话分享，支持搜索、复制、打开、停用、按新有效期恢复和永久删除，自动归档默认关闭且归档记录不会删除；底部包含 `components/settings/tabs/AboutSettingsTab.tsx` 的“关于”页，用于展示 GitHub、检查 npm 更新、触发本机外部更新器和重启后端服务；更新/重启期间页面轮询 `/api/health`，服务重启后自动刷新
- 调用 `applyClipboardPolyfill()` 应用剪贴板兼容处理
- 生产环境注册 `/sw.js`，启用轻量 PWA 安装和前端静态资源缓存；Capacitor 原生环境不注册 Service Worker
- Android 薄壳入口由 `components/mobile/MobileServerConnectPage.tsx` 与 `lib/mobile-server.ts` 提供：不再包含 QuickForge Cloud 登录或云隧道，启动后只选择服务器连接方式（局域网 / Tailscale 直连）；服务器选择页以已保存列表为主，点击服务器行才会连接，`lastUsedUrl` 仅用于显示“上次使用”标记。添加表单仅在首次使用或主动添加时展开；表单会提示支持的 Tailscale 地址范围并预览规范化地址，别名编辑与删除收拢在服务器管理区，删除前需要确认。连接地址仅接受 `.ts.net` MagicDNS 完整域名或 Tailscale `100.64.0.0/10` 地址，远端页面继续保持页面、REST、SSE 和 LAN Cookie 同源；侧栏底部可通过当前地址返回服务器选择页
- 同一浏览器上下文允许同时开多个标签页。曾经的 Web Locks 严格单窗口守卫（第二窗口只渲染静态拦截页）已移除：它的立论是「每窗口 2-4 条常驻 SSE 会占满 HTTP/1.1 同源 6 连接池」，而 `channels/events` 整条流已删除、会话级 `stream` 零调用方，如今每窗口只剩 1 条常驻 SSE（`/api/agents/events`）。**并发写安全由会话写租约承担**，不需要在入口拦窗口：同一会话同时只有一个写入者，其余窗口自动降级只读并给出「在此窗口接管」（见 `lib/session-lease-controller.ts`）。注意**多窗口 ≠ 多项目**：`activeProjectId` / `workspaceRoot` 是服务端进程级全局量且 `projects-changed` 会广播，两个窗口始终共享同一个当前项目
- 在 `<StrictMode>` 中渲染 `<App />` 组件

### App.tsx (499 行)

**用途**: 应用主组件（装配层），协调所有子组件和 hooks。

终端请求、顶栏 Git 编排、启动/会话加载过渡已分别移入 `useAppTerminal.ts`、`useAppGit.ts`、`useAppLoadingTransitions.ts`（参见 [hooks 导航](hooks/README.md#app-三域编排phase-hooks)）。各模块按 state/effects/actions 分阶段调用，保留原 effect 相对顺序；跨域 project scope 失效处理、JSX、URL 基础 hooks 仍由原入口持有，不新增 context 或重建既有基础 hooks。

上帝组件拆分（第二轮）：`MainApp` 从 2431 行收敛到 2019 行；本轮再把置顶摘要派生与 Agent 事件订阅迁到 `usePinnedSummaryModel`——侧栏排序持久化 / 项目外部打开 / 桌面标题栏菜单 / Agent 审批应答 / 轮次回滚 / 移动侧栏抽屉六个状态域移入 `useSidebarOrdering` / `useProjectExternalOpen` / `useDesktopTitlebarMenu` / `useAgentApprovalActions` / `useTurnFileRollback` / `useMobileSidebar`；桌面标题栏、会话头（标题/分支菜单/视图切换/⋯ 菜单）、启动屏移入 `components/app/`。`ChatPanelHostProps` 在 `ChatPanelHost.tsx` 内按「会话身份 / 消息操作 / 审批应答 / 产物跳转 / 视图状态」做类型级分组（运行时 props 仍是平铺结构，调用方零变化）。

上帝模块治理⑦（第三轮，2026-11-12）：`MainApp` 从约 2120 行收敛到 1520 行（App.tsx 2334 → 1585 行），业务规则按职责迁出视图层——对话文件路径打开（`useChatFileOpener`）、已删项目恢复策略（`useDeletedProjectRecovery`）、产物预览/自动预览/文件卡动作（`useArtifactPreviewActions`）、Agent 事件联动（`useAgentSessionEvents` + `lib/agent-event-guards.ts`）、Inspector 意图桥（`useAppEventBridges`）、bot 模式工作区（`useBotWorkspace`）、侧聊宿主（`useSideChatPanel`）、新对话空态与 taskLauncher（`useNewChatEmptyState`）；顶栏工具条与启动错误屏拆为 `components/app/WindowToolbar.tsx` / `StartupErrorScreen.tsx`。被测试钉死的接线（两处 `ChatSidebar` 实例、`ChatPanelHost`/`WorkspaceInspector` 传参）仍留在 `MainApp` 装配。

上帝模块治理⑧（2026-11-15）：装配层收刀两轮，`App.tsx` 从 1602 行降到 1425 行——条件渲染的弹层/浮层按原 DOM 落点拆进 `components/app/AppDialogs.tsx`（173 行，两个导出 `AppGitDialogs` / `AppOverlays`），`<main>` 主区（会话顶栏 / 对话区 / 全局终端坞，218 行）整块抽成 `components/app/AppMain.tsx`，正文逐行保真、只补缩进。连带 `tests/frontend/` 十份「源码断言」测试不再直接读 `src/App.tsx`，改走 `tests/frontend/helpers/app-source.ts` 拼装两份源码——断言从此会跨文件，别写跨拼接缝的宽松正则（`[\s\S]` 那类会命中「App.tsx 末尾 + AppMain 开头」这段两个文件里都不存在的文本）。

**核心状态**:
- `storageRef` — 存储实例引用
- `activeModelRef` — 当前活动模型
- `agentAccessModeRef` — Agent 权限模式状态（默认权限 / 完全访问权限）
- `activeProjectRef` — 当前活动的项目
- `needsModelSetup` — 是否需要模型设置
- `view` — 当前视图（chat / share-view）；Agent、MCP、插件、定时任务等管理能力收拢在工作区式设置页中

**主要 UI 区域**:
1. **侧边栏** (`ChatSidebar`) — 左侧导航
2. **聊天面板** (`ChatPanelHost`) — 主聊天区域。外层包一层 `SessionViewPool`：非活跃会话的渲染子树保留在 DOM（`display:none`）、活跃视图包在 `display:contents` 里，切回时按行 key 复用 fiber 而不是整树重建。保活的是**渲染产物**而非 agent 运行时（`MAX_IDLE_AGENT_TASKS` 仍为 0），因此不常驻 MB 级 messages、也不涉及跨项目 `workspaceRoot` 污染。被冻结的视图收不到 props，离开/回到屏幕的行为由 `session-view-activity` 广播触发：草稿末次落盘、复位滚动并贴底、装饰重扫；隐藏期跳过装饰与滚动写入（`display:none` 下测量值全为 0）。容量策略见 `session-view-pool.ts`。详见 [会话打开快路径](../../architecture/session-open-fast-path.zh-CN.md)
3. **空状态** (`ModelSetupEmptyState`) — 未配置模型时显示
4. **分享对话框** (`ShareConversationDialog`)
5. **共享会话页面** (`SharedConversationPage`)
6. **右侧工作区面板** (`WorkspaceInspector`) — 右侧统一工作区入口，顶部采用标签页式工作区，可打开文件、审查、终端、浏览器和 subagent 单次运行详情。点击聊天中的 subagent 运行摘要会打开或激活对应 `runId` 的运行时 Tab；同一次运行复用原 Tab，不同运行独立并存并实时更新。Goal 入口也复用该侧栏：运行条编辑 icon 打开 edit，置顶摘要 Goal 分组（标题 + 计数 + criteria 只读行）的导航按钮打开 progress；`GoalInspectorContent` 承担进度/验收/阶段动作与目标编辑；预算耗尽的继续入口打开 progress 内联额度确认，展示真实 usage 与耗尽维度默认增量（仅耗尽轮次追加配置轮次，默认 20，并移除旧时间上限）。`ServerAgent` 预检绑定确认时旧 goalId/revision，仅 `extend_resume` 使用服务端 CAS；失败对账不盲重发，关闭仅取消未发 POST、已发等待结算。追加保留 usage/计划证据，仍不足保持 paused；足够后无计划 planning、有计划 running（不需要确认），当前无需人工批准计划。Goal Tab 按 `sessionId + goalId` 复用，进度/edit 为同一运行时 Tab 的子视图。Goal 与 subagent Tab 不持久化；其余 Tab、活动 `activePanelTabId`、Review 子视图、Reader 左侧导航显示状态按 `projectId + sessionId` 本地隔离恢复；Inspector 展开状态不再持久化/恢复，页面生命周期内默认收起、仅用户手动或「live present_files 自动预览」时打开。新建空白会话先使用不落盘的 deferred runtime scope；首次发送创建真实 `sessionId` 时沿用该 runtime scope，不改变组件 `key`，因此内存状态保留并随后写入真实会话 key。普通会话切换会更换 runtime scope 并重建 Inspector。标题栏、聊天文件 resolve、产物预览和 subagent 等一次性打开请求携带 `projectId + runtimeScopeId`，发起、异步完成与 Inspector 消费均校验，避免同项目旧会话请求串入新会话；历史无项目 subagent 请求仍按兼容语义处理。Inspector 整体宽度仍是全局布局偏好。Markdown 和代码走 Reader，HTML、SVG 和图片走 Browser；Markdown Reader 会优先渲染文档中的 Mermaid fenced code block，并保留源码切换和失败回退。
7. **项目目录选择器** (`ProjectDirectoryPicker`) — 支持路径输入与目录树浏览，目录列表头部提供「新建目录」按钮（内联输入名称，创建成功直接进入新目录）；快捷入口来自服务端 filesystem roots（Home/Desktop/Documents/当前项目/盘符）
8. **Skills 管理** (`SkillsManagerPanel` / `SkillsDialog`) — 全局 Skills 从设置页进入，项目 Skills 仍由项目菜单打开对话框
9. **设置工作区页** (`SettingsWorkspacePage`) — 页面式设置界面，左侧设置导航复用侧边栏视觉并按「基础 / AI 与扩展 / 自动化与数据」分组，支持设置搜索；右侧设置内容复用主对话区域视觉，包含 Agent、Skills、MCP、插件、定时任务等管理页，数据管理聚合备份/归档/分享，网络与设备聚合局域网访问与网络代理
10. **Toast 容器** — 后台任务通知
11. **错误边界** (`ErrorBoundary`) — 全局错误捕获

**关键函数**:
- `handleChatPanelEvent()` — 处理聊天面板事件
- `handleScheduledTaskNotification()` — 处理定时任务通知事件
- `subscribeToAgentEvents()` — 订阅全局 Agent 事件

### 样式架构（src/styles/）

全局样式入口是 `src/styles/index.css`：先 `@import "tailwindcss"`，再按固定的级联顺序 `@import` 领域模块。**入口的 import 顺序就是级联契约**，模块之间不得互相 import；单测通过 `tests/helpers/app-css.ts` 递归内联入口图读取全局样式。模块按功能面拆分（完整清单见 [styles 文档](styles/README.md)）：

- `foundation.css`：unlayered 设计 token（`:root` / `.dark`）、body 基线、全局细滚动条、共享 keyframes；token 覆盖继续写在 unlayered `:root`，不要迁到 `@theme`。
- `layout.css` / `motion.css` / `startup.css`：应用外壳、共享动效原语、启动与加载过渡。
- `settings/`：设置页外壳、外观、表单、下拉选择与其余控件。
- `chat/`：消息、composer、过程时间线、工具卡、通知、goal/workflow、todo 等功能面。
- `workspace/`：Inspector 运行详情与 Tab 条；`markdown.css` / `highlight.css` / `ui/info-tip.css` 为跨 surface 共享样式。
- 独立且懒加载的 surface 允许组件自 import CSS（`chat/trace/conversation-trace.css`、`workspace/goal-inspector.css`、`git/goal-summary.css`），但必须使用独占 class 前缀，不得覆盖全局 selector。

同一 selector 默认只属于一个模块；确需跨模块覆盖时，必须在 `tests/frontend/css-architecture.test.ts` 的 `crossModuleSelectors` 登记并说明原因，入口顺序保持稳定。设计 token、body 基线、滚动条、动画此前来自 UI 包的预构建 `app.css`（该包已卸载），现在由 `foundation.css` 以 unlayered 块自托管，后续模块按源顺序叠加——理解这一点是正确覆盖设计 token 的前提。

**覆盖设计 token 必须写在 unlayered `:root`，而非 `@theme`。** 这些 token 现在由 `src/styles/foundation.css` 以 *unlayered* `:root{}` / `.dark{}` 自托管（值沿用卸载前主题默认值的原值，含 `--text-sm`、`--font-sans`、`--font-mono` 等），而 Tailwind v4 会把本地 `@theme` 块编译进 `@layer theme`。按 CSS 层叠规则，unlayered 声明优先级高于任何 `@layer`，因此在 `@theme` 中覆盖这些 token 会**静默失效**。正确做法：把需要覆盖的 token 写在 token 块**之后**的 unlayered `:root{}`（`foundation.css` 中已有一段专门承载覆盖）里——同属 unlayered、源顺序后者胜，覆盖才能生效。此结论已通过 Chrome headless 读取 `getComputedStyle` 实测确认。

**字体栈集中定义**：`--font-sans` / `--font-mono` 在 unlayered `:root` 统一定义一次，全局通过 `var(--font-sans)` / `var(--font-mono)` 引用（终端、Monaco、代码块等），避免逐组件复制字体栈。系统字体优先（不打包自定义 UI 字体），并显式补 CJK 回退（`PingFang SC` / `Microsoft YaHei` / `Noto Sans CJK SC`）保证中文跨平台度量一致。

**字号体系**：`html { font-size }` 是基准（默认 13px）；界面字号设置由 `lib/font-size-settings.ts` 的 `applyFontSizeSettings()` 写入 `root.style.fontSize` 驱动所有 rem 单位。`--text-sm` 刻意等于 `1rem`（随界面字号缩放），消息正文字号走独立的 `--quickforge-message-font-size` 变量。聊天区内与消息同屏的行统一取消息字号基准 `calc(var(--quickforge-message-font-size, 14px) * 0.875)`：过程摘要行、阶段/工具组摘要、接管后的思考行（`.quickforge-process-thinking-header`）以及工具摘要行（local / MCP / subagent 壳、兜底工具卡首行）——避免界面字号与消息字号两套基准在同一屏漂移（默认 R=M=13px 下 = 11.375px）。Monaco 与终端等固定像素字号场景通过 `getCodeFontMetrics()` / `getTerminalFontMetrics()` 从界面字号派生，并监听 `quickforge:font-size-settings-changed` 做运行时刷新。

**本地 Tailwind utilities 源顺序坑**：`src/styles/foundation.css` 中已用一段显式 `@media (width >= 48rem) { .md\:block { display: block } }` 修正侧边栏 `md:block` 被后续 `.hidden` 覆盖的问题。

**决策记录（R1/R2 相关，勿误判为回归）**
- **`dark:` 变体走系统媒体查询**：`src/styles/foundation.css` 没有 `@custom-variant dark`，`dark:` 变体沿用 Tailwind 默认的 `prefers-color-scheme` 媒体查询；移除 pi-web-ui 的 `app.css` 前后行为一致（已核实预编译产物中该指令本就被剥离）。因此「界面外观 = 暗色 + 系统 = 亮色」时，部分 `dark:` 工具类不随 `.dark` class 切换，属既有行为而非本次回归。若要改成 class 驱动，需显式加入 `@custom-variant dark (&:where(.dark, .dark *))` 并单独评估改动面（token 侧仍由 unlayered `.dark{}` 提供）。
- **数学公式已恢复（KaTeX，2026-09-19 第十七轮；2026-12 预处理加固与工作区预览同步）**：聊天 Markdown 与工作区 `MarkdownReader` 共用 KaTeX 渲染管线——`src/lib/chat-math.ts` 三段式（`preprocessLatexDelimiters` 在进 `react-markdown` 前将四类定界符 `$…$`、`$$…$$`、`\(...\)`、`\[...\]` 统一提取为占位 token，防止 Markdown 解析器破坏公式内的 `_`/`*`/`\\`/`\;`/`|`/`<...>`，同时跳过代码块、行内代码、裸链接 URL、`\$` 转义及货币文本；`rehypeQfMath` rehype 插件还原占位符为 `qf-math` 元素并拆分块级段落；`src/components/chat/surface/KatexMath.tsx` 渲染，`katex/dist/katex.min.css` 在组件内引入），四定界符与旧 marked 扩展对齐：**行中与行首的 `$$…$$` 一样渲染为块级公式**（对齐旧 `blockMathDollar` 的 `start` 非空即起块、`level:'block'` 注册为 `startBlock`），保留「未转义单 `$` 中断块级匹配、`.trim()`」旧约束；行中公式按旧块级标记拆段输出（`<p>前文 </p>` + `<div class="quickforge-katex-scroll my-4">` 公式 + `<p> 后文</p>`），不再嵌进段落；展示公式容器带 `quickforge-katex-scroll`（unlayered，overflow-x:auto + 隐藏滚动条 + touch 滑动），宽公式在公式块内横滑、不撑破消息列，`katex` 提升为直接 devDependency（^0.16.47，与 mermaid 传递依赖同一副本）；护栏 `tests/frontend/chat-math.test.ts` 与 `tests/frontend/markdown-reader.test.ts`。代码块语法高亮曾随 highlight.js 依赖移除而缺失（迁移缺口），现已由自研 `src/lib/code-highlight.ts` 补齐（25 组语言：16 组既有 + 对齐轮新增 toml/ini/dockerfile/makefile/powershell/graphql/protobuf/nginx/apache；未知语言走保守通用回退；200KB 护栏；局限见该模块与 [lib 文档](lib/README.md)），无新增依赖。
- **语义色分数透明度类 = 旧版 dead（勿误判为回归）**：HEAD `3e10f58` 的旧单体 `src/index.css` 没有语义色 `--color-*` 映射（旧版本由 pi-web-ui 预构建 CSS 提供），因此源码里自写的语义色透明度类（`text-foreground/90`、`hover:bg-muted/45`、`bg-border/70` …）在移除依赖前不会被 Tailwind 生成（dead，删除无视觉影响）；旧产物 `package-dist/dist/assets/index-B1G0LqYR.css` 的 `@layer utilities` 中真实存在的语义色工具类只有 **78 个**（109 处选择器）。工作区新增 `@theme inline` 全量映射后这些类会真实生效——第八轮用户反馈的「文字变淡」根因即在此。约定：新代码不得使用白名单之外的透明度档位（需要半透明时改用白名单已有档位，或旧产物已支持的 `*-[color-mix(in_oklab,var(--x)_NN%,transparent)]` 任意值写法），契约由 `tests/frontend/semantic-color-class-parity.test.ts` 固化；**白名单变更前必须重新核对旧/新产物**。同一判据下，`ui/Input` 的聚焦反馈由 dead 的 `focus-visible:border-primary` 改为白名单组合 `focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring`，属**有意补齐**（与移除依赖前实际渲染不同——旧组合是死类，该输入框此前不渲染聚焦边框）。
