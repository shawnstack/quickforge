# 对话轨迹（Conversation Trace）设计

> 状态：已实现（2026-10-23）。视图、投影与测试均已落地；未改变服务端存储与事件协议。
> **2026-12-08 入口改为设置项**：顶栏切换器默认隐藏，由「设置 → 通用 → 交互 → 对话轨迹」开关控制；视图改为按需懒加载。见 §8.1。
> **2026-11-25 规模修正**（2026-12-18 校正）：§2 的「单会话 ≤200 个工具」假设对普通会话成立（全库 97.9% 的会话 ≤500 轨迹行），但被常驻 bot 会话打破——主助手会话达 27,013 行（711 轮 / 12,497 步 / 13,805 工具）。当时做的「Ledger 按轮次窗口化」「时间总览合并重叠 span」两项已由 `d03077c9`（2026-11-30）移除——现在 Ledger 全量渲染所有轮次、总览逐记录渲染（`TRACE_WINDOW_TURNS` / `data-aggregate` 在 `src/` 与 `tests/` 零命中），见 §6 与 §5；「打开会话即全量恢复」不在本视图范围内，见 §10。

## 1. 问题陈述

QuickForge 的对话区只能看到「工具卡片」——每个工具一行折叠加详情。用户要回答下面这些问题时没有抓手：

- 这轮对话一共跑了多少个工具、总共多久、哪些失败了？
- 哪个工具最慢？两个工具是真的串行，还是并行跑的？
- 每一步（一次模型请求）花了多少 token？
- 工具报错的具体输出是什么，为什么它「没生效」？

对话卡片把工具摊平在正文之间，既不能竖着比较耗时，也不能按轮次看整体。需要一个**单会话的只读运行时视图**。

## 2. 目标与非目标

### 目标

1. **对话区的第二种视图**：点顶部「轨迹」把对话区换成轨迹，点「对话」切回，不弹窗、不占侧栏。
2. **Turn → Step → Tool 三层结构**：轮次分组，每次模型请求是一步，工具挂在步骤下。
3. **时间总览三轨**（Input / Model / Tools）+ 三种投影模式（等宽 / 耗时 / 时钟）。
4. **每个记录看详情**：参数、输出、错误、起止时间、耗时、token、原始字段。
5. **不虚构数据**：没记录的时间就是「—」，进行中不编造结束时间。

### 非目标（明确不做）

| 不做 | 原因 |
|---|---|
| 新增 append-only 事件日志 | 现有 `messages` + `quickforgeTiming` 已能覆盖上表全部问题，见 §3 |
| 跨会话 / 全局轨迹 | 轨迹是会话维度的视图；跨会话检索是另一条线 |
| 轨迹内深链接（可分享到某条记录） | 与现有会话分享模型冲突，收益不足 |
| 虚拟滚动 | 全量渲染 + 轮次折叠足够——轮次是自然的阅读单位，一个只读视图必须能翻到第 1 轮（2026-11-25 曾按轮次窗口化，已由 `d03077c9` 移除，见 §10） |
| 会话树 / 子代理嵌套节点 | 子代理是独立会话，父会话里只出现启动它的工具调用 |

## 3. 数据来源：为什么不加事件表

DSH 的 Trajectory 建立在 append-only 会话事件日志上。QuickForge 的等价数据已经在消息里：

| 轨迹需要的信息 | QuickForge 的现成来源 | 是否持久化 |
|---|---|---|
| 轮次边界 | `user` / `user-with-attachments` 消息 | ✅ |
| 步骤（模型请求） | 每条 `assistant` 消息 | ✅ |
| 模型名、token、成本、stopReason | `assistant.usage` / `model` / `stopReason` | ✅ |
| 工具调用与参数 | `assistant.content[]` 里的 `toolCall` part | ✅ |
| 工具结果与错误 | 配对的 `toolResult`（`content` / `isError`） | ✅ |
| 工具起止与耗时 | `toolResult.details.quickforgeTiming` | ✅ |
| 进行中的工具 | `agent.state.pendingToolCalls` | 运行时 |

关键事实（已核对）：

- `server/tool-wiring.mjs` 在**服务端**就把 `{ startedAt, finishedAt, durationMs }` 合并进 `details`，前端 `upsertToolResult` 只做兜底回填。
- `agent-session-events.mjs` 的 `tool_execution_start` 帧就带 `quickforgeTiming.startedAt`，所以 streaming 期间也有开始时间。
- 持久化走 canonical JSON，**不裁剪 `details`**（分享页只删 `contextReferences`），所以刷新/回放后时间戳仍在。

