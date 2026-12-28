# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## QuickForge v2.7.4 发布完成（2026-12-28）

- 当前分支为 `dev`，上一发布 tag 为 `v2.7.3`；用户确认将上一轮 `progress.md` / `session-handoff.md` 状态改动纳入本次 release commit。
- 已将 `package.json` / `package-lock.json` 版本提升至 `2.7.4`，同步更新 `README.md` 当前版本和 `CHANGELOG.md` 发布说明。
- 发布门禁：`npm ci --dry-run --ignore-scripts` 通过（本机 Node `v24.12.0` / npm `11.6.2`，因 `.nvmrc` 仅指定 Node 24；有既有 EBADENGINE warning）；`npm run test` 通过（805 个文件、7690 通过、2 跳过、0 失败）；`npm run lint` 通过（0 errors / 0 warnings）；`npm run check:wiki:strict` 与 `npm run check:release` 通过。
- `npm run build` 通过：TypeScript、Vite production build、资源预压缩均通过；生成 253 个预压缩文件，15.49MB → 8.20MB。
- runtime/offline 包已生成并核对：`package-dist/`、`package-offline/` 均为 `2.7.4`；`package-offline/shawnstack-quickforge-2.7.4.tgz` 为 17.7MB、1360 个条目，包含 Linux x64/ARM64 `pty.node`，未包含 `node_modules`。
- 已执行 `node scripts/archive-harness.mjs`；release commit `6c3c2898 chore(release): v2.7.4`、tag `v2.7.4` 已推送，tag 指向 `6c3c2898361bfc24e276fc765484fa6571317f50`；随后状态文档提交 `6787d7a1` 已推送到 `origin/dev`。
- GitHub Actions `Desktop Build` 已由 tag push 触发，run `52216828486`（#83）仍未结束：Windows/Linux 已完成并产出 artifact，macOS job 仍处于 queued；页面显示 2/3 jobs completed。该外部队列不影响本地发布流程，但最终桌面构建结果需在 GitHub 页面继续查看。
- `npm whoami` 未登录（401），按约不执行 `npm publish`；用户需登录后手动发布离线包。

## Notes

- 2026-12-28 曾执行 `git pull --ff-only origin dev` 两次，因无法连接 GitHub `443` 失败；本地 `HEAD` 仍为 `bf495dc1`，远端跟踪分支此前同为该提交。目标 `v2.7.4` tag 本地与远端均不存在。
- `npm ci --dry-run --ignore-scripts` 输出了 `@asamuzakjp/css-color`、`@asamuzakjp/dom-selector`、`jsdom`、`w3c-xmlserializer` 对 Node `v24.12.0` 的既有 EBADENGINE warning，但命令成功；未改动依赖声明。
- 构建输出有既有大 chunk、插件耗时和两处 ineffective dynamic import warning，但 exit code 为 0。
