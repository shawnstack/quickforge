# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：记忆提示词补「开工前看」+ 经验库使用统计（2026-12-02）

- 当前目标（已完成）：①开启工作记忆时提示词要能看出「干活前可以看、干完可以写」，经验库也要在动手前去看；②调用经验库时记录调用时间，据此反馈「这条经验是否需要改进」。
- ①：`<working_memory>` 用 `look before you start, write when you stop` 点出两个时机 + 开工前 `list_memory_notes` 的动作；`<experiences>` 用 `Before you start something that looks like you may have solved it before…` + 同样的抑制条件（都对不上就别翻）。
- ②：新表 `experience_reads`（migration 到 schema 22），`read_memory_note`（scope `experience`）读成功后单行 upsert（`read_count + 1`、`last_read_at = MAX`），整理员传 `{ countUsage: false }` 不计；`GET /api/dreaming/experiences` 每条带 `readCount` / `lastReadAt`，设置页经验列表显示「用过 N 次 · 上次 X」或「还没被打开过」。**不做**按次数自动判定该改进（读 0 次可能是没再遇到，现有准则 `unused ≠ wrong` 不变）。
- 改动文件：`server/system-prompt.mjs`、`server/sqlite/migrations.mjs`、`server/sqlite/experience-usage-repository.mjs`（新）、`server/tools/memory-notes.mjs`、`server/dreaming/curator.mjs`、`server/routes/dreaming.mjs`、`src/components/dreaming/DreamingSettingsTab.tsx`、`src/components/dreaming/dreaming-data.ts`、`src/lib/i18n.ts`、`tests/server/system-prompt.test.mjs`、`tests/server/memory-notes.test.mjs`、`tests/server/experience-usage-repository.test.mjs`（新）、`tests/server/routes/dreaming.test.mjs`、`tests/server/sqlite-storage-foundation.test.mjs`、`tests/server/sqlite-legacy-upgrade.test.mjs`、`tests/frontend/dreaming-experiences-pager.test.ts`、`docs/wiki/README.md`、`docs/wiki/server/README.md`、`docs/wiki/server/routes/README.md`、`docs/wiki/server/tools/README.md`、`docs/wiki/src/components/README.md`、`docs/wiki/src/lib/README.md`、`docs/architecture/memory-system.zh-CN.md`、`progress.md`、本文件。已提交并推送（`bba72976`）。
- 验证：定向 10 个文件 128 例全过；`npx tsc -b` 通过；改动文件 eslint 0；`check:wiki` bad=19；全量 `npm run test` 32 红 / 6773 绿 / 2 跳过（红与上一轮基线同名同数，全是既有未落地线；新增 12 例全绿）。三条「删掉就红」实测过（工作记忆 timing 句、经验库触发句、`recordRead` 调用）。
- 下一步：`npm run dev` → 设置·记忆里开启工作记忆 → 发一条新消息（`refreshSessionRuntime()` 在轮界对账重建提示词）→ 用 quickforge-api 的 `prompt` 命令确认两个块都在；再让模型读一条经验，打开设置·记忆整理的经验列表确认那条显示「用过 1 次 · 上次 …」。
- 可选项（未做）：99 天没被打开的弱标记；历史调用回填（库里约 378 条痕迹，参数结构不稳，建议做成一次性脚本而不是 migration）。
- blocker：无。



