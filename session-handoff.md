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
- **归档**：`node scripts/archive-harness.mjs` 已跑过（2026-12-18，三条同日轮次归档进 `docs/archive/{progress,handoffs}/2026-12.md`，活文件只留本段 + `progress.md` 的 Notes）。
- **Git**：`05e11e4a docs(wiki): 清理行号漂移，check:wiki 归零`（5 文件，41 增 / 13 删），已推送 `origin/dev`（`4f2b39f4..05e11e4a`，`rev-list` 复核 `0 0`）。本轮改动 = 3 份 wiki README + `progress.md` + `session-handoff.md`；并行线「输入框字号接入统一 token」已由 `f651f95b` 独立提交，未混入本次提交。