因此轨迹完全可以做成**纯客户端投影**：不上报、不落盘、不改协议。

## 4. 结构

```
agent.state.messages
        │
        ▼
src/lib/conversation-trace.ts        ← 纯函数投影（无 React、无 IO）
   buildConversationTrace()
        │  turns: Turn[] → steps: Step[] → tools: Tool[]
        │  + toolCount / errorCount / runningCount / tokens / cost
        │  traceRows() / traceBounds() / layoutTraceSpans() / traceTurnMarkers()
        ▼
src/components/chat/trace/ConversationTraceView.tsx
   Toolbar（模式 / 展开全部 / 搜索）
   Overview（三轨 × 三模式，拖选筛区间）
   Ledger（Turn → Step → Tool 行）
   Inspector（选中才出现）
```

### 4.1 轮次与步骤的划分规则

与 `panel-decoration/process-folding.ts` 的 `decorateProcessBlocks` **完全一致**，不引入第二套分组语义：

- 遇到 `user` / `user-with-attachments` → flush 上一轮，开新一轮。
- 之后所有 `assistant` 消息都归入该轮，每条是一步。
- 以 assistant 开头的会话（seeded / resumed）单独成轮，`userText` 为空。
- `artifact` 消息跳过（仅用于持久化）。

### 4.2 耗时口径

| 字段 | 定义 | 缺失时 |
|---|---|---|
| `tool.startedAt` | `details.quickforgeTiming.startedAt` | 回退到该 step 的 timestamp |
| `tool.durationMs` | `details.quickforgeTiming.durationMs` | `undefined` → UI 显示「进行中 — 尚无结束时间」 |
| `step.durationMs` | 到下一个 step / 下一轮 user 消息的间隔；尾步回退到最后一个已结束工具 | `undefined`（无任何记录时不猜） |
| `turn.endAt` | 该轮最后一个 step 的 `endAt` | `startAt` |

**唯一允许读时钟的地方**是投影入口的 `now`（默认 `Date.now()`，测试注入固定值），且只用于「运行中」的跨度延伸。视图内部不调 `Date.now()`（`react-hooks/purity` 会拦，行渲染改为接收 `now` 参数）。

### 4.3 工具状态

```
有 toolResult        → isError ? 'error' : 'done'
无 toolResult，且在 pendingToolCalls 中 → 'running'
无 toolResult，且不在 pendingToolCalls 中 → 'interrupted'（中止/崩溃）
```

`interrupted` 是刻意保留的状态：DSH 也会把已关闭步骤里没有结果的调用合成成 interrupted，而不是隐藏它。

## 5. 时间总览

固定三轨：`Input`（用户消息）/ `Model`（assistant 步骤）/ `Tools`（工具调用）。

三种投影模式，横向位置的语义各不相同，UI 必须说清：

| 模式 | 横向含义 | 用途 |
|---|---|---|
| 等宽 `sequence` | 按时间顺序等宽串行 | 看清顺序，不被长短差压扁 |
| 耗时 `duration` | 每轨内按实际耗时分配宽度 | 看清谁最慢 |
| 时钟 `time` | 真实时钟位置 | 看清并行与空档 |

**只有 `time` 模式允许拖选区间**——另外两种模式里 x 轴不代表时间，拖选会得到无法解释的筛选结果，所以代码在非 time 模式下直接不启动拖选，并在标题旁用 `traceHint*` 文案说明当前模式的含义。

实现契约（沿用 `WorkflowRunDetailContent.TimelineView`）：

- **DOM + 百分比定位**，不用固定 `viewBox` 的 SVG（viewBox 会把字号随面板宽度等比缩掉：640px 下面板里 9px 字实际约 5.8px）。
- 刻度、条形、文字都是绘图区的**绝对定位兄弟节点**，不是条形的子节点（否则会被面板裁掉）。
- 短调用保底 0.9% 宽度，避免消失。

## 6. 主视图（Ledger）

```
⊟ Turn 1   14:32:05   3 个步骤 · 4 个工具调用 · 24.2s
   ● USER  对话要加一个轨迹功能…
   ▾  MODEL  gpt-5.2   8.4k→612   2.2s        ← 步骤即组头
      │  TOOL  read_file   src/App.tsx   120ms
      │  TOOL  grep_files  quickforgeTiming  340ms
      │  TOOL  run_command npm run test  12.1s
```

