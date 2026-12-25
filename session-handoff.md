# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：QuickForge v2.7.3 小版本发布（2026-12-25）

- 当前分支：`dev`（准备提交 `chore(release): v2.7.3`、打 tag `v2.7.3` 并推送至 `origin/dev`；未纳入本地未跟踪截图 `windows-titlebar-comparison.png`）。
- 目标与改动：
  - 修复发版门禁 4 类测试失败与 1 条 lint warning：`tests/server/helpers/scheduled-tasks-commands-test-helpers.mjs`、`tests/server/helpers/routes-agent-test-helpers.mjs`、`tests/frontend/composer-inline-prediction.test.ts`、`src/components/workspace/WorkspaceReaderPanel.tsx`、`tests/server/agent-tool-assembly.test.mjs`；
  - 递增版本号至 `2.7.3` 并同步 `package.json`、`package-lock.json`、`README.md`、`CHANGELOG.md`；
  - 生成运行时包 `package-dist/` 与离线包 `package-offline/shawnstack-quickforge-2.7.3.tgz`（17.7 MB，1360 条目，含 Linux x64/ARM64 PTY 预编译）。
- 验证：全量 `npm run test`（801 文件 / 7655 通过 / 2 跳过 / 0 失败）、`npm run lint`（0 errors 0 warnings）、`npm run check:wiki:strict`（`bad=0`）、`npm run check:release`（`bad=0`）、`npm run build`、`npm ci --dry-run --ignore-scripts` 全部通过。
- 下一步：推送 `dev` 与 `v2.7.3` tag 后核对 GitHub Actions `Desktop Build` 工作流状态；用户在本地登录 npm 后手动在 `package-offline` 执行 `npm publish --access public`。

