# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：对话预测开关搜索（2026-12-23）

- 改动 `src/lib/i18n.ts`、`src/lib/settings-tab-definitions.ts`、`tests/frontend/settings-workspace-react.test.ts` 和组件 Wiki。保留原开关与配置，中文名改为「对话预测」，新旧名称均能搜到「通用」。
- 相关测试 80/80、ESLint 和 Wiki 严格检查通过。加载新版前端后可在「通用 → 交互」核对。
- 本次与 SSH 入口默认关闭、按轮次交接默认开启（20/40 轮）、上下文用量默认显示合并提交至 `dev`，包含前后端设置、测试和 Wiki。未打包，未重启；运行中的实例需加载新版前端并重启服务端。`windows-titlebar-comparison.png` 仅供本地对比，不纳入提交。