- **Turn 头**：轮次号 + 起始时刻 + 「N 个步骤 · M 个工具调用 · 总时长」，可折叠。
- **Step 行**：`MODEL` 徽标 + 模型名 + 正文摘要 + token + 耗时。左侧 chevron 折叠其工具行；无工具的步骤 chevron 置灰禁用。
- **Tool 行**：`TOOL` 徽标 + 工具图标 + 人类可读名 + `并行` 标记 + 参数摘要 + 耗时；缩进 26px 并带 1px 弱连接线，表达「工具是这一步的执行细节」。
- 行状态：`done` / `error`（红色左侧规则条 + 红色耗时）/ `running`（绿色呼吸点 + `+4.1s`）/ `interrupted`（虚线规则条）。

### 联动

- 点轨迹行 → 展开右侧 Inspector（默认隐藏，不占宽度）。
- 点 `Inspector` 的「在对话中定位」→ 切回对话视图（对话本身未卸载，滚动位置仍在）。

## 7. 检查器（Inspector）

选中行才出现，按记录类型给不同页签：

| 记录 | 页签 |
|---|---|
| Tool | `概要` / `参数` / `结果` / `计时` |
| Step | `概要` / `输出` / `用量` / `原始` |
| User | `概要` / `原始` |

`计时` 页签直接展示 `details.quickforgeTiming` 原始 JSON 与三行字段表，并标注数据来源与「会话消息保留 details」——让「这个数字从哪来」可自证。

`Esc` 关闭；窄屏（≤48rem）从固定栏变为覆盖整块主体。

## 8. 挂载位置与「不卸载对话」

轨迹层是 `ChatConversationSurface` 内部的一个绝对定位同级视图，**覆盖**而不是替换 `SessionViewPool`：

```
<ChatConversationSurface>
  {conversationView === 'trace' ? <div className="quickforge-trace-layer">…</div> : null}
  <SessionViewPool>  ← 始终保持挂载
    <ChatPanelHost>  ← ChatSurface 的滚动位置 / 草稿 / 消息窗口都在这里
```

为什么不卸载：`ChatSurface` 里装着输入框草稿、滚动锚点与消息窗口，卸载后切回要整树重建，还会丢草稿。用一个不透明背景层覆盖即可达到「对话区换成轨迹」的观感，切回零成本。

### 视图状态的归属

`useUIState` 存 `conversationViewScope: { scopeId, view } | null`，**不是裸字符串**：

- App 派生 `conversationView = scope.scopeId === currentRuntimeScopeId ? scope.view : 'chat'`。
- 效果：切到别的会话自动回到对话视图，且不需要 `useEffect` 里 `setState` 重置（那会被 `react-hooks/set-state-in-effect` 判 error）。这与 `workspaceInspectorOpenScopeId` 的既有模式一致（该状态后来又在 scope 变化的渲染里同步清空记录，使切回曾展开面板的会话也不会重新弹开；`conversationViewScope` 只记最新值，无需这层清理）。

### 8.1 入口开关（2026-12-08）

轨迹是偏调试 / 复盘用的视图，日常聊天不需要每条会话的顶栏都常驻一个「对话 / 轨迹」切换器。所以入口做成设置项：

| 项 | 取值 |
|---|---|
| 位置 | 设置 → 通用 → 交互 →「对话轨迹」，紧跟「显示上下文用量」 |
| 存储键 | `tool-display-settings.showConversationTrace`（与 Tool 显示模式、上下文用量同一个键） |
| 默认值 | `false`（关闭） |
| 搜索 | 设置搜索框的关键词含「轨迹 / trace」，命中「通用」页 |
| 文案 | 中：「对话轨迹」/「在会话顶栏显示「对话 / 轨迹」切换器，用来查看每轮的模型请求、工具调用与耗时。关闭后仅隐藏入口，不影响数据记录。」；英：`Conversation trace` / `Show the Chat / Trace switch in the conversation header to inspect model requests, tool calls, and timing per turn. Turning it off only hides the entry; recorded data is kept.` |

行为：

- **入口**：顶栏 `showViewSwitch = showConversationTrace && Boolean(currentSessionId)`，拨动开关后立即显隐，不需要刷新页面。
- **视图**：`conversationView` 的派生以开关为前置条件，关闭时恒为 `'chat'`。所以**正停在轨迹页时关掉开关，轨迹层立即卸载**（轮次导航条随之恢复），同样不靠 effect 重置。重新打开只恢复入口，停在对话视图，等用户再点「轨迹」。
- **数据不受影响**：轨迹是纯客户端投影，读的是已持久化的 `details.quickforgeTiming`（§3）。开关只管入口；之后随时打开都能回看历史会话的轨迹。服务端零改动。
- **懒加载**：`ConversationTraceView` 在 `AppMain.tsx` 里是 `lazy(() => import(...))`，自带 `ErrorBoundary` + `Suspense`。组件内部 import 自己的一千多行 CSS，所以没打开开关的用户首屏包里既没有它的 JS 也没有样式，首次点「轨迹」才下载。
- **不影响的场景**：窄屏（<768px）切换器本就隐藏；分享页（`SharedConversationPage`）与侧聊（`SideChatTabContent`）不经 `ConversationHeader`，本来就没有轨迹入口。

