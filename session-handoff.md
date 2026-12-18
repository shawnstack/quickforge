# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：手机端「文件变化」聚合卡窄屏重排（2026-12-18）

> **从这里接**：用户反馈手机端「N 个文件已更改」聚合卡展开后的文件行不好看，选定**方案 B**——窄屏「审查」「打开」收进「⋯」更多菜单、文件名/目录上下堆叠。**已实现并按用户要求提交、推送**：`27d00fe8 feat(chat): 手机端文件变更卡的窄屏重排，操作收进更多菜单`（11 文件，663 增 / 145 删），已推送 `origin/dev`（`e74200e6..27d00fe8`），并经 GitHub API 独立复核远端 `dev` 确实指向该提交。真实界面**尚未在手机上确认**——效果按 CSS 推算，未经真机验证。

- **当前目标**：让手机上产物卡的文件行不再被右侧按钮挤到只剩几个字符。
- **改动文件**：
  - `src/components/chat/surface/AssistantArtifactCards.tsx`（412→535 行）：新增 `ArtifactFileMoreMenu`、`ArtifactOpenMenuItems`、`artifactOpenPrimaryTitle`、`useArtifactOpenMenuBehavior`
  - `src/styles/chat/artifact-cards.css`（426→473 行）：窄屏断点 640→767px，文件行竖排，行内按钮隐藏、「⋯」显示，「⋯」触发器样式
  - `src/lib/i18n.ts`（5898→5900 行）：新增 `assistantArtifactMoreActions`
  - 新增 `tests/frontend/assistant-artifact-card-more-menu.test.ts`（12 例）
  - 文档：`docs/wiki/src/{components,styles,lib}/README.md`、`progress.md`、`session-handoff.md`、两个归档文件
- **验证**：全量 `npx vitest run` 780 文件全过、7635 通过 / 2 跳过 / 0 失败；`npx tsc -b` 通过；改动文件 `npx eslint` 0 问题；5 条变异全部确认变红后还原（详见 `progress.md`）；`check:wiki` `unresolved=0`，`i18n.ts` 两处既有 DRIFT 已顺手修正，剩 12 处为既有 SSH 系列。未跑 `npm run build`（非发布）。
- **下一步**：
  1. **用户在手机上实际看一眼**窄屏效果（文件名/目录堆叠 + 「⋯」菜单），尤其确认 380px 以下与长文件名；不满意再调。
  2. 可选跟进：`present_files` 单文件卡（`.quickforge-assistant-file-card`）窄屏仍是整颗「打开 ▾」分裂按钮，本次未动；想收成「⋯」可复用 `ArtifactFileMoreMenu`。
  3. 可选跟进：`GoalControlStrip` 的「⋯」菜单没接入 `registerActiveOpenMenu`，与产物卡菜单不互斥（既有现象，非本次引入）。
- **设计取舍（已定，别反复）**：纯 CSS 切换、不引入 JS 断点分支；「⋯」常驻 DOM 仅窄屏显示；宽屏保持原分裂按钮不变；两个菜单共用同一份菜单项与同一个行为 hook。
- **blocker**：无。
- **同日并行线（已独立提交，与本线文件无重叠）**：「手机端新对话空态：项目选择器贴合输入框」`e74200e6`，只含 `src/styles/mobile.css`、`tests/frontend/chat-content-width-css.test.ts`、`docs/wiki/src/styles/README.md` 中它的两处及状态文件。两条线共用状态文件，提交时已按文件分开，没有互相卷入。
- **环境备注（给下个会话的操作提示）**：
  - **共享状态文件会被并行会话打架**：`archive-harness.mjs` 对 `session-handoff.md` 只保留**第一段**。两条线同日并行时，若已提交的那条排在第一段，归档会把**尚未提交**的那条移走（本次已踩，内容从 `docs/archive/handoffs/2026-12.md` 恢复）。归档前先 `--dry-run`，确认被保留的是当前待交接的那条。
  - **提交前先看暂存区**：并行会话可能已把它的文件 `git add` 好、正准备 commit。直接 `git commit` 会把它卷进来。先 `git diff --cached --stat` 核对归属，必要时等它先落地。
  - **jsdom 测试读源码文件**：不能用 `new URL(path, import.meta.url)`（报 `The URL must be of scheme file`），用仓库根相对路径 `readFileSync('src/…', 'utf8')`。
  - **`appCss` 是全量拼接**：按媒体查询取 CSS 块会先命中别的模块（`custom-providers.css` 也有 767px），模块级断言直接读该模块文件。
  - **测试环境默认英文**：断言菜单文案用英文（`Review` / `Open preview` / `Show in folder` / `Open in IntelliJ IDEA`）。
  - **变异验证必须确认真的改进去了**：`edit_file` 的 `oldText` 命中 2 处会**直接失败、不改文件**，此时跑出的「全绿」不是证据；用 `findstr` 确认后再跑。
  - `closeActiveOpenMenu()` 在 `afterEach` 里要包 `act`，否则有 act 警告。
  - cmd 下不能写 heredoc；多段提交信息用多个 `-m`。
  - **交接文件里不要另起二级标题**：`archive-harness.mjs` 按 `## ` 分段、只保留第一段，补充内容写成本轮条目的列表项。
  - `.tmp-send-button-probe/probe.mjs` 是并行线的实测探针（未跟踪），不属于本线，未触碰。
