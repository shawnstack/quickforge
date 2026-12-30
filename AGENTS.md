## 项目指令与验证

- 修改代码后先做针对性检查（相关测试、lint、类型检查等）；小改动无需跑全套。
- 默认验证命令：`npm run test`、`npm run lint`、`npm run build`。发布（release）前必须完整运行三项且全部通过，任何失败先修复，禁止带错发布。
- 除非用户明确要求，不要创建 Git commit、tag、push 到远端或发布 npm 包。
- 当用户说“发布一个小版本” / “发一个小版本” / “小版本发布”时，遵循 `docs/architecture/patch-release-runbook.zh-CN.md`：提升 patch 版本、更新发布文档、完整运行 test/lint/build、生成 runtime/offline 包、创建 Git commit/tag/push，最后提供 npm publish 命令（默认不直接发布 npm）。

## 项目约束

- `dist/`、`package-dist/`、`package-offline/` 为生成产物；除非明确要求更新打包产物，否则不要手工修改。
- 不要随意新增或升级依赖；确有必要时说明理由并保持 `package-lock.json` 一致。
- 优先使用 npm scripts 和跨平台命令；除非明确指定平台，不要假设仅限 Unix shell。
- 涉及 UI、样式或交互改动时先遵循 `DESIGN_LANGUAGE.md`，不随意引入新视觉模式。
- 避免复述代码意图的冗余注释；必要的方法/函数上方可写简短说明，函数内部仅在反直觉逻辑、并发/竞态边界或兼容 workaround 处简短说明原因（why）。
- 委托 subagent 时，subagent 同样遵循本文件约束、审批边界与安全边界；简单已知文件的改动直接处理，不必形式化派发。
- 代码 Wiki 位于 `docs/wiki/README.md`（仅作导航和背景，以源码、配置和测试为准）；理解大模块或做较大变更时按需查阅，若变更影响架构、模块职责、公共入口或发布流程，同步更新对应 `docs/wiki` 文档。

## Feature 开发工作流（按需触发）

> **触发边界**：仅在推进 `feature_list.json` 功能开发或跨会话长任务时执行本节；纯问答、排查、临时小改动或独立文档调整直接处理，无需先读全部状态文件或触发归档。

- **启动恢复**：先读 `docs/wiki/README.md`、`feature_list.json`、`progress.md`、`session-handoff.md`；`docs/archive/` 默认不读，需要历史方案细节时再按月查阅。优先选依赖已满足的未完成 feature，必要时用 `bash init.sh` 做基线验证。
- **范围控制**：一次只推进当前 feature，不顺带重构无关代码；发现无关问题记入 `progress.md` 的 Notes。
- **归档规则**：`feature_list.json` 只留未完成项、`progress.md` 只留最新日期段与 Notes、`session-handoff.md` 只留最近一轮。命令 `node scripts/archive-harness.mjs`（支持 `--dry-run`，幂等，归档至 `docs/archive/`）。在 ① feature 标 done 当轮、② 提交代码前、③ 会话结束前执行。
- **会话收尾**：更新 `session-handoff.md`（当前目标、改动文件、blocker、下一步）、同步 `progress.md` 与 `feature_list.json`，并运行归档脚本。

## Definition of Done

- 相关测试与匹配的 lint/typecheck/build 通过；发布相关改动完整跑过 `npm run test`、`npm run lint`、`npm run build`。
- 关键状态与并发防回归测试到位（详细判据与历史反例见 `docs/architecture/testing-invariants.zh-CN.md`）：
  - 容量上限 / 整表覆盖 / 跨视图同步：覆盖中间态与并发写不丢失；
  - 异步请求回写状态：主动构造「先发后到」时序，防止旧响应覆盖新状态；
  - 防抖 / 延时 / 队列写出：卸载或抢占路径必须先 flush，并实测卸载 cleanup。
- `docs/wiki` 已按需同步；未触碰生成产物；处于 feature 工作流时已同步三份状态文件。
