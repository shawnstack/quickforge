# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：工具行悬停浮层替换原生 title（2026-12-18）

> **从这里接**：对话记录里 hover 命令行停 400ms 后弹出的那个系统灰框，已换成跟应用同主题的自定义浮层（完整命令可选中可复制、有 cwd / 退出码 / 耗时 / 查看完整日志）。已提交 `699fce5e` 并合入 `dev`（merge commit 解决了 `progress.md` / `session-handoff.md` 两个状态文件冲突，源码零冲突）。用户尚未在真实界面上看过效果。

- **改动**：新增 `src/lib/tool-renderers/shared/command-summary.tsx`、`tests/frontend/command-summary-popover.test.ts`、`docs/design/command-hover-popover-proposal.html`（设计稿）；改 `src/lib/tool-renderers/local-workspace-tool-renderer.tsx`（替换原生 title）、`src/styles/chat/tool-summary.css`（+`.quickforge-command-popover*`）、`src/lib/i18n.ts`（+3 key 中英）、`tests/frontend/local-tool-running-sweep.test.ts`（两条旧断言改为新接线）。
- **验证**：5 个相关测试文件 76 例全绿、改动文件 eslint 0 问题、`tsc -b` 通过。合并后未重跑（源码零冲突，只有状态文件手工合并）。
- **下一步**：① 用户在真实对话里 hover 看 400ms 延迟、行底下方位置、暗色效果是否满意，不满意说哪里调；② 可选第二波：MCP / 默认 / subagent 渲染器里其它 `title=` 处（`subagent-tool-renderer.tsx:65`、`workflow-tool-renderer.tsx:52`、`file-summary.tsx` 路径）对齐同一浮层；③ `docs/wiki/src/lib/README.md` 若列了 `tool-renderers/shared/` 文件清单可补一行；④ 本机 `dev` 分支已含本次合并，**尚未推送**（本机到 github.com 443 连不上），网络恢复后 `git push origin dev`。
- **blocker**：无（推送需等网络）。

## 上一轮遗留（v2.6.2 发版，详见 `progress.md` 与 `docs/archive/handoffs/2026-12.md`）

- **npm 未发布**：v2.6.2 离线包已出（`package-offline/shawnstack-quickforge-2.6.2.tgz`），本机 `npm whoami` 未登录；用户 `npm login` 后 `cd package-offline && npm publish --access public`，再 `npm view @shawnstack/quickforge version` 核对。
- **GitHub Actions**：Desktop Build run 50252546787 的 Windows job 交接时仍在构建（Linux / macOS 已 success）；master `CI` run 50252556574 在 `npm run test` 步红，**既有问题**（本地 Windows 全量绿，需 Linux 日志定位：`gh run view 50252556574 --log-failed`）。
- **`check:wiki` 12 处既有 DRIFT**（SSH 系列提交改了源文件行数而 wiki 没跟上），记在 `progress.md` Notes，未处理。
