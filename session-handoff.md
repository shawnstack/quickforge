# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：v2.7.5 小版本发布（2026-12-28）

- 当前目标：按 patch release runbook 发布 `v2.7.5`；版本、文档、验证、归档、包生成、commit/tag 和 push 均已完成。
- 本版内容：AI 重试与诊断、浏览器历史记录、统一浏览器工作区入口，以及聊天交互细节修正。
- 已完成：`npm run test`（809 个文件、7773 passed、2 skipped）、`npm run lint`、`npm run build`、runtime/offline 包生成；离线 tarball 为 `package-offline/shawnstack-quickforge-2.7.5.tgz`；release commit `c24874a9`、tag `v2.7.5` 已推送 `origin/dev`。
- GitHub Actions：`Desktop Build #84`、`Lockfile Check #16` 已触发，当前仍在运行。
- 下一步：用户在确认 npm 登录后执行 `cd package-offline && npm publish --access public`；本轮不自动发布 npm。

## Notes

- `npm ci --dry-run --ignore-scripts` 已通过；Node `v24.12.0` 下有既有 `EBADENGINE` warning（`@asamuzakjp/*`、`jsdom`、`w3c-xmlserializer`）。
- `npm run build` 已通过；有既有大 chunk 和 ineffective dynamic import warning。
- `npm publish` 需用户登录后手动执行，发布前先运行 `npm whoami`。
