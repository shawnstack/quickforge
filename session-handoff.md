# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：无用单元测试评审与清理（2026-12-28）

- 当前目标：评审全仓单元测试有无无用用例，并落地第一二三节（恒真断言 / 死代码 / 重复用例）的修复；第四节「源码契约测试」属既有模式，本轮不动。
- 评审方法：父会话静态扫描（导入目标、断言密度、skip/only）+ 5 个 explore 子代理按目录分片通读，高/中优先级条目逐一复核行号与源码。评审结论已写入工作记忆。
- 测试改动（13 改 + 1 删，未触碰 `src/`、`server/` 源码）：
  - 恒真 / 测不到分支：`tests/server/plugins/ui-schema.test.mjs`（改为造 N+1 个不同 slot 断言精确错误文案）、`tests/server/utils/network.test.mjs`（`vi.spyOn(os, 'networkInterfaces')` 固定夹具，断言精确数组/URL，新增「全不满足返回空数组」）、`tests/server/ssh-batch2-daemon-fixes.test.mjs`（`toBeGreaterThanOrEqual(0)` → `toBeGreaterThan(0)`）、`tests/server/tools/index.test.mjs`（try/catch 改 `rejects.toMatchObject({ statusCode: 404 })`）、`tests/frontend/agent-access-menu-close.test.ts`（恒真 `not.toHaveBeenCalled` 改 `not.toThrow()` + 无菜单 DOM）、`tests/server/agent-manager.context-references.test.mjs`（删源码字面量计数断言）。
  - 死代码：`tests/frontend/inspector-{git,layout,tabs}-hooks.test.ts` 删除 `QF_INSPECTOR_BASELINE_TEST` 三元分支及只服务该分支的 `readFileSync` / `originalInspectorDomain` / `shouldLoadWorkspaceGit` / `findBrowserTabToReuse` 导入；删除 `tests/frontend/helpers/inspector-domain-fixture.ts`；`tests/frontend/side-chat-composer-menu-scope.test.ts` 删除指向不存在模块的 `vi.mock`。
  - 重复用例：`tests/frontend/assistant-waiting-bubble.test.ts` 删 1 条、`tests/server/project-active-bot.test.mjs` 删 1 条、`tests/server/tools/definitions.test.mjs` 删 3 条。
- 变异验证：临时破坏 `ui-schema.mjs` 上限判断、`network.mjs` 过滤逻辑、`skill-resources.mjs` 的 404 赋值，对应测试全部变红，源码已还原。
- 验证状态：13 个改动文件 vitest 183/183 通过；eslint 0 errors / 0 warnings；`npx tsc -b` 通过；全量 `npm run test` **809 / 809** 测试文件、**7773** 项测试全部通过（2 skipped，用时 133.75s）。
- 已提交并推送：`ad77f021 test: remove tautological assertions, dead fixtures and duplicate cases`（14 个文件，husky pre-commit `eslint .` 通过），已 push 到 `origin/dev`。
- 代为提交（用户要求「都提交」）：另一会话「右侧浏览器入口合二为一（方案 A）」的 19 个在途文件已作为 `1c35995c feat(workspace): merge the AI browser entry into a single browser tab` 提交并推送到 `origin/dev`，远端 HEAD 为 `1c35995c`，工作区干净。提交前验证：14 个代码/测试文件 eslint 0/0；`tsc -b` 通过；`check:wiki:strict` 本次改动 0 bad（6 处既有漂移见 Notes）；全量 `npm run test` 两次——第一次偶发 1 红（`bot-reflection` 时序，见 Notes），第二次 **809 / 809、7773 passed**。
- 未提交事项：无。
- 下一步：① `bot-reflection.test.mjs:163` 的 `vi.waitFor` 在高并发下偶发红（根因推断为 `22517109` 把 analyzer 改成 `maxRetries: 0`），归模型重试 feature 补时序保护；② 6 处 wiki 行数漂移归上一笔提交的收尾；③ 第四节 wiring 快照与 `process.cwd()` 读源码的 8 个文件留待独立 feature。

