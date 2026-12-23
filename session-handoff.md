# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：工作记忆和梦境记忆默认开启（2026-12-23）

- `server/working-memory.mjs` 和 `server/dreaming/settings.mjs` 缺省开启、尊重显式关闭。用户确认保留梦境记忆每日 03:00 与敏感内容设置，整理会消耗模型 token。
- 更新设置注册表、设置外壳、两个记忆设置页、dreaming.css、中英文文案、回归测试与 Wiki；移除 Beta，搜索「经验记忆」可定位梦境记忆。
- 20 个测试文件 183/183 通过，改动文件 ESLint、Wiki 严格检查通过。无阻塞；本次提交到 `dev`，未打包、未重启。要在现有实例查看，需加载新版前端并重启服务端。

