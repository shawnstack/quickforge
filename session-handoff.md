# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：修复更新请求的 Window.fetch 调用（2026-12-23）

- 在上一轮未提交的更新 UI 与状态统一基础上，`src/lib/update-runner.ts` 将默认 fetch 绑定 globalThis；`tests/frontend/update-runner.test.ts` 覆盖默认浏览器 fetch 的更新与轮询，`docs/wiki/src/lib/README.md` 同步。v2.6.1 起的共享执行器曾丢失正确的 this，v2.5.5/v2.6.0 的直接调用没有此问题。
- 浏览器本地数据复现、回归先红后绿，提交前合并验证 11 文件 99/99，定向 ESLint 和 Wiki 严格检查通过。无阻塞；与更新 UI 一起提交到 dev。未打包、发布或实际更新，已安装的旧版仍需加载修复后的前端。

