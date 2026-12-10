# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：工作台 v10 自适应视图（无 bot 场景重设计）（2026-12-10）

> **从这里接**：用户指出没有 bot 时工作台 v9 左侧与右下角大面积空白，要求重新设计并出 HTML 稿确认后执行。已完成 `workbench-v10-proposal.html` 设计稿对齐并落地全部代码、样式、双语文案、单元测试、变异验证与文档同步。**改动尚未提交。**

- **状态**：6 个工作台相关前端测试文件 **86 passed**（含 4 项变异对照全部精准击红并恢复）；`npx tsc -b`、定向 `eslint`、`npm run build`（`tsc -b && vite build && precompress`）全部通过；`check:wiki` 本次触及文件零漂移。
- **改动**：
  - 新增：`docs/design/workbench-redesign/workbench-v10-proposal.html`
  - 修改：`src/components/workbench/WorkbenchAnalog.tsx`、`src/components/workbench/workbench-analog-data.ts`、`src/components/workbench/workbench-analog.css`、`src/stores/ui-store.ts`、`src/App.tsx`、`src/lib/i18n.ts`、`tests/frontend/workbench.test.ts`、`tests/frontend/workbench-analog-data.test.ts`、`tests/frontend/workbench-stale-response.test.ts`、`docs/design/workbench-redesign/README.md`、`docs/wiki/src/components/README.md`、`docs/wiki/src/README.md`、`docs/wiki/src/lib/README.md`、`progress.md`、本文件
- **行为契约（勿破坏）**：
  1. `hasScheduleSurface = (bots.length > 0 || tasks.length > 0)` 控制是否展示「调度队列 / 最近对话」双视图切换器与自动化轻入口；`hasActiveSchedule = allFlights.length > 0` 决定默认主视图——无待运行排期（含 0 bot 0 任务，或有 bot 但心跳关闭且无待运行定时任务）时默认自动进入「最近工作」视图，有待运行排期时默认进「调度队列」，手动点切换后尊重 `viewChoice`。
  2. 最近会话拉取在首屏被大量旧置顶占满时，补拉 `pinned=exclude` 非置顶段并按 `id` 合并，防止旧置顶把今日活跃会话挤出列表；展示层同样排除 bot / 任务内部会话。
  3. 轮询刷新带 `loadRequestRef` 请求序号守卫，`setRecentSessions` / `setProjects` 与其余 state 一并受守卫保护，晚到旧响应不得覆盖新数据。
  4. 置顶切换走 `GET` 完整 metadata 后回写 `PUT` 保留其余字段；点击右栏活跃项目主区切换项目筛选（若在调度视图则自动切到最近对话），点击行内「新建」直接在该项目发起新对话。
- **工作区既有未提交线**：工作区同时存在本轮之前的「按对话轮次 `/summary` 交接」及 `/summary` 异步标题等未提交改动，本次未触碰无关文件；提交前先跑 `node scripts/archive-harness.mjs` 再按功能拆开提交。
- **待确认 / 下一步**：如用户需要继续推进屏保 v3（`docs/design/workbench-redesign/screensaver-v3-proposal.html`）落地，可在用户确认设计稿后继续替换 `WorkbenchScreensaver.tsx` 一组文件。
- blocker：无。

