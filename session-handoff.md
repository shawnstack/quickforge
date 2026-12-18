# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：对话内项目外本机文件路径放开打开（2026-12-18）

> **从这里接**：对话里点击项目外的本机绝对路径（如桌面 `.xlsx` / `.pdf` / `.docx` 或目录），以及无选中项目的全局对话里的本机绝对路径，不再报 `Path is outside the selected project`，改由本机系统默认程序或文件管理器打开。工作区读 / 写 / 预览沙箱、敏感路径拦截、远程客户端 403 与「可执行 / 脚本不直接运行」的边界都没动。已按用户指示提交 Git（分支 `dev`，是否已推送以 `git status` 为准）。

- **改动**：`server/utils/workspace.mjs`、`server/utils/platform.mjs`、`server/routes/filesystem.mjs`、`server/index.mjs`、`src/components/workspace/workspace-api.ts`、`src/hooks/useChatFileOpener.ts`；测试：`tests/server/utils/platform.test.mjs`、`tests/server/routes/filesystem.test.mjs`、`tests/server/routes/workspace-resolve-path.test.mjs`、`tests/frontend/use-chat-file-opener.test.ts`；Wiki：`docs/wiki/server/routes/README.md`、`docs/wiki/server/utils/README.md`、`docs/wiki/src/hooks/README.md`。
- **验证**：定向 7 个测试文件 121 例全绿、`npx tsc -b` 通过、全量 `npm run lint` exit 0；提交前全量 `npm run test` 776 文件 775 通过 / 2 跳过 / 1 失败，唯一失败为既有红 `tests/server/ssh-remote-e2e.test.mjs:482`（干净 HEAD 同样失败，归 SSH 线，见 `progress.md` Notes）。
- **下一步**：用户实测点击桌面 `.xlsx` 等项目外文件；在跑安装版 / 生产构建时需重新构建并重启后才生效。两处可选跟进（未做，不影响功能）：① `useChatFileOpener` 调 `resolveWorkspacePath` 仍未传 `worktreePath`，worktree 会话里点 worktree 目录内的绝对路径会先 403 再回退本机打开（结果可用，只是多一次请求）；② `POST /api/agents/:sessionId/open-text-attachment` 至今未校验 `isLocalRequest`（本次新端点已校验），属既有差异。
- **blocker**：无。

