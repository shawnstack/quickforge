# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：后台命令回调消息在对话里显示（2026-12-01）

- 当前目标（已完成）：让 `run_in_background` 的命令退出时服务端回调的那条 `<task-notification>` 消息在对话流里可见。
- 做法：新增 `surface/BackgroundCommandNotice.tsx` + `surface/background-command-notice.ts`，`MessageList` 分派渲染，`isRenderableMessage` 不再排除它；i18n 5 个状态键。详见 `progress.md` 同日段落。
- 改动文件：`src/components/chat/surface/BackgroundCommandNotice.tsx`（新）、`src/components/chat/surface/background-command-notice.ts`（新）、`src/components/chat/surface/MessageList.tsx`、`src/components/chat/surface/content-parts.ts`、`src/lib/i18n.ts`、`tests/frontend/background-command-notice.test.ts`（新）、`docs/wiki/src/components/README.md`、`docs/wiki/src/lib/README.md`、`progress.md`、本文件。均**未提交**。
- 追加（用户报边界问题，已修）：这一行原本刻意不带 `.qf-user-message`，导致过程折叠把回调之后的 assistant 输出并进上一轮。现在它是真正的消息行（带 `.qf-user-message` + `data-message-index`），动作由 `message-actions` 按标记提前返回；`lastUserDisplayIndex` 也跳过它。改动文件追加 `src/components/chat/panel-decoration/message-actions.ts`、`tests/frontend/message-actions.test.ts`、`tests/frontend/process-folding-final-reply.test.ts`。
- 验证：新增 9 例 + 相关 18 个前端文件 269 例全过；`tsc -b` 通过（24s）；改动文件 eslint 通过；全量测试 32 红 / 6761 绿，红均为既有未落地线（清单见 progress.md）。
- 下一步：`npm run dev` + `Ctrl+Shift+R`，让模型跑一个 `run_in_background` 的命令，确认对话里出现「后台命令已完成 · 命令 · 退出码 · 耗时」一行，展开能看到服务端原文。若想调整这一行的文案/密度，只动 `BackgroundCommandNotice.tsx` 与那 5 个 i18n 键。
- 可选项（未做，等用户决定）：后台命令完成时的 toast + 系统通知（监听已有但前端无人消费的 `task-notification` SSE 帧），覆盖「用户已切到别的会话/项目」的场景。
- blocker：无。工作区另有上一轮遗留的未提交改动（`ConversationTraceView.tsx`、`windowed-messages.ts` 与相关 docs），本轮未触碰。

