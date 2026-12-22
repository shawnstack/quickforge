# `src/styles/` — 全局样式架构

全局样式分为两类：

1. **有序入口 + 领域模块（本目录）**：所有全局规则通过 `src/styles/index.css` 的 `@import` 图进入级联，构建后仍是单个 CSS bundle。
2. **组件自持样式**：`chat/trace/conversation-trace.css`、`workspace/goal-inspector.css`、`git/goal-summary.css` 由懒加载 surface 自己 import，必须使用独占 class 前缀，不得覆盖全局 selector。

## 入口契约

- `index.css` 只放注释、`@import "tailwindcss"` 与相对模块 import，不写具体规则。
- **import 顺序就是级联契约**：它等于拆分前单体 `src/index.css` 的源顺序。不要重排；确需调整时先审计跨模块同特异性的覆盖。
- 模块之间不得互相 `@import`；新增模块必须在入口登记。
- 共享设计 token 仍保持 unlayered（见 `foundation.css`），不要迁到 Tailwind `@theme`，否则会被 `@layer theme` 降权。
- 不使用 CSS Modules：大量 class 由 panel-decoration、`querySelector` 和测试按字符串消费，模块化会破坏 DOM 契约。

## 模块地图

```
src/styles/
├── index.css                    # 唯一入口：Tailwind + 有序 import
├── foundation.css               # unlayered token、body 基线、滚动条、共享 keyframes
├── layout.css                   # 窗口工具栏、titlebar-safe 面板、设置宿主
├── motion.css                   # 共享动效原语（dialog / menu / list）
├── startup.css                  # 启动 splash、会话加载过渡（迁移进度页已删除，`quickforge-migration-dot-*` 为残留未引用样式）
├── markdown.css                 # 聊天正文排版（qf-markdown-block）
├── highlight.css                # 代码块语法高亮 token（qf-hl-*）
├── ui/
│   └── info-tip.css             # 问号说明浮层与 rollback popover 箭头
├── settings/
│   ├── shell.css                # 设置栈、分组、子标签、宽版列表页栈
│   ├── appearance.css           # 外观主题选择与预览
│   ├── forms.css                # 页头、行、列表头、输入行布局
│   ├── select.css               # 自定义下拉框（桌面 + 移动模型选择）
│   ├── controls.css             # 数字/分段/滑杆、消息、列表项、按钮、开关等
│   ├── skills.css               # 技能页：筛选工具条、来源分组、行、详情弹窗与 markdown
│   └── custom-providers.css      # 模型与提供商页：提供商列表 / 连接 / 模型三层主从布局（窄屏抽屉）
├── chat/
│   ├── messages.css             # 消息滚动、轮次导航、用量行、用户气泡、输入收起；置顶摘要面板展开时给滚动容器与输入框槽加右留白让正文避让（只让开一半，`--quickforge-chat-column-shift` 是列的实际左移量）
│   ├── message-edit.css         # 回滚就地编辑：编辑态气泡、发送行、将被移除的消息预览与虚线说明
│   ├── code-blocks.css          # 代码块/SVG/Mermaid 卡片兼容规则
│   ├── markdown-content.css     # subagent trace 字号、文件路径链接、用户消息首尾距
│   ├── context-compaction.css   # 上下文压缩提示卡
│   ├── observer-strips.css      # persist-degraded / 会话写租约观察条
│   ├── waiting-bubble.css       # assistant 等待气泡
│   ├── process.css              # 过程组/阶段折叠
│   ├── tool-summary.css         # 工具摘要行排版与标题
│   ├── math.css                 # KaTeX 展示公式横滑
│   ├── running-state.css        # 工具运行扫光与思考流光
│   ├── process-timeline.css     # 思考 header、跑马灯、工具行压平、阶段展开
│   ├── tool-output.css          # 命令控制台、diff、diff 比例条
│   ├── composer.css             # composer 外壳、textarea、回到顶部、命令建议
│   ├── composer-overlays.css    # slash chip、文件引用建议
│   ├── composer-controls.css    # 附件、plus 菜单、思考/权限、模型菜单、发送/停止、后台命令图标（`.quickforge-background-command-trigger` + `-badge`，点击直接开右侧面板）与 Subagent 浮层里的命令行 item（`-item` / `-copy` / `-stop` / `-log`，`renderBackgroundCommandItems` 复用）
│   ├── empty-state.css          # 任务启动器、空对话、项目选择（含「在 workspace 下新建项目」内嵌面板）；空态的标题 / 输入框 dock / 项目选择器固定标准宽度（`--quickforge-chat-empty-state-max-width`），不随外观「内容宽度 = 宽」变宽；置顶摘要面板展开时这三者的居中点随正文列左移同样的量（`left: calc(50% - var(--quickforge-chat-column-shift))`）。桌面端这三者各自绝对定位、垂直位置写死；手机端由 `mobile.css` 改成文档流，见该文件
│   ├── compact.css              # 对话区 icon-only 紧凑模式
│   ├── interaction-cards.css    # 审批卡与 ask-user 原地作答卡（原生单选 / 复选、回执分段 .quickforge-ask-answer-choice/-chip/-extra/-extra-label/-extra-text、跳过态 .quickforge-ask-review-row--skipped / .quickforge-ask-review-skip、已填写徽标 .quickforge-ask-custom-toggle--filled / .quickforge-ask-custom-filled）
│   ├── runtime-notices.css      # 排队消息、SSE 重连、轮次错误
│   ├── artifact-cards.css       # 产物文件卡与变更文件聚合卡；窄屏断点 767px（与 `useMobileViewport` 一致）下文件名/目录堆叠、行内按钮隐藏、显示「⋯」
│   ├── goal-workflow.css        # goal 条带/报告、todo 历史、workflow 摘要卡
│   ├── todo-summary.css         # Composer 上方 TodoWrite 收拢胶囊 + 悬停任务浮层
│   ├── pinned-summary.css       # 桌面置顶摘要浮窗（固定位置、不可拖动；panel/capsule 交叉淡化）
│   └── file-rollback.css        # 会话文件回滚弹窗
└── mobile.css                   # ≤767px 窄屏覆盖层（与 `useMobileViewport` 同断点）；新对话空态在这里改成纵向 flex 文档流：欢迎语 `margin-top: auto` 吃掉剩余空间，把「输入框 + 项目选择器」作为一组推到底部，两者贴合。空态容器**不得**再加 `margin-bottom: auto`（会把选择器单独甩到屏幕底）、输入框槽不留普通对话的底部安全区、选择器触发区不用桌面的固定行高——三条契约由 `tests/frontend/chat-content-width-css.test.ts` 守住
└── workspace/
    ├── workflow-detail.css      # run_workflow 运行详情无时间轴单页：概览 + 吸顶阶段头 + 轻量 Agent 行 / ToolMessage 工具行 + 折叠日志；已删除 --wf-tl-* 与 bar/track/axis/legend/now/grid/phase-track/parallel-group；工具连接线落在 Agent 图标中心，失败入口 / foot 低强调；脚本 sheet 默认展开、底部按钮带 active 态；错误横幅折叠为一个图标（`-error-toggle` 图标按钮，点击展开后 `-error-text` 在 40vh 内滚动）；阶段日志一律默认收起（error 只留 `-logs-flag` 标记）
    ├── inspector-tabs.css       # Workspace Inspector 顶部 Tab 条
    ├── background-tasks.css     # 「后台任务」Inspector 面板：筛选/搜索工具条、任务列表行与状态点、详情元信息、日志预览与跟随输出开关、停止按钮；class 前缀 `.quickforge-background-tasks-*`（含 `-pulse` keyframes）。对齐基准：水平 0.875rem 与 `workflow-detail.css` 同轴（header / toolbar / detail-header / meta / output 外框都直接落在基准线上，切 tab 时正文不横跳；列表用 list 0.5rem + item 0.375rem 叠出基准线），输出区内部三级（标题条 / 滚动区 / 底部提示）统一横向 0.5rem，控件同高 1.625rem（分段控件 1.375rem + 容器 0.125rem 内距），字号 4 档（0.6875 徽标 / 0.75 正文 / 0.8125 列表标题 / 0.875 面板标题），元信息与行内操作区共用网格第三列（预留 3.5rem），悬停只做透明度交换、不绝对定位覆盖。竖向高度：`-detail` 与 `-output` 都是 `flex: 0 1 auto`（按内容占位、不吃满剩余空间），输出区 `min-height: 4rem` + `max-height: 18rem`（≈14~16 行）内滚，剩余竖向空间归 `-list`（`flex: 1 1 auto`，唯一滚动容器）
    └── git-workbench.css        # IDEA 风格 Git 工作台局部语义色变量（文件状态着色、多轨 DAG 配色、Ref 胶囊）与竖向拖拽分隔条（`.qf-git-workbench` / `.qf-git-*`）
```

