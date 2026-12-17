# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：SSH 远端运行时兼容老系统 + 色类白名单补登记（2026-12-17）

> **从这里接**：已解决 CentOS 7（glibc 2.17）且禁止 SSH 端口转发的服务器无法自动部署远端运行时的问题，并修复合流 `origin/dev` 带入的色类白名单测试回归。两个改动已拆为独立提交。

- **改动**：SSH 功能 11 个文件（`server/ssh/runtime-bootstrap.mjs` 重构 + 新增 `ssh-exec.mjs` / `shell-quote.mjs` / `runtime-downloader.mjs` / `daemon-stream-bridge.mjs`；`remote-daemon/exec-handlers.mjs`、`workspace-backend/remote-ssh-backend.mjs` 补 PATH 注入；`tests/server/ssh-core-units.test.mjs` +8 例；`docs/architecture/ssh-remote-execution.zh-CN.md`、`docs/wiki/server/README.md` 同步）+ `tests/frontend/semantic-color-class-parity.test.ts` 白名单 78 → 87。
- **验证**：全量 `npm run test` 770/770 文件、7500 通过 / 2 skipped；`npm run lint` 0 错误（2 条既有 warning 在 `host-store.mjs` / `secret-store.mjs`，本轮未动）；改动文件 eslint 零问题。
- **下一步**：该主机无 git/rg/python3（终端退回普通 SSH shell、搜索走慢速遍历）未处理；此前暂缓的中旬审计批次 7（D-21 至 D-25）仍需用户确认解除暂缓后方可执行。
- **blocker**：无。

