# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## QuickForge v2.7.3 发布（2026-12-25）

- 发版门禁修复：修复发版前全量测试暴露的 4 类失败与 1 条 ESLint warning——恢复误删的共用测试 helper `tests/server/helpers/scheduled-tasks-commands-test-helpers.mjs`（剔除已下线的 legacy Goal 辅助函数）；为 `tests/server/helpers/routes-agent-test-helpers.mjs` 的 mock `logger` 补齐 `child()` 并在 `resetSseMocks` 安全重置；为 `tests/frontend/composer-inline-prediction.test.ts` 的 `matchMedia` mock 补齐 `addEventListener`/`removeEventListener`；将 `src/components/workspace/WorkspaceReaderPanel.tsx:375` 的 `text-foreground/80` 调整为白名单语义色 `text-foreground`；移除 `tests/server/agent-tool-assembly.test.mjs` 未使用的 `appendGoalTools` 导入。
- 版本与文档：`package.json` / `package-lock.json` 递增至 `2.7.3`（仅变更两个 `version` 字段，未变动依赖声明）；更新 `README.md` 当前版本与 `CHANGELOG.md` 的 `[2.7.3]` 发布说明（涵盖离线 HTML 导出、手机 H5 Liquid Glass、多会话隔离浏览器 MCP、Bot 实时运行详情、对话预测双开关并行、SSH 远程项目收口、Goal v2 收敛与记忆笔记 100 字符上限）；未触碰 `windows-titlebar-comparison.png`。
- 全量验证与打包：`npm run test` 801 文件、7655 通过、2 跳过、0 失败；`npm run lint` 0 errors 0 warnings；`npm run check:wiki:strict` 通过（`bad=0`）；`npm run check:release` 通过（`bad=0`）；`npm run build` 通过（Vite 常规大 chunk、插件耗时与两处重复动态导入提示，预压缩 253 文件）；`npm ci --dry-run --ignore-scripts` 通过；`package-dist` 与 `package-offline/shawnstack-quickforge-2.7.3.tgz`（17.7 MB，1360 个条目）均核对包含 Linux x64/ARM64 `pty.node` 与许可文件，未混入 `node_modules` 或截图。未自动执行 `npm publish`。

## Notes

- 2026-12-23 设置合批：全量测试 7934 通过、2 跳过、9 失败。`chat-performance-optimizations`、`focus-ring-invariant`（2 项）、`git-tools-pinned-summary`、`monaco-local`、`semantic-color-class-parity` 共 6 项在干净基线 `c21b0463` 上同样失败，未扩大修复范围。另有 3 项 Git 测试在全量并行时超过 15 秒，原超时配置下单独复测均通过。本次修改的 9 个测试文件 108/108 通过，Wiki 严格检查通过。

- 全量 `npm run test` 两次均为 2 个既有失败：`composer-inline-prediction.test.ts` 的 jsdom `matchMedia().addEventListener` 测试环境兼容问题，以及 `semantic-color-class-parity.test.ts` 发现并行会话已有的 `WorkspaceReaderPanel.tsx:375 text-foreground/80`；本 feature 改动相关测试均通过，未扩大范围。

