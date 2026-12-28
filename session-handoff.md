# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：QuickForge v2.7.4 小版本发布完成（2026-12-28）

- 当前分支：`dev`，上一发布 tag `v2.7.3`，当前目标版本 `2.7.4`；用户确认纳入既有 `progress.md` / `session-handoff.md` 状态改动。
- 已完成版本与文档更新：`package.json`、`package-lock.json`、`README.md`、`CHANGELOG.md`。
- 验证已通过：`npm ci --dry-run --ignore-scripts`、`npm run test`（805 文件 / 7690 通过 / 2 跳过 / 0 失败）、`npm run lint`、`npm run check:wiki:strict`、`npm run check:release`、`npm run build`。
- 已知 warning：npm dry-run 有既有 EBADENGINE（Node `v24.12.0` 低于部分依赖声明的 `24.15.0`）；build 有既有大 chunk、插件耗时和 ineffective dynamic import warning；均不影响退出码。
- runtime/offline 包已生成并核对：`package-dist/`、`package-offline/` 均为 `2.7.4`；`package-offline/shawnstack-quickforge-2.7.4.tgz` 为 17.7MB、1360 个条目，包含 Linux x64/ARM64 `pty.node`，未包含 `node_modules`；生成目录未进入 Git。
- 已执行 `node scripts/archive-harness.mjs`；release commit `6c3c2898 chore(release): v2.7.4`、tag `v2.7.4` 已推送，tag 指向 `6c3c2898361bfc24e276fc765484fa6571317f50`；随后状态文档提交 `6787d7a1` 已推送到 `origin/dev`。
- GitHub Actions `Desktop Build` 已触发，run `52216828486`（#83）仍未结束：Windows/Linux 已完成并产出 artifact，macOS job 仍处于 queued；页面显示 2/3 jobs completed，最终状态待后续回看。
- `npm whoami` 返回 401，未执行 npm publish；手动发布前先 `npm login`。
