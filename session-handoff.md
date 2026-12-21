# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：Bot 自省自动整理、对话内展示（2026-12-21）

- 新增 server/bot-reflection-timeline.mjs、聊天 surface 下自省行和事件订阅，调整 Bot 自省运行、报告、配置、路由、设置、全局 SSE、AppMain、ChatSurface、MessageList、样式、双语和测试。详见 docs/wiki/server/bots.md §4.4，原型 docs/design/bot-reflection-live.html。
- 不再等待人工确认。新建或无模式默认 safe；已保存 review 为只记报告；未代用户开启定时。聊天只展现可核验的阶段与统计、按需重复项相对路径和行号；不回传记忆正文。未补造早期报告的阶段或时间线。
- 相关 56 文件 668 例通过；新增分页并发覆盖后重跑服务端生命周期 11 例通过。相关 ESLint、Wiki 严格校验、git diff --check 通过。未提交，未重启或进行真实模型试跑。下一步加载新版前后端后，按用户意愿在真实 Bot 对话里验证一次。

