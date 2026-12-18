# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：工具行悬停浮层替换原生 title（2026-12-18）

> **从这里接**：对话记录里 hover 命令行停 400ms 后弹出的那个系统灰框，已换成跟应用同主题的自定义浮层（完整命令可选中可复制、有 cwd / 退出码 / 耗时 / 查看完整日志）。已验证未提交（分支 `qf/wt-oyg8f-09ef`，worktree 内）。用户尚未在真实界面上看过效果，下一步等反馈。

- **改动**：新增 `src/lib/tool-renderers/shared/command-summary.tsx`、`tests/frontend/command-summary-popover.test.ts`、`docs/design/command-hover-popover-proposal.html`（设计稿）；改 `src/lib/tool-renderers/local-workspace-tool-renderer.tsx`（替换原生 title）、`src/styles/chat/tool-summary.css`（+`.quickforge-command-popover*`）、`src/lib/i18n.ts`（+3 key 中英）、`tests/frontend/local-tool-running-sweep.test.ts`（两条旧断言改为新接线）。
- **验证**：5 个相关测试文件 76 例全绿、改动文件 eslint 0 问题、`tsc -b` 通过。未跑全量。
- **下一步**：① 用户在真实对话里 hover 看 400ms 延迟、行底下方位置、暗色效果是否满意；② 若满意，按用户指示提交；③ 可选第二波：MCP / 默认 / subagent 渲染器里其它 `title=` 处（`subagent-tool-renderer.tsx:65`、`workflow-tool-renderer.tsx:52`、`file-summary.tsx` 路径）对齐同一浮层；④ `docs/wiki/src/lib/README.md` 若列了 `tool-renderers/shared/` 文件清单可补一行。
- **blocker**：无。worktree 已 `npm ci`（`node_modules` 已就绪）。

