# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## v2.7.5 小版本发布（2026-12-28）

- 已将 `package.json` / `package-lock.json` 从 2.7.4 提升至 2.7.5，并同步 README 与 CHANGELOG。
- 发布内容包含 AI 重试与诊断、浏览器历史记录、统一浏览器工作区入口，以及聊天交互细节修正。
- 已完成串行 `npm run test`（809 个文件、7773 passed、2 skipped）、`npm run lint`、`npm run build`，并生成 runtime/offline 包及 `package-offline/shawnstack-quickforge-2.7.5.tgz`。
- 已完成归档、release commit `c24874a9`、tag `v2.7.5`，并推送至 `origin/dev`；npm publish 仍由用户手动执行。
- GitHub Actions：`Lockfile Check #16` 已通过；`Desktop Build #84` 已由 tag push 触发，当前仍在运行。

## Notes

- 2026-12-28 全量 `npm run test` 偶发 1 红：`tests/server/bot-reflection.test.mjs > keeps the scheduler independent of heartbeat and skips disabled bots`（L163 `vi.waitFor` 等待 `lastStatus === 'done'`，实际 `'failed'`，日志伴随 `Bot reflection failed … status=502`）。单跑该文件及 bot 系列三文件 48/48 稳定绿。根因推断：`22517109` 把 `bot-reflection-analyzer.mjs:120` 改为显式 `maxRetries: 0`，高并发下模型调用偶发瞬态错误不再被 SDK 静默重试，直接 502；该用例对时序敏感。与本批浏览器入口改动无关（本批不触碰 `server/`），留待模型重试 feature 补时序保护或放宽 waitFor。
- `npm run check:wiki:strict` 有 6 处既有 DRIFT（`src/components/README.md:93/109/441/514` 的 `slash-invocation-chip.ts` 494→553、`NextIntentsStrip.tsx` 98→124；`src/hooks/README.md:44` 的 `useBotWorkspace.ts` 314→304；`src/lib/README.md:103` 的 `composer-drafts.ts` 240→266）。4 个源码文件均由 `22517109` 改动，未同步 wiki 行数；与本批浏览器入口改动无关，留待独立修正。
- 2026-12-28 曾执行 `git pull --ff-only origin dev` 两次，因无法连接 GitHub `443` 失败；本地 `HEAD` 仍为 `bf495dc1`，远端跟踪分支此前同为该提交。目标 `v2.7.4` tag 本地与远端均不存在。
- `npm ci --dry-run --ignore-scripts` 输出了 `@asamuzakjp/css-color`、`@asamuzakjp/dom-selector`、`jsdom`、`w3c-xmlserializer` 对 Node `v24.12.0` 的既有 EBADENGINE warning，但命令成功；未改动依赖声明。
- 构建输出有既有大 chunk、插件耗时和两处 ineffective dynamic import warning，但 exit code 为 0。

