# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：上下文用量本地估算兜底（2026-12-09，两轮）

> **压缩上下文后从这里接**：用户问 Token 怎么算 → 实测发现本地估算对中文低估 50%+ → 用户拍板「CJK 0.6、估算值也触发压缩」→ 第二轮用户要求「评审当前对话的真实情况」→ 发现代码密集会话仍低估 15% → 用户拍板非 CJK 系数调 3.5。改动已提交（与「全量清除代码注释」分成两个 commit，重叠的 10 个文件随本功能走），**服务端需重启才生效**（重启由用户操作，会杀掉所有正在跑的会话）。工作区另有未跟踪的 `ReqForge/`、`data-gym-cache/`（用户本地目录，**不要**提交、不要动）和本次留下的两个临时目录 `.tmp-token-venv/`（Python 虚拟环境 + tiktoken / tokenizers + 分析脚本 + 两个词表 json，**不含对话内容**，dump 文件已删）、`.tmp-token-node/`（js-tiktoken / gpt-tokenizer 对比脚本），都是分析用的，可以删。

- 改动文件 12 个：`server/context-usage.mjs`（核心：`estimateTextTokens` CJK 0.6 + 非 CJK 3.5、`estimateMessageTokens`、`lastProviderUsageBaseline`、三态 `inputTokenSource`）、`src/components/chat/context-usage.ts`、`src/components/chat/chat-utils.ts`、`src/lib/server-agent-types.ts`、`src/lib/i18n.ts`、5 个测试、2 个 wiki。细节见 `progress.md` 最新一段。
- 真实会话实测（560 条、475k 字符、CJK 8%，对照 glm 回报 168,610）：chars/4 −23.4%，CJK 0.6 + 4 字符 −14.9%，**现在 CJK 0.6 + 3.5 字符 −6.2%**。
- 验证（全绿）：vitest 6 个相关文件 95 条；`npx eslint` 改动文件；`npx tsc -b`。变异检查通过（估算换回 chars/4 → 5 条红；系数改回 4 → 系数约束条红）。
- `feature_list.json` 里 `context-usage-cjk-estimate-fallback` 已标 done 并归档（`docs/archive/features/2026-12.json`）；本轮系数调整不单独开 feature，归在同一条下。
- blocker：无。

### 下一步

1. **重启 QuickForge** 让服务端改动生效（会杀掉所有正在跑的会话，包括我；用户手动操作）。不重启的话自动压缩仍走旧 chars/4。
2. 可选跟进（不在本 feature 内）：① provider usage 缺 `totalTokens` 与 `cacheRead` 时的基线低估风险（Notes ③）；② `ChatPanelHost` 的上下文用量圆环仍是渲染期同步读模块缓存，改设置后要面板重建才生效。
3. 窗口层五步（`docs/design/chat-window-redesign-plan.md`）仍是最前的 pending feature，顺序不变。

