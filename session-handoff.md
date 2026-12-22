# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：Windows NSIS 安装提速与桌面包精简（2026-12-22）

- 改动 `desktop/installer.nsh`、`desktop/nsis-patch/apply.mjs`、`desktop/electron-builder.config.cjs`、`tests/server/desktop-main-hardening.test.mjs`、`docs/wiki/root-config.md`；清理了本机 `%LOCALAPPDATA%\Programs\QuickForge` 中 515 个陈年残留文件（`@capacitor` / 旧 `node-pty` / `resources\agent` 等）并已重新构建 `desktop-dist\QuickForge Setup 2.6.2.exe`（111.27 MB）与 `QuickForge-Portable-2.6.2.exe`（110.96 MB）。
- `npx tsc -b`、定向 16 例、改动文件 ESLint、`npm run check:wiki:strict` 均通过；未提交。因当前会话宿主为已安装的 `QuickForge.exe`（PID 28332），覆盖安装将短暂关闭并重启桌面端，待用户确认后通过脱离进程树的脚本执行静默升级与桌面快捷方式拉起验证。

