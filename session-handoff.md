# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：桌面端零拷贝路径直引与会话外部只读白名单（2026-12-22）

- **目标**：放开桌面端本机非图片附件的类型与体积限制，统一选文件/拖拽/粘贴为「安全光栅图走多模态 + 非图片（含 SVG）零拷贝路径直引」，并在服务端建立会话级外部文件只读授权与 `read_file` 放行边界。
- **改动文件**：
  - 前端：`src/lib/desktop-file-bridge.ts`、`src/components/chat/surface/MessageEditor.tsx`、`src/components/chat/surface/message-editor-helpers.ts`、`src/components/chat/surface/attachment-loader.ts`、`src/components/chat/surface/ChatComposerControls.tsx`、`src/components/chat/surface/ChatSurface.tsx`、`src/components/chat/surface/chat-surface-agent.ts`、`src/components/chat/surface/chat-surface-types.ts`、`src/components/chat/panel-host/surface-props.ts`
  - 服务端：`server/external-read-paths.mjs`（新增）、`server/utils/workspace.mjs`、`server/tools/file-search.mjs`、`server/tools/definitions.mjs`、`server/agent-tool-assembly.mjs`、`server/agent-run-orchestration.mjs`、`server/agent-persistence.mjs`、`server/agent-compaction.mjs`、`server/routes/agent/session-routes.mjs`、`server/session-lifecycle/runtime-init.mjs`、`server/session-lifecycle/storage-sync.mjs`
  - 测试与文档：`tests/server/external-read-paths.test.mjs`（新增）、`tests/server/routes/agent.test.mjs`、`tests/frontend/desktop-file-bridge.test.ts`、`tests/frontend/message-editor-paste.test.ts`、`docs/wiki/server/README.md`、`docs/wiki/server/tools/README.md`、`docs/wiki/server/utils/README.md`、`docs/wiki/src/components/README.md`
- **验证**：全量测试 `npm run test -- --maxWorkers=4` 全绿（805 文件、7971 通过、2 跳过）；`npm run check:wiki:strict`（`bad=0, unresolved=0`）、`npx tsc -b` 与全量 `npm run lint`（pre-commit hook）全通过。
- **未完成 / 下一步**：已提交至本地 `dev` 分支（尚未推送远端）；如需连同 Web/移动端非图片文件改为流式落盘上传，可作为下一项演进继续推进；工作区仍保留历史 `windows-titlebar-comparison.png` 与 `v2.7.0` 发布待手动 `npm publish` 事项。