## 归属规则

- 新样式写到拥有该功能的模块；没有归属再新建模块并在入口登记。不要把规则继续堆到入口或相邻模块。
- 同一 selector 默认只属于一个模块。确需跨模块覆盖时，在 `tests/frontend/css-architecture.test.ts` 的 `crossModuleSelectors` 登记并说明原因；当前只有 4 组（`:root` / `.dark` 的 token 命名空间、subagent 摘要行的排版与交互态、tool-summary detail 的布局与 reduced-motion）。
- 共享 token、keyframes、动效原语放 `foundation.css` / `motion.css`，功能模块只消费。
- **界面字号统一走 `foundation.css` 的 `--quickforge-fs-*` 刻度**（`2xs` 0.625rem → `4xl` 1.5rem，另有输入框专用的 `--quickforge-fs-composer` 0.95rem）。刻度全部是「界面字号 × 比例」的 rem 值，跟着设置页的「界面字号」滑块缩放，**不**引用 `--quickforge-message-font-size`（那是消息正文的独立字号）。模块样式里不要再写 `font-size: 0.75rem` 这类字面量；目前 `chat/composer.css` 与 `empty-state.css` 的输入框规则已全部接入，其余模块的字面量是存量、按同一刻度逐步迁移即可（`0.7rem`→`xs`、`0.78rem`→`md` 这类非刻度值就近归档）。契约由 `tests/frontend/font-size-tokens-css.test.ts` 守住：token 必须定义在 unlayered `:root`、严格递增、composer 的字号只允许引用 token。
- 组件自持 CSS 只允许懒加载、class 前缀独占的 surface 使用；新增前先确认不会覆盖全局 selector。

## 测试与验证

- 架构守卫：`npx vitest run tests/frontend/css-architecture.test.ts`。
- 全局样式契约统一从 `tests/helpers/app-css.ts` 的 `appCss` 读取；它按入口 import 图递归内联，测试不需要知道模块边界。
- 结构迁移或大范围搬移后运行 `npm run build`，对比构建前后 CSS：规则集（selector → declarations）应保持一致。本次从单体拆分时 3393 条规则、0 语义差异。
