# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：消息队列单行暂停与安全恢复（2026-12-23）

- 修改 `src/components/chat` 的队列面板、DOM、wiring 和结束事件，`src/lib/message-queue*.ts`、`i18n.ts`、`src/hooks` 的后台订阅及 `runtime-notices.css`；同步 `tests/frontend/message-queue*.test.ts` 和组件、Hooks、Lib Wiki。
- 单条待发送、多条已暂停、执行出错、发送失败分开展示；旧队列不随新消息恢复。发送回执按会话和消息核对，切换时不预先移除队首。
- 51 项针对性测试、类型检查、改动文件 ESLint、Wiki 严格检查通过。本轮在 `dev` 单独提交消息队列变更，不包含其他并行工作，未更新生产包。下一步可在新版前端实测停止→另发→恢复、窄屏与插队失败重试。

