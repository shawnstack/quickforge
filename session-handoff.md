# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：手机端新对话空态——项目选择器贴合输入框（2026-12-18）

> **从这里接**：用户反馈「手机端的项目选择没有贴着输入框」，要求分析定位后按推荐方式修复。**已修复、已验证，按用户要求只提交本条线**（并行线未提交，见下）。真实界面**尚未经用户确认**——数值由无头 Chrome 实测得出，不是在真机上看的。

- **根因（注意：首轮分析是错的，已被实测推翻）**：`src/styles/mobile.css` 给空态容器 `.quickforge-chat-panel-empty-host` 加了 `margin-bottom: auto`。纵向 flex 列里它吃掉全部剩余空间，把输入框推到上方、把项目选择器单独甩到屏幕最底部——390px 视口下两者相距 **325.83px**，不是「十几像素的间距没调好」。首轮只读 CSS 做 padding 加法、推算成 16px，是没实测导致的误判。
- **改动文件（3 个，与并行线无重叠）**：
  - `src/styles/mobile.css`：去掉空态容器 `margin-bottom: auto`；空态输入框槽 `padding-bottom: 0`；选择器触发区 `min-height: 0`、上内边距 `0.65rem → 0.5rem`
  - `tests/frontend/chat-content-width-css.test.ts`：新增 1 例守住上述契约
  - `docs/wiki/src/styles/README.md`：目录树登记 `mobile.css`，`empty-state.css` 条目补桌面/手机差异
  - 状态文件：`progress.md`、`session-handoff.md`
- **实测（输入框底边 → 项目胶囊）**：手机 390 `325.83 → 6.5px`、360 `293.83 → 6.5px`；桌面 1280 `-11.33px` **未变**。触发区高 `53.3 → 38.56px`，桌面仍 53.3px。
- **验证**：相关 5 个测试文件 32 例全绿；三条变异验证均确认变红后恢复；`npx tsc -b` 通过；改动文件 eslint 0 问题；`check:wiki` 无新增 DRIFT（现存 12 处为既有 SSH 系列）。未跑 `npm run build`（非发布）。
- **下一步**：① **仍请在真机/窄屏上看一眼效果**——6.5px 是按桌面观感对齐的，若觉得仍偏松或偏紧，调 `mobile.css` 里选择器的 `padding` 上值即可；② 工作区里并行线的改动（见下一条环境备注）**未提交**，等用户在手机上确认后再提，提交时按文件分开，不要 `git add -A`。
- **blocker**：无。
- **环境备注（给下个会话的操作提示）**：
  - **布局类问题必须实测，不要只读 CSS 推算**：这次首轮结论错得很离谱（16px vs 实际 325.83px）。本机无 playwright/puppeteer 且不新增依赖的替代方案：Node 24 自带 `WebSocket` 走 CDP 驱动已装的无头 Chrome（`C:/Program Files/Google/Chrome/Application/chrome.exe`），页面用项目自带 Vite 起只读静态服务、渲染真实组件。探针放 `node_modules/.cache/`（已被 git 忽略），用完删。
  - **手搭空态复现页必须补 `.quickforge-composer-dock`**：这个类是 `editor-decorations.ts:110` 在运行时给编辑器**祖父**加的，静态页里没有这步，所有依赖它的选择器会全部落空。真实层级：dock(`div.shrink-0`) > stack > shell > div.relative > editor。
  - **工作区有并行线在途**：`AssistantArtifactCards.tsx`、`i18n.ts`、`artifact-cards.css`、`docs/wiki/src/{components,lib}/README.md`、`assistant-artifact-card-more-menu.test.ts` 等不属于本轮，未触碰。
  - **提交范围说明**：本轮只提交了自己的文件；`styles/README.md` 里 `artifact-cards.css` 那一行、`progress.md` Notes 里 `i18n.ts` 行数改写（5900）、以及两个归档文件里并行线的段落**都没有进这次提交**，仍留在工作区等并行线提交。因此 `git diff` 里这些文件仍会显示为已修改，属正常。

## 上一轮：置顶摘要禁用拖动 + 展开时对话正文让位（2026-12-18）

> **从这里接**：用户要求「禁用拖动摘要；点击置顶摘要时对话布局稍微压缩，不要让卡片遮挡正文」。已实现、用户看过真实界面并做了一轮调整，**已提交 `1d47f575` 并推送到 `origin/dev`**，工作区干净、本地与远端同步。用户确认的三点：布局用**方案 B**（浮窗位置不动，正文右缩）；胶囊（缩小后）保持悬浮、不占位；正文**保留居中、左移量减半**（不改为贴左）。

