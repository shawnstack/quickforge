# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：QuickForge v2.7.1 发布（2026-12-23）

- 在 `dev` 的 `e9725657` 基础上包含双架构 Linux PTY、工作流、许可与文档，更新包版本、README 和 CHANGELOG，修复前端语义色与过时测试。截图不纳入发布。
- 全量测试 7957 通过、2 跳过。`npm whoami` 返回 401，npm 由用户重新登录后手动发布；旧版 npm 用户如遇浏览器更新报错，应在 npm 发布后手动安装 2.7.1 并重启。

- lint、build、锁文件、版本和 Wiki 检查通过。已核对 `package-dist` / `package-offline` 两份 `shawnstack-quickforge-2.7.1.tgz` 内的 Linux 预编译与许可；推送 `v2.7.1` 后跟踪 Desktop Build 三平台安装步骤和 Linux AppImage 验收。

