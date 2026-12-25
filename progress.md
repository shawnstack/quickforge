# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## 对话预测恢复输入框幽灵预测与建议胶囊并行共存（2026-12-25）

- 设置模型去互斥化：将 `server/next-intents/settings.mjs` 与 `src/lib/next-intents-settings.ts` 中互斥的 `displayStyle: 'inline' | 'pills'` 拆分为两个独立开关 `inlineEnabled`（默认 `true`）与 `pillsEnabled`（默认 `true`）；历史配置里残留的 `displayStyle` 在归一化时自动恢复为双开并行；新增 `hasActiveNextIntentsCarrier`，在总开关开启但两项均关闭时跳过 `<next>` 提示词注入与 sidecar 调用（`server/next-intents/service.mjs`）。
- 交互与关闭状态解耦：`src/stores/next-intents-store.ts` 将单一 `dismissedSignatureBySession` 拆分为 `dismissedPillsSignatureBySession` 与 `dismissedInlineSignatureBySession`（新增 `dismissSessionPills`、`dismissSessionInlinePrediction`，`dismissSessionIntents` 仅在直接发送时同时收起两者）；`src/components/chat/surface/use-next-intents-surface.ts` 同时派生 `items` 与 `inlinePrediction`，关闭建议胶囊条不再影响输入框幽灵预测，按 `Esc` 隐藏或 `Tab` 采纳幽灵预测也不影响建议胶囊条。
- 设置页与文档同步：`DefaultOptionsSections.tsx`、`DefaultOptionsSettingsTab.tsx`、`useNextIntentsSettingsState.ts` 与 `src/lib/i18n.ts` 将「展示方式」下拉替换为「输入框内幽灵预测」与「输入框上方建议胶囊」两个独立开关；同步更新 `docs/wiki/src/lib/README.md` 与 `docs/wiki/src/components/README.md` 及 4 份前后端测试文件。
- 验证：定向 6 个测试文件 41/41 通过，`npx tsc -b` 通过，全部改动文件 `eslint` 通过，`npm run check:wiki:strict` 通过（bad=0）。

## Notes

- 2026-12-23 设置合批：全量测试 7934 通过、2 跳过、9 失败。`chat-performance-optimizations`、`focus-ring-invariant`（2 项）、`git-tools-pinned-summary`、`monaco-local`、`semantic-color-class-parity` 共 6 项在干净基线 `c21b0463` 上同样失败，未扩大修复范围。另有 3 项 Git 测试在全量并行时超过 15 秒，原超时配置下单独复测均通过。本次修改的 9 个测试文件 108/108 通过，Wiki 严格检查通过。

- 全量 `npm run test` 两次均为 2 个既有失败：`composer-inline-prediction.test.ts` 的 jsdom `matchMedia().addEventListener` 测试环境兼容问题，以及 `semantic-color-class-parity.test.ts` 发现并行会话已有的 `WorkspaceReaderPanel.tsx:375 text-foreground/80`；本 feature 改动相关测试均通过，未扩大范围。

