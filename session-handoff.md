# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：Git Worktree 统一设置页与全局/项目级配置（2026-12-17）

- **当前目标**：在设置页新增「Git Worktree」独立 Tab，统一提供全局默认（总开关、新会话默认模式、Subagent 隔离、托管根目录、分支前缀、合流/清理策略）与项目级覆盖（默认模式、基准分支、复制忽略文件、初始化命令、Prune 维护），并打通前后端全链路生效点。
- **主要改动**：
  - 后端：`server/worktree-settings.mjs`、`server/worktree-helpers.mjs`、`server/worktree-service.mjs`、`server/session-lifecycle/runtime-init.mjs`、`server/agent-subagent-runner.mjs`、`server/agent-tool-assembly.mjs`、`server/routes/workspace-git-routes.mjs`、`server/routes/workspace-worktree-routes.mjs`、`server/routes/project.mjs`。
  - 前端：`src/lib/worktree-settings.ts`、`src/lib/worktree-types.ts`、`src/lib/types.ts`、`src/lib/i18n.ts`、`src/lib/settings-tab-definitions.ts`、`src/lib/react-settings-tabs.tsx`、`src/components/settings/SettingsWorkspacePage.tsx`、`src/components/settings/tabs/WorktreeSettingsTab.tsx`、`src/components/settings/tabs/worktree/*`、`src/components/chat/NewChatProjectPicker.tsx`、`src/components/chat/NewChatProjectWorktreeControl.tsx`、`src/components/git/GitBranchMenu.tsx`、`src/components/git/GitWorktreeDialog.tsx`、`src/components/app/AppDialogs.tsx`、`src/components/app/useAppWorkspaceServices.ts`、`src/components/workspace/workspace-{api,types}.ts`、`src/hooks/useAppBootstrap.ts`。
  - 测试与文档：`tests/server/worktree-settings.test.mjs`、`tests/frontend/worktree-settings-tab.test.ts`、`tests/frontend/settings-workspace-react.test.ts`、`docs/wiki/*`。
- **验证**：`npx tsc -b`、`npm run lint`、`npm run build` 与全量 `npm run test`（749/749 测试文件，7379 passed / 1 skipped）全部通过。
- **未提交事项**：无（本次改动提交于 `worktree-1` 分支，尚未合流至 `dev` 或推送远端）。

