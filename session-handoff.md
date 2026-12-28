# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：QuickForge v2.7.4 小版本发布（2026-12-28）

- 当前分支：`dev`，上一发布 tag `v2.7.3`，当前目标版本 `2.7.4`；用户确认纳入既有 `progress.md` / `session-handoff.md` 状态改动。
- 已完成版本与文档更新：`package.json`、`package-lock.json`、`README.md`、`CHANGELOG.md`。
- 验证已通过：`npm ci --dry-run --ignore-scripts`、`npm run test`（805 文件 / 7690 通过 / 2 跳过 / 0 失败）、`npm run lint`、`npm run check:wiki:strict`、`npm run check:release`、`npm run build`。
- 已知 warning：npm dry-run 有既有 EBADENGINE（Node `v24.12.0` 低于部分依赖声明的 `24.15.0`）；build 有既有大 chunk、插件耗时和 ineffective dynamic import warning；均不影响退出码。
- 当前工作区只有 6 个预期发布相关文件改动，待生成 `package-dist/` / `package-offline/` 后核对并提交；生成目录不纳入 Git。
- 下一步：运行 runtime/offline 包生成与 tarball 检查；执行归档脚本；提交 `chore(release): v2.7.4`、创建 `v2.7.4` tag、推送 `origin/dev --tags`，再核对 Desktop Build Actions。