为什么复用 `tool-display-settings` 而不新开一个键：这个键已经放着同一分区的两个对话区显示开关，并且已经接入了启动快照缓存（`app-settings-cache.ts` + `useAppBootstrap.ts` 的 stale-while-revalidate），复用它可以让启动时不出现「先闪出切换器再消失」。

**即时生效怎么来的**：`tool-display-settings.ts` 的缓存是模块级变量，原先没有任何变更通知——渲染期同步读 `getCachedToolDisplaySettings()` 的消费方改设置后不会重渲染（`ChatPanelHost` 的上下文用量圆环就是这个既有行为，要面板重建才更新）。这次给该模块加了订阅：`subscribeToolDisplaySettings` + `useToolDisplaySettings()`（`useSyncExternalStore`），三个写缓存的入口统一经 `writeCache` 通知。`App.tsx` 用这个 hook 读开关，所以拨动即生效。

**保存的两个边界**（设置页 `DefaultOptionsSettingsTab`）：

1. **晚到的旧加载不得覆盖新值**。切回设置页会触发一次后台重载；若用户在它返回前拨了开关，旧加载带回的磁盘值会把开关盖回去。做法是加载请求序号 + 「本轮返回前是否编辑过 tool-display 这一组」标记：被取代的加载整份丢弃；用户编辑过时只让 tool-display 这一组让位，自动压缩等别的分组照常刷新。
2. **保存失败要回滚**。`saveToolDisplaySettings` 先落盘成功才写缓存；失败时设置页把三个开关退回 `getCachedToolDisplaySettings()` 的真实值并报错，不停在「看着已开、其实没存」。三处开关共用一条保存，靠 ref 镜像把三项一起传全——`saveToolDisplaySettings` 对缺失字段是**回默认、不与磁盘合并**，这条契约被测试钉死（合并会带来经典的「整表读出再写回、吞掉另一处刚写的字段」）。

## 9. 视觉约束（对齐 DESIGN_LANGUAGE）

- 分割线：`1px` + `color-mix(in oklab, var(--border) 60%, transparent)`，与主结构同一配方。
- 内嵌卡片复用邻近工具卡强度（`border-border` 系列），不使用 `border-border/75 bg-muted/20` 这类会退化成过深边框的写法。
- 危险色克制：错误只染左侧规则条、图标与耗时，不铺底色。
- 动效：全部引用 `--quickforge-dur-*` / `--quickforge-ease-out`；`running` 流光复用既有 `shimmer`（方向契约 200% → -200%）；每一条 `@keyframes` 都有 `prefers-reduced-motion` 降级。
- 字号跟随 `--quickforge-message-font-size`，与对话正文同一缩放体系。

## 10. 完整度边界

- **不是原始事件浏览器**：只投影业务记录。要看未投影的事件（审批、goal、todo 等）需另建开发者视图。
- **搜索只覆盖当前会话已加载的消息**；更早历史需要会话分页加载。
- **Ledger 不窗口化**：全量渲染所有轮次（`d03077c9` 已移除 `TRACE_WINDOW_TURNS` 与「加载更早的 N 轮」入口），`TraceLedger` 直接 `model.turns.map`，搜索匹配的行也在同一份全量投影里。工具数级过大时（>500 行）首次渲染会变慢，属已知取舍。
- **时间总览不合并**：每个记录各占一个 span（`d03077c9` 已移除 `data-aggregate` 聚合块，`trace.loadEarlierTurns` / `trace.aggregateTitle` 两个键因此成为死键，已随 i18n 死键清理从 `src/lib/i18n.ts` 删除），宽度仍被钳在 `MIN_SPAN_PERCENT`（0.9%），一条轨道最多并排放约 111 个；超过后后面的必然盖住前面的——被盖住的看不见也点不到，却照样是一个按钮。
- **本视图不管「打开会话」的成本**：轨迹读的是已在内存里的 `agent.state.messages`。常驻 bot 会话打开慢（实测 `/messages` 最慢 17.6s）发生在轨迹出现之前——服务端把整个会话从库恢复进内存（`session-state-service.mjs` 的 `allMessages`）。那属于会话模型的范围，不是给视图加分页能解决的。
- **不做 usage 的「已驻留 vs 磁盘全量」区分**：累计值等于 `agent.state.messages` 里的总和。

