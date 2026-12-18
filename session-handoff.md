# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：wiki 行号漂移清理（2026-12-18）

> **从这里接**：用户派活「清理 QuickForge 的 wiki 行号漂移（只改文档里的数字，风险很低）」。**已完成并已提交推送**（见下「Git」条）。

- **当前目标**：让 `npm run check:wiki` 归零（把文档里的行数声明同步成真实行数），不动源码、不改写法。
- **改动文件**（只改数字，逐行 diff 已核）：
  - `docs/wiki/server/routes/README.md`：`project.mjs` 377→387（表行 + 小节标题两处）、`ssh.mjs` 282→285
  - `docs/wiki/src/components/README.md`：目录树 4 处 +「SSH 远程执行」小节 4 处 —— `SshHostFormDialog.tsx` 291→332、`SshHostKeyDialog.tsx` 90→132、`SshRemoteDirectoryDialog.tsx` 300→317、`useSessionSshHeader.ts` 33→126
  - `docs/wiki/src/lib/README.md`：`server-agent-types.ts` 269→276
  - `progress.md`（新增本轮段落 + 把 Notes 里「现存 DRIFT」那条改为「已清零，留作历史」）、`session-handoff.md`（本段）
- **验证**：`npm run check:wiki:strict` 通过 —— `matched=458 resolved=445 historical=13 unresolved=0 nonRepo=0 bad=0`（改前 `resolved=433 bad=12`）。改前先用 `node -e` 独立复算过 7 个文件的新行数（387/285/332/132/317/126/276），与校验器 `actual` 一致才动手。**未跑 test / lint / build**：纯 wiki 文档改动，`src/`、`server/`、`tests/` 零改动，eslint 与 vitest 都不覆盖 `docs/wiki/`；`check:wiki:strict` 即本轮针对性检查。`tests/` 下 grep `check-wiki-line-claims` 零命中，校验器本身无配套测试。
- **下一步（均为可选，没有待办）**：
  - 12 处既有漂移已清零，之后跑 `npm run check:wiki` 若再出现 DRIFT 就是新引入的了（`npm run check:wiki:strict` 会拦截）。
  - 可选：给 `scripts/check-wiki-line-claims.mjs` 补一份校验器自身的测试（目前没有），另立一条线做。
- **blocker**：无。
- **未归档的原因**：`progress.md` / `session-handoff.md` 活文件里还并列着同日的另外三轮（品牌 icon 侧栏开合、手机端两条线、输入框字号 token），跑 `node scripts/archive-harness.mjs` 会按「只保留第一段」把其余几轮挤到归档里，故本轮**没跑归档**；之后任一轮落地或提交时再跑一次即可（脚本幂等，先 `--dry-run`）。
- **Git**：`05e11e4a docs(wiki): 清理行号漂移，check:wiki 归零`（5 文件，41 增 / 13 删），已推送 `origin/dev`（`4f2b39f4..05e11e4a`，`rev-list` 复核 `0 0`）。本轮改动 = 3 份 wiki README + `progress.md` + `session-handoff.md`；并行线「输入框字号接入统一 token」已由 `f651f95b` 独立提交，未混入本次提交。

## 本轮：左上角品牌 icon 改为侧栏开合（2026-12-18）

> **从这里接**：用户要求「左上角品牌 icon 点击不要进工作台，改成切换侧边栏收缩/展开」。**已实现、已提交并推送**（哈希见本轮末尾「Git」条）。用户拍板：工作台**暂时不另找入口**。形态迭代两轮后的**最终形态**：展开态是品牌 icon + `PanelLeft` 两枚按钮（都调 `onToggleSidebar`，折叠侧栏），折叠态只有品牌 icon 一枚（展开侧栏），**没有 `PanelLeftOpen` 展开按钮**（用户原话「要收起不要展开的按钮」）。

- **改动文件**：
  - `src/components/sidebar/chat-sidebar/SidebarHeaderNav.tsx`：品牌 icon 在展开 / 折叠两态都改为 `onToggleSidebar`（原本两态都是 `setWorkbenchOpen(true)`），`aria-label` / `title` 换成 `t('toggleSidebar')`，加 `aria-expanded={sidebarOpen}`；**展开态的 `PanelLeft` 收起按钮保留**并补上 `aria-expanded`；**折叠态的 `PanelLeftOpen` 删除**（图标 import 也一并删）；删 `useUIStore` 导入与 `setWorkbenchOpen` 取用（不再有工作台入口）、改文件顶部说明注释。306 → 298 行。
  - `tests/frontend/workbench.test.ts`：第 1 例由「logo 点击开工作台」翻成「不再有 `setWorkbenchOpen` / `workbenchTitle`」；新增第 2 例锁「`<QuickForgeBrandIcon` 出现 2 次 + 绑 `onToggleSidebar` + `PanelLeft` 在 + 没有 `PanelLeftOpen`」。
  - `tests/frontend/sidebar-brand-toggle.test.ts`（新增 2 例，真渲染读 props）：展开态 **2** 枚 `toggleSidebar` 按钮（品牌 icon + `PanelLeft`）、`aria-expanded === true`；折叠态 **1** 枚（品牌 icon）、`aria-expanded === false`、图标列表不含 `PanelLeftOpen`；逐枚 `onClick()` 都真调到 `onToggleSidebar`，无 `workbenchTitle` 按钮。
  - `docs/wiki/src/components/README.md`（`brand-icon.tsx` 使用方：两态各一枚都调 `onToggleSidebar`，展开态另有 `PanelLeft` 收起按钮）、`docs/wiki/server/bots.md` §7（展开态两枚 / 折叠态只剩品牌 icon，没有 `PanelLeftOpen`）。
