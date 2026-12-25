# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## 记忆笔记名称上限放宽至 100 字符并兼容存量超长文件（2026-12-25）

- 名称上限与存量兼容：`server/note-store.mjs` 将 `MAX_NOTE_NAME_CHARS` 从 `60` 放宽至 `100`（并清理 `note-recall.mjs` 冗余重导出导入），同时在 `readNoteFile`、`recordNoteRecall` 以及 `moveNoteFile` 的源名称/原名归档路径传 `enforceMaxLength: false`，确保存量超长笔记仍可读取、记召回、原名归档或改短；`server/experiences.mjs` 将 `MAX_EXPERIENCE_INDEX_CHARS` 从 `20000` 调整至 `24000` 以匹配 200 行最宽标题，并对 `recordExperienceRecall` / `parseExperienceMoveSource` 放行源名长度校验。
- 工具描述、提示词与文档同步：`server/tools/memory-notes.mjs`（`write_memory_note` / `move_memory_note`）、`server/system-prompt.mjs`（`<working_memory>`）与 `server/dreaming/prompt.mjs`（curator / housekeeper）统一动态引用 `MAX_NOTE_NAME_CHARS` 明确 100 字符上限；同步更新 `docs/architecture/memory-system.zh-CN.md`、`docs/wiki/server/README.md` 与 `docs/wiki/server/tools/README.md`（修正 `memory-notes.mjs` 行数声明 `308 → 309`）及 4 份服务端测试。
- 验证：定向 4 个服务端测试文件 91/91 通过、`npx tsc -b` 通过、改动文件 `eslint` 通过、`npm run check:wiki:strict` 通过（`bad=0`）。

## Notes

- 2026-12-23 设置合批：全量测试 7934 通过、2 跳过、9 失败。`chat-performance-optimizations`、`focus-ring-invariant`（2 项）、`git-tools-pinned-summary`、`monaco-local`、`semantic-color-class-parity` 共 6 项在干净基线 `c21b0463` 上同样失败，未扩大修复范围。另有 3 项 Git 测试在全量并行时超过 15 秒，原超时配置下单独复测均通过。本次修改的 9 个测试文件 108/108 通过，Wiki 严格检查通过。

- 全量 `npm run test` 两次均为 2 个既有失败：`composer-inline-prediction.test.ts` 的 jsdom `matchMedia().addEventListener` 测试环境兼容问题，以及 `semantic-color-class-parity.test.ts` 发现并行会话已有的 `WorkspaceReaderPanel.tsx:375 text-foreground/80`；本 feature 改动相关测试均通过，未扩大范围。

