# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：对话预测恢复输入框幽灵预测与建议胶囊并行共存（2026-12-25）

- 当前分支：`dev`（与同日 SSH 远程执行收口优化、Agent Profile 表单校验与能力策略修复合批提交并推送至 `origin/dev`，未纳入本地未跟踪截图 `windows-titlebar-comparison.png`）。
- 目标与改动：
  - 将前后端 `next-intent-settings` 的互斥 `displayStyle` 拆分为独立的 `inlineEnabled` / `pillsEnabled`（默认双开，旧配置自动恢复并行），双关时服务端 `hasActiveNextIntentsCarrier` 跳过提示词注入和 sidecar 请求：`server/next-intents/settings.mjs`、`server/next-intents/service.mjs`、`src/lib/next-intents-settings.ts`；
  - 拆分前端 store 与 surface 派生/关闭状态，让输入框幽灵预测与上方 3 条建议胶囊并行展示、独立收起互不干扰：`src/stores/next-intents-store.ts`、`src/components/chat/surface/use-next-intents-surface.ts`；
  - 设置页「通用 → 交互」改为两个独立开关并更新中英文文案：`src/components/settings/tabs/default-options/useNextIntentsSettingsState.ts`、`src/components/settings/tabs/default-options/DefaultOptionsSections.tsx`、`src/components/settings/tabs/DefaultOptionsSettingsTab.tsx`、`src/lib/i18n.ts`；
  - 同步测试与 Wiki：`tests/server/next-intents.test.mjs`、`tests/server/next-intents.inline-prediction.test.mjs`、`tests/frontend/next-intents.test.ts`、`tests/frontend/next-intents-surface-and-settings.test.ts`、`docs/wiki/src/lib/README.md`、`docs/wiki/src/components/README.md`。
- 验证：定向 6 个测试文件 41/41 通过、`npx tsc -b` 通过、改动文件 `eslint` 通过、`npm run check:wiki:strict` 通过（bad=0）。
- 下一步：用户验收输入框内幽灵预测与输入框上方 3 条建议胶囊并行展示及独立开关/收起体验。

