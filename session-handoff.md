# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：记忆笔记名称上限放宽至 100 字符并兼容存量超长文件（2026-12-25）

- 当前分支：`dev`（本轮改动将提交并推送至 `origin/dev`，未纳入本地未跟踪截图 `windows-titlebar-comparison.png`）。
- 目标与改动：
  - `server/note-store.mjs` 将 `MAX_NOTE_NAME_CHARS` 放宽至 `100`，对读取、记召回、源名称及原名归档传入 `{ enforceMaxLength: false }` 以兼容存量超长文件，并清理 `note-recall.mjs` 冗余导入；
  - `server/experiences.mjs` 将 `MAX_EXPERIENCE_INDEX_CHARS` 提升至 `24000` 并放行 `recordExperienceRecall` / `parseExperienceMoveSource` 源名长度校验；
  - `server/tools/memory-notes.mjs`、`server/system-prompt.mjs`、`server/dreaming/prompt.mjs` 统一在工具描述与系统/整理员提示词中动态写明 100 字符上限；
  - 同步测试与文档：`tests/server/memory-notes.test.mjs`、`tests/server/dreaming-curator.test.mjs`、`tests/server/system-prompt.test.mjs`、`tests/server/tools/definitions.test.mjs`、`docs/architecture/memory-system.zh-CN.md`、`docs/wiki/server/README.md`、`docs/wiki/server/tools/README.md`。
- 验证：定向 4 个测试文件 91/91 通过、`npx tsc -b` 通过、改动文件 `eslint` 通过、`npm run check:wiki:strict` 通过（`bad=0`）。
- 下一步：无遗留阻塞项，后续可继续下一项需求。

