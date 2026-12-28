# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## 无用单元测试评审与清理（2026-12-28）

- 评审全仓 809 个测试文件 / 7760 项用例：0 个 `.only/.skip/.todo`、0 个无断言文件、0 个孤儿测试文件，整体健康；真正可动手的集中在「断言恒真 / 引用了不存在的东西 / 同文件重复」三类。
- 修复 6 处恒真或测不到目标分支的断言：`ui-schema` 上限用例原本循环里反复写同一个 key 导致分支从未触发，改为造 N+1 个不同 slot 并断言精确错误文案；`network` 的 5 条用例不 mock 网卡、无网卡机器上空循环恒真，改为 `vi.spyOn(os, 'networkInterfaces')` 固定夹具后断言精确数组；`ssh-batch2` 的 `toBeGreaterThanOrEqual(0)` 改 `toBeGreaterThan(0)`；`tools/index` 的 try/catch 无保底改 `rejects.toMatchObject`；`agent-access-menu-close` 的 `closer` 从未注册改 `not.toThrow()` + DOM 断言；`agent-manager.context-references` 删源码字面量出现次数断言。
- 清理死代码：`inspector-{git,layout,tabs}-hooks` 的 `QF_INSPECTOR_BASELINE_TEST` 分支读 `.goal-runtime-refactor-baseline/`，该目录被 gitignore 且从未入库，连同 `helpers/inspector-domain-fixture.ts` 与 4 个只服务该分支的导入一并删除；`side-chat-composer-menu-scope` 的 `vi.mock` 指向 `src/` 中不存在的 `composer-plus-menu`，vitest 静默跳过，删除。
- 删除 5 条重复用例：`assistant-waiting-bubble` 1 条、`project-active-bot` 1 条、`tools/definitions` 3 条（对字面量常量做 `toBeTruthy`，被后续用例覆盖）。
- 变异验证：临时破坏 `ui-schema.mjs` / `network.mjs` / `skill-resources.mjs` 的对应逻辑，改写后的测试全部变红，源码已还原。
- 未动：第四节「源码契约测试」属项目既有模式（CSS / Electron 主进程 / `server/*.mjs` 接线 / 负向安全约束在 jsdom 无法行为验证），其中 wiring 快照类与 `process.cwd()` 读源码的 8 个文件留待独立 feature。
- 验证通过：13 个改动文件 vitest 183/183、eslint 0/0、`npx tsc -b` 通过；全量 `npm run test` **809 / 809** 文件、**7773** 项测试通过（2 skipped）。

## Notes

- 2026-12-28 全量 `npm run test` 偶发 1 红：`tests/server/bot-reflection.test.mjs > keeps the scheduler independent of heartbeat and skips disabled bots`（L163 `vi.waitFor` 等待 `lastStatus === 'done'`，实际 `'failed'`，日志伴随 `Bot reflection failed … status=502`）。单跑该文件及 bot 系列三文件 48/48 稳定绿。根因推断：`22517109` 把 `bot-reflection-analyzer.mjs:120` 改为显式 `maxRetries: 0`，高并发下模型调用偶发瞬态错误不再被 SDK 静默重试，直接 502；该用例对时序敏感。与本批浏览器入口改动无关（本批不触碰 `server/`），留待模型重试 feature 补时序保护或放宽 waitFor。
- `npm run check:wiki:strict` 有 6 处既有 DRIFT（`src/components/README.md:93/109/441/514` 的 `slash-invocation-chip.ts` 494→553、`NextIntentsStrip.tsx` 98→124；`src/hooks/README.md:44` 的 `useBotWorkspace.ts` 314→304；`src/lib/README.md:103` 的 `composer-drafts.ts` 240→266）。4 个源码文件均由 `22517109` 改动，未同步 wiki 行数；与本批浏览器入口改动无关，留待独立修正。
- 2026-12-28 曾执行 `git pull --ff-only origin dev` 两次，因无法连接 GitHub `443` 失败；本地 `HEAD` 仍为 `bf495dc1`，远端跟踪分支此前同为该提交。目标 `v2.7.4` tag 本地与远端均不存在。
- `npm ci --dry-run --ignore-scripts` 输出了 `@asamuzakjp/css-color`、`@asamuzakjp/dom-selector`、`jsdom`、`w3c-xmlserializer` 对 Node `v24.12.0` 的既有 EBADENGINE warning，但命令成功；未改动依赖声明。
- 构建输出有既有大 chunk、插件耗时和两处 ineffective dynamic import warning，但 exit code 为 0。