- **提交**：`1d47f575 feat(chat): 置顶摘要禁用拖动，展开时对话正文让位`（26 文件，736 增 / 364 删）。提交钩子跑了全量 `eslint .`，通过。
- **改动文件**：
  - 删除：`src/components/git/usePinnedSummaryDrag.ts`
  - 新增：`src/lib/pinned-summary-content-inset.ts`（发布 / 订阅协议，写 `<html>`）、`src/components/chat/surface/usePinnedSummaryContentInset.ts`（消费端 hook）、`tests/frontend/pinned-summary-content-inset.test.ts`（10 例）
  - 改：`src/lib/pinned-summary-drag.ts`（删阈值函数，加闭式解 `resolvePinnedSummaryContentInset`）、`src/components/git/usePinnedSummaryLayout.ts`（去拖动状态机，加让位发布）、`src/components/git/PinnedSummaryDesktopWidget.tsx`（去抓手 / grab / `data-dragging`，标题栏改标题）、`src/components/git/pinned-summary-layout-geometry.ts`（删 Drag 类型与已无人调用的 `getPinnedSummaryActiveElement`）、`src/styles/chat/pinned-summary.css`、`src/styles/chat/messages.css`、`src/styles/chat/empty-state.css`、`src/components/chat/surface/ChatSurface.tsx`（加 `panelRef` 与 hook 调用）、`src/lib/i18n.ts`（`pinnedSummaryDrag` → `pinnedSummaryTitle`）
  - 测试：`pinned-summary-drag.test.ts`、`git-tools-pinned-summary.{test,layout.test,suspension.test}.ts`、`chat-content-width-css.test.ts`、`helpers/git-tools-pinned-summary-test-helpers.ts`
  - 文档：`docs/wiki/src/{components,lib,styles}/README.md`、`progress.md`、`session-handoff.md`
- **验证**：全量 `npx vitest run` 最终 779 文件 / 7621 通过 / 2 跳过 / 0 失败；`npx tsc -b` 通过；改动文件 eslint 0 问题；`check:wiki` 无新增 DRIFT（现存 14 处均为既有）。五条变异验证均确认对应测试会变红（详见 `progress.md`）。未跑 `npm run build`（非发布）。
- **跟进调整（用户看过界面后）**：反馈「让弹窗让得太多」→ 确认是正文左移过多，改为**保留居中、左移量减半**（`messages.css` 的 `padding-right` 由 `inset × 2` 改为 `inset`，抽出 `--quickforge-chat-column-shift` 供空态复用）。1280 宽时列左移由 160px 降为 80px，列右缘与浮窗左缘仍重叠约 68px，是用户选的取舍。
- **下一步（均为可选，没有待办）**：① 若用户仍觉得右侧空白大，可改为贴左（不再居中，右留白 = 重叠 + 间距，约 160px 且不重叠）；若觉得重叠 68px 碍事，可把系数往回调（如 0.75）。② 未在真实界面专门确认过的两点：**宽屏**下列本来避得开所以不让位、**新对话空态**下欢迎语 / 输入框 / 项目选择器是否随消息列左移同样的量。③ `gitToolsExpanded` 目前只在 `WindowToolbar` 流转，若以后想让标题栏也避让，可在 `AppMain` 订阅同一 store。
- **blocker**：无。
- **环境备注（给下个会话的操作提示）**：
  - **本机到 GitHub 的 HTTPS 连接间歇性失败**：本次 `git push` 第一次报 `Recv failure: Connection was reset`，紧接着 `git ls-remote` 只读探测却通，重试推送即成功。遇到同样报错先做一次只读探测再重试，不要当成凭据或仓库问题。上一轮记的「`699fce5e` 尚未推送」已不成立——本次推送前本地与 `origin/dev` 本就同步。
  - **cmd 下不能写 heredoc**（`git commit -F - <<EOF` 报「此时不应有 <<」），多段提交信息用多个 `-m`。
  - **`vitest` 的 include 不含 `.tsx`**：测试文件改名 `.tsx` 会被静默跳过；要写 JSX 的测试留在 `.ts` 用 `createElement`，`react-hooks/refs` 的误报按仓库先例加带理由的单行豁免。
  - **交接文件里不要另起二级标题**：`archive-harness.mjs` 按 `## ` 分段、只保留第一段，追加的任何 `## ` 小节都会被当成「更早一轮」整体归档走——补充内容写成本轮条目的列表项。