## 11. 测试与验证清单

> 2026-12-08 校正：下表的用例数按当前工作区实测；旧表里的「Ledger 窗口化」「总览合并」相关用例已随 `d03077c9`（2026-11-30）移除，轨迹视图未接线的分页预留接口由 `ad1075bd` 清掉。§10 对应两条叙述已于 2026-12-18 同步。

| 层 | 文件 | 覆盖 |
|---|---|---|
| 投影纯函数 | `tests/frontend/conversation-trace.test.ts`（27 例） | 轮次边界、seeded 会话、附件消息、artifact 跳过、timing 读取、「下一步起点」的边界（同毫秒兄弟 / 轮次起点 / 乱序时间戳）、running/interrupted 判定、并行组、尾步不虚构、三模式布局、格式化、搜索匹配 |
| 组件渲染 | `tests/frontend/conversation-trace-view.test.ts`（10 例） | 空状态、三层行结构、四种状态标记、Inspector 默认隐藏与页签、模式切换、搜索淡化、轮次折叠、无工具步骤不可折叠 |
| 源码契约 | `tests/frontend/conversation-trace-contract.test.ts`（30 例） | 挂载在对话区内而非弹窗、覆盖而不卸载会话、scope 绑定视图、**入口与视图受「对话轨迹」开关门禁且默认关闭**、**轨迹视图懒加载**、DOM+百分比而非 SVG、三轨三模式、拖选只在时钟模式、Inspector 默认隐藏、Esc 关闭、耗时只来自记录、CSS token 与 reduced-motion 降级 |
| 设置归一化 | `tests/frontend/settings-normalizers.test.ts` | `showConversationTrace` 默认关闭、只认布尔 `true`、`save` 缺字段回默认不合并、订阅只在落盘成功后通知 |
| 设置页回调 | `tests/frontend/default-options-settings-react.test.ts` | 拨开关不丢兄弟字段、**先发后到的旧加载不得盖掉用户刚拨的值**、被取代的加载整份丢弃、别的分组照常刷新、**保存失败回退到已落盘的值** |
| 设置搜索 | `tests/frontend/settings-workspace-react.test.ts` | 搜「轨迹 / trace」命中「通用」页 |

「换回旧写法就红」逐项实测过（各让对应用例一对一变红）：去掉晚到加载保护 → 2 红；保存失败不回滚 → 1 红；保存时漏传新字段 → 4 红；视图派生不看开关 → 1 红；顶栏入口不看开关 → 1 红；轨迹视图改回静态 import → 1 红；缓存更新不通知订阅者 → 1 红。

验证命令：

```bash
npx vitest run tests/frontend/conversation-trace.test.ts tests/frontend/conversation-trace-view.test.ts tests/frontend/conversation-trace-contract.test.ts
npx vitest run tests/frontend/settings-normalizers.test.ts tests/frontend/default-options-settings-react.test.ts
npx tsc --noEmit -p tsconfig.app.json
npm run lint
npm run build
```

## 12. 相关文件

| 文件 | 职责 |
|---|---|
| `src/lib/conversation-trace.ts` | 纯投影 + 布局计算 + 格式化 |
| `src/components/chat/trace/ConversationTraceView.tsx` | 视图、时间总览、Ledger、Inspector（`AppMain.tsx` 里懒加载） |
| `src/components/chat/trace/conversation-trace.css` | 轨迹样式（独立文件，组件自 import） |
| `src/hooks/useUIState.ts` | `conversationViewScope` 视图状态 |
| `src/App.tsx` | `conversationView` 派生（含开关门禁）、订阅 `useToolDisplaySettings` |
| `src/components/app/AppMain.tsx` | 顶栏切换器传参、轨迹层挂载与懒加载边界 |
| `src/components/app/ConversationHeader.tsx` | 「对话 / 轨迹」切换器本体 |
| `src/lib/tool-display-settings.ts` | `showConversationTrace` 的存储、归一化、缓存与订阅 |
| `src/components/settings/tabs/DefaultOptionsSettingsTab.tsx` | 「对话轨迹」开关行与保存 |
| `src/lib/i18n.ts` | `trace.*` 中英文案 key，另加 `showConversationTrace` / `showConversationTraceDescription` |

参考实现：`src/components/workspace/WorkflowRunDetailContent.tsx`（时间轴 DOM+百分比契约）、`src/components/chat/panel-decoration/process-folding.ts`（轮次切分语义）、`src/lib/tool-execution-events.ts`（`quickforgeTiming` 契约）。