- **验证**（均为最终形态上重跑）：定向 4 文件 65 例全绿；`npx tsc -b` 通过；改动文件 eslint 0 问题；`npm run check:wiki` bad=12（并行线修掉 2 处 `i18n.ts` 行数漂移后的数字，无新增 DRIFT）；变异验证两条（品牌按钮改回 `workbenchTitle`、`PanelLeftOpen` 加回折叠态）各 2 例变红、恢复后全绿；全量 `npx vitest run` 结果见 `progress.md` 的「全量」条（唯一红是 `tests/server/ssh-remote-e2e.test.mjs` 整套加载失败：本机缺 `node_modules/ssh2`，环境缺包、与本轮无关）。未跑 `npm run build`（非发布）。
- **副作用（用户已确认）**：工作台没有手动入口了——只剩空闲自动待机（`useWorkbenchScreensaver` 的 `enterWorkbenchScreensaver`）与设置页「全屏预览」（`enterScreensaver('preview')`）。
- **下一步（可选，无待办）**：若以后想把工作台入口放回来，候选位是 `SidebarFooter`（顶栏 `ConversationHeader` 的图标是 11-13 那轮被专门移走的，不建议回退）。
- **blocker**：无。
- **Git**：`dc3b1a7d fix(sidebar): 左上角品牌 icon 改为侧栏开合，展开态保留收起按钮`（7 文件，127 增 / 22 删），已推送 `origin/dev`（`f29ee256..dc3b1a7d`，`rev-list` 复核 `0 0`）。用户选择**只提本条线**：并行线的 `src/styles/*`、`docs/wiki/src/styles/README.md` 与未跟踪的 `tests/frontend/font-size-tokens-css.test.ts` 留在工作区未提交；`progress.md` / `session-handoff.md` 的提交版**只含本线段落**（并行线段落临时剔除，提交后已还原回工作区）。提交钩子跑了全量 `eslint .` 通过（0 errors，3 warning 来自既有 `coverage/`）。
- **未归档的原因**：`progress.md` / `session-handoff.md` 里还有另一条同日期、**仍未提交**的并行线（输入框字号 token），跑 `node scripts/archive-harness.mjs` 会把那一轮挤出活文件，故本轮**没跑归档**；等那条线落地或提交时再跑一次即可（脚本幂等）。
- **与并行线的关系**：两个会话只碰各自文件，没有交叉（对方改 `src/styles/*` + `tests/frontend/font-size-tokens-css.test.ts`，本轮改 `SidebarHeaderNav.tsx` + 两个测试 + 两处 wiki）。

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

## 本轮：输入框字号接入统一 token（2026-12-18）

> **从这里接**：用户问「描述你想做的事」这几个字的大小是否全局统一管理；核实是**不是**（输入框走 `composer.css` 手写的 `0.95rem`，与对话字号脱钩），用户要求「都统一管理」。经确认范围收窄为**只统一 composer**、计算方式为**界面字号 × 比例**。已实现、已提交并推送（`f651f95b`，见本轮末尾「Git」条）。

- **改动文件**：
  - `src/styles/foundation.css`：unlayered `:root` 新增字号刻度 `--quickforge-fs-2xs…4xl`（0.625→1.5rem）与 `--quickforge-fs-composer: 0.95rem`
  - `src/styles/chat/composer.css`：7 处字面量 → token（textarea、回到顶部角标、命令建议列表）
  - `src/styles/chat/empty-state.css`：空对话输入框 1 处 → 同一个 composer token（两处不再分叉）
  - `tests/frontend/font-size-tokens-css.test.ts`（新增 6 例）
  - `docs/wiki/src/styles/README.md`（归属规则补字号刻度说明）
  - `progress.md`、`session-handoff.md`
- **验证**：全量前端 461 文件 / 4386 例全绿；`tsc -b` 通过；eslint 0 问题；`check:wiki` 无新增 DRIFT。7 条变异全部确认变红并已恢复。未跑 `npm run build`（非发布）。
- **下一步（均为可选，没有待办）**：
  - 若要把统一管理推到全局：其余 36 个样式文件约 390 处字面量按同一刻度迁移（口径见 wiki）；`composer-controls.css` / `composer-overlays.css` 里输入框弹层的约 36 处是否算「composer」需先与用户确认。
  - 670 处 Tailwind `text-*` 类未纳入本次；若要统一需改 `@theme` 的 `--text-*` 定义，影响面大，单独评估。
  - 用户若觉得取整后的字号（`0.7→0.6875`、`0.78→0.8125`）有视觉差异，可微调对应 token 值，只需改 `foundation.css` 一处。
- **blocker**：无。
- **环境备注**：
  - PowerShell 批量脚本不要开 `$ErrorActionPreference='Stop'`——vitest 写 stderr 的正常日志会中断脚本；稍长脚本写临时 `.ps1` 用完即删，单行 `-Command` 里函数调用会被解析器拆错。
  - 改 `progress.md` 时只做「在顶部插入新段落」，不要用带大段 `oldText` 的替换去触碰上一轮已提交的条目（本轮曾误删一条，已用 `git checkout -- progress.md` 恢复后重做）。
- **Git**：`f651f95b feat(styles): 输入框字号接入统一字号刻度 token`（7 文件，144 增 / 8 删），已推送 `origin/dev`（`4f2b39f4..05e11e4a`，`rev-list` 复核 `0 0`）。提交钩子跑了全量 `eslint .` 通过。
