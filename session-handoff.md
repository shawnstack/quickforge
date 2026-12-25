# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：Bot 运行详情侧栏与禁用 Todo/Goal（2026-12-24）

- 已完成：Bot 运行时置顶摘要提供「查看执行详情」，打开当前轮右侧 `bot-process` Inspector；聊天底部原有「查看过程」入口保持可用。
- 已完成：Bot 能力表关闭 Goal；Bot 服务端工具装配、执行前门禁、slash command、Goal 可用性与系统提示词统一禁止 Todo/Goal；普通会话不受影响。
- 已更新：`docs/wiki/server/bots.md`、`docs/architecture/single-bot-workspace-ui.zh-CN.md`、前端/服务端回归测试及 Wiki 行数声明；`feature_list.json` 已将 feature 标为 done。
- 验证：定向测试 83/83 通过，`npx tsc -b`、改动文件 ESLint、`npm run build`、`npm run check:wiki:strict`、`git diff --check` 通过。构建仅有既有 chunk size / ineffective dynamic import warning。
- 注意：工作区还存在其它并行会话的未提交移动端/Workspace 文件改动，本轮未处理、未提交、未回滚。
- 下一步：如需继续，做真实 Bot 运行中的手工 UI 验收，重点确认置顶摘要点击后当前轮 anchor 与右侧详情同步；不要将其它并行改动混入本 feature。
