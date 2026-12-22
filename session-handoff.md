# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：全栈统一实时 CDP 浏览器（2026-12-22）

- **目标**：让右侧手动打开的普通浏览器在 Electron 桌面端、npm CLI 与 Web/局域网端全栈统一走 CDP，支持实时显示页面变化、AI 操作反馈与用户键鼠/中文 IME 交互。
- **改动文件**：
  - 新增后端：`server/browser/{policy,page-snapshot,cdp-client,chromium-launcher,user-agent,input-and-viewport,page-actions,browser-host,mcp-tools,index}.mjs`、`server/routes/browser.mjs`
  - 修改后端：`server/mcp/{config,registry}.mjs`、`server/bootstrap/{http-access,startup-services}.mjs`、`server/index.mjs`
  - 新增前端：`src/lib/browser-stream-client.ts`、`src/components/preview/{LiveBrowserViewport.tsx,useLiveBrowserSession.ts,web-preview-utils.ts}`
  - 修改前端：`src/components/preview/WebPreviewContent.tsx`、`src/hooks/useAppEventBridges.ts`、`src/components/workspace/{WorkspaceInspector.tsx,useInspectorTabs.ts,workspace-inspector-tabs.ts,workspace-panel-tabs.ts,workspace-inspector-request.ts,workspace-types.ts}`、`src/lib/i18n.ts`
  - 清理旧桌面专属代码：删除 `desktop/browser/`、`src/components/browser/AgentBrowserPanel.tsx`、`src/lib/desktop-browser-bridge.ts` 及 13 份旧 `desktop-browser`/`agent-browser` 测试；精简 `desktop/electron-main.mjs`、`desktop/electron-preload.cjs`
  - 测试与文档：新增 `tests/server/browser-{policy,snapshot,cdp-client,launcher,actions,host,mcp-and-routes,wiring-contract}.test.mjs`、`tests/frontend/live-browser.test.ts`；更新 `tests/server/{desktop-main-hardening,mcp-config}.test.mjs`、`docs/architecture/desktop-agent-browser.zh-CN.md`、`docs/wiki/{README.md,server/README.md,src/lib/README.md,src/hooks/README.md,src/components/README.md}`
- **验证**：浏览器相关 9 份测试 34 条用例（含启动参数 `--force-device-scale-factor`、UA/Client Hints、无损 PNG Screencast 与 `3840×2400` 上限、前端帧格式透传）全绿、`npx tsc -b` 通过、改动文件 `npx eslint` 零错误、`npm run check:wiki:strict`（`bad=0, unresolved=0`）通过、本机真实 Chrome 端到端实测 `900×1000 @ DPR=2` 输出 `1800×2000` 无损 PNG、`800×600 @ DPR=1.5` 输出 `1200×900` 无损 PNG。
- **合批范围**：按用户确认直接在 `dev` 提交本轮浏览器、PPTX 预览与产物卡、Markdown 公式及流式分块改动，连同已有附件提交 `494e7949` 推送到 `origin/dev`，不纳入 `windows-titlebar-comparison.png`。
- **下一步**：服务端代码改动需重启 QuickForge 服务并重新打开浏览器页面后生效（旧的 headless Chrome 进程释放后新实例才会带 `--force-device-scale-factor=2` 启动）。

