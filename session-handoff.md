# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：SSH 功能总开关与对话顶栏按需隐藏（2026-12-18）

> **从这里接**：已在「设置 → SSH 远程主机」顶部新增 SSH 功能总开关，关闭后对话顶栏（本地会话）与项目目录选择器中的 SSH 入口即时隐藏（无需刷新），同时保留已有主机配置及存量远程项目/会话的状态胶囊与切回本地能力。已提交 Git（未 push）。

- **改动**：新增 `src/lib/ssh-settings.ts`、`src/components/settings/tabs/ssh/useSshEnabledSetting.ts`、`tests/frontend/ssh-settings.test.ts`；修改 `src/hooks/useAppBootstrap.ts`、`src/components/settings/tabs/SshHostsSettingsTab.tsx`、`src/components/ssh/SessionSshTargetBadge.tsx`、`src/components/project-directory-picker.tsx`、`src/components/app/AppDialogs.tsx`、`src/lib/i18n.ts`、`src/lib/settings-tab-definitions.ts`；同步 `docs/wiki/src/{README.md,lib/README.md,hooks/README.md,components/README.md}`。
- **验证**：12 个相关前端测试文件 68 例全绿（含广播与先发后到竞态变异自检）、`npx tsc -b` 通过、改动文件 `npx eslint` 0 问题、`npm run check:wiki` 改动文件零 DRIFT。
- **下一步**：已按用户指示提交（`feat(ssh-settings)`，分支 `dev`，未 push）；若后续需要进一步让服务端接口拒绝新建远程目标，可按需在 `server/routes/ssh.mjs` 补读 `ssh-settings`。
- **blocker**：无。

