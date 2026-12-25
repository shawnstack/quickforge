# 全栈统一内嵌 CDP 浏览器架构

> 状态：已实施（Electron 桌面端、npm CLI、Web 浏览器与局域网端全栈统一）。
>
> 目标：让右侧手动打开的普通浏览器直接基于真实 Chromium + CDP 运行；用户浏览器与 Agent 浏览器各自绑定独立 BrowserSession，多个 Agent 可在同一 Chromium 进程内并行，且零额外 npm 依赖。

## 1. 为什么从桌面端 WebContentsView 升级为全栈统一

旧版将内嵌 AI 浏览器绑定在 Electron 主进程的 `WebContentsView` + `webContents.debugger` + 主进程 HTTP MCP Server 上，带来三个限制：
- npm 安装版（`qf` CLI / Web 浏览器 / 局域网端）完全无法使用；
- 右侧存在「普通手动浏览器（`<iframe>`）」和「AI 专用浏览器（`agent-browser`）」两套割裂标签；
- 原生 `WebContentsView` 浮在 DOM 之上，需要大量遮挡监听逻辑避免盖住弹窗与下拉菜单，且桌面端复用外部服务时浏览器通道会失效。

全栈统一后，整个引擎下沉至 `server/browser/`（已随 npm 包发布），前后端所有端共享同一条路径：

```
右侧唯一「浏览器」标签（WebPreviewContent.tsx）
  ├── 工作区文件预览 / 图片 ──▶ 现有 <img> / <iframe>（零改动）
  ├── 网页 URL（CDP 可用）  ──▶ LiveBrowserViewport（<canvas> + IME/粘贴代理 + 无侵入点击高亮）
  └── 降级兜底（无 Chrome） ──▶ 自动回退标准 <iframe> 预览并给出提示
        ▲  ▼  WebSocket /api/browser/stream（复用 http-access 鉴权）
QuickForge Node 服务端（server/browser/）
  ├── chromium-launcher.mjs  探测系统 Chrome/Edge/Chromium/Brave（或附着外部 CDP），懒启动 + 防节流/跨平台稳定参数 + 进程树清理
  ├── user-agent.mjs         基于真实版本将 HeadlessChrome UA 规范化为标准桌面 Chrome/Edge UA，并同步 Client Hints 与语言头
  ├── cdp-client.mjs         原生 ws JSON-RPC 1.3，30s 命令超时熔断 + 断连清理
  ├── policy.mjs             唯一网段表 + QuickForge 自端口硬阻断 + DNS Rebinding 复核 + 分源子资源拦截
  ├── page-snapshot.mjs      无障碍树压缩 + 世代 ref（e{n}@g{gen}），正确穿透 ignored 容器节点
  ├── page-actions.mjs       纯 CDP 页面动作（导航/前进/后退/刷新/停止/快照/点击/输入/按键/滚动/等待/截图/求值）
  ├── browser-runtime.mjs    单 Chromium 运行时与多 BrowserSession target/context 管理
  ├── browser-host.mjs       每个 BrowserSession 独立串行队列、Screencast 推帧（ack 背压）、视口/缩放同步、空闲回收
  └── mcp-tools.mjs          进程内 InMemoryTransport 零端口接入 MCP registry，按 `_meta.browserSessionId` 路由
```

## 2. 实时画面、交互与状态同步

- **画面流**：前端连上 `/api/browser/stream` 后自动开启 `Page.startScreencast`（默认无损 `png` + `ack` 背压控流，可通过 `QUICKFORGE_BROWSER_SCREENCAST_FORMAT=jpeg` 切换为高画质 JPEG；Chromium 启动附带 `--force-device-scale-factor=2`，Screencast 物理帧上限 `3840×2400`，确保高分屏下文字与细节清晰锐利），静止页面零带宽、变化毫秒级渲染；最后一个订阅者断开立即 `Page.stopScreencast()`。
- **高分屏对齐与缩放**：`ResizeObserver` 同步容器尺寸与 DPR，经 `Emulation.setDeviceMetricsOverride` 按逻辑 CSS 尺寸缩放，鼠标点击坐标按比例映射，消除 HiDPI 偏移。
- **中文输入法（IME）与剪贴板**：隐藏代理输入框承接 `compositionstart` / `compositionend` 与 `paste`，将组合完成的文本经 `Input.insertText` 注入页面；方向键/快捷键走 `Input.dispatchKeyEvent`。
- **AI 操作可视化**：Agent 触发 `mcp__browser__*` 工具时自动打开绑定该 Agent BrowserSession 的右侧 `browser` 标签；执行期间广播 `activeAction` 显示操作态胶囊；`click` / `type` 发出目标坐标 `highlight` 事件，在前端 `<canvas>` 上方叠放 550ms 自动消失的 `pointer-events: none` 脉冲圆环，不向目标网页注入任何脚本或 DOM。
- **地址栏中间态保护**：用户聚焦编辑地址栏时后台推送不覆写输入草稿；用户提交新 URL 后在确认到达前忽略晚到的旧状态推送，防止地址栏回跳。

## 3. 安全边界

| 面 | 策略 |
|---|---|
| QuickForge 自端口硬阻断 | `server/index.mjs` 监听后将 `boundPort`（开发态含 `vitePort`）注入 `configureBrowserHost({ blockedPorts })`；导航层与子资源层永久拒绝访问本机 QuickForge 控制面端口（含 `localhost`、`127.x`、`::1`、`::ffff:127.x`） |
| 云元数据与协议白名单 | 仅允许 `http:` / `https:`；永久阻断 `169.254.169.254`、`metadata.google.internal` 及 `file:` / `chrome:` / `javascript:` 等非 HTTP 协议 |
| DNS Rebinding 复核 | 对非本机字面量的公网域名在导航前做 DNS 解析复核，解析落到回环、私网或云元数据 IP 一律拒绝 |
| 分源网络层拦截（CDP `Fetch.enable`） | 仅针对本地/私网/重定向/file 模式挂载 `Fetch.requestPaused`（公网常规资源零拦截开销）：顶层公网页面对本机/私网的一切子资源与重定向一律 `Fetch.failRequest`；顶层本机开发页（如 `localhost:5173`）允许请求非 QuickForge 自端口的其他本机地址以支持本地联调 |
| Profile 与端口隔离 | 独立持久化用户目录 `~/.quickforge/browser-profile/`，与日常浏览器隔离；Chromium `--remote-debugging-port=0 --remote-debugging-address=127.0.0.1` 仅听回环；`/api/browser/stream` 复用 `http-access.mjs` 的 Host/Origin 与 LAN Access 鉴权 |
| 弹窗收口 | 拦截 `Page.windowOpen`，不留后台孤立 tab，合规 `http(s)` 链接直接在当前页导航打开 |

## 4. 审批粒度与内置 MCP

- 内置服务名称统一为 `browser`（工具名 `mcp__browser__*`），全端默认启用且不依赖环境变量，自动清理旧配置里残留的 `desktop-browser` 项；拒绝删除与 `upsert`（409），支持设置页启停。MCP 调用通过内部 `_meta.browserSessionId` 绑定到 `user-browser` 或 Agent 专属 BrowserSession，不改变公开工具参数 schema。
- `server/mcp/registry.mjs` 通过 `@modelcontextprotocol/sdk/inMemory.js` 的 `InMemoryTransport` 直接连接进程内 MCP Server，无需额外监听端口或传递 Bearer token，连接时不触发 Chromium 启动（首次使用再懒启动）。
- 只读工具（`snapshot` / `wait_for` / `screenshot`）声明 `annotations.readOnlyHint: true`，默认权限下免审批；写操作（`navigate` / `click` / `type` / `press_key` / `scroll`）照常审批；`evaluate` 标记 `destructiveHint: true` 始终审批。

## 5. 生命周期与自愈

- **懒启动 & 空闲回收**：仅在打开网页或 Agent 首次调用工具时启动 Chromium；各 BrowserSession 独立懒创建 target/context，空闲时只回收自己的页面，最后一个 session 释放后才关闭 Chromium；服务退出时经 `stopRuntimeServices()` 清理进程树（Windows 下含 `taskkill /t /f` 兜底）。
- **崩溃 / 断连 / 超时自愈**：CDP 命令 30s 超时抛 `CdpTimeoutError` 并主动断开；宿主捕获后整套作废销毁并自动重建重试一次；渲染进程退出或 WebSocket 断开同样整套作废，不复用僵尸会话。
- **无浏览器降级**：探测不到系统 Chrome/Edge/Chromium/Brave（且未配置 `QUICKFORGE_BROWSER_EXECUTABLE` / `QUICKFORGE_BROWSER_CDP_URL`）时，前端自动回退为标准 `<iframe>` 预览并提示原因。

## 6. 相关文件与测试

- 后端核心：`server/browser/{policy,page-snapshot,cdp-client,chromium-launcher,user-agent,input-and-viewport,page-actions,browser-runtime,browser-host,mcp-tools,index}.mjs`、`server/routes/browser.mjs`、`server/bootstrap/http-access.mjs`、`server/bootstrap/startup-services.mjs`、`server/mcp/{config,registry}.mjs`
- 前端：`src/lib/browser-stream-client.ts`、`src/components/preview/{LiveBrowserViewport,WebPreviewContent,useLiveBrowserSession,web-preview-utils}.ts(x)`、`src/hooks/useAppEventBridges.ts`、`src/components/workspace/*`
- 测试：`tests/server/browser-{policy,snapshot,cdp-client,launcher,actions,host,mcp-and-routes,wiring-contract}.test.mjs`、`tests/frontend/live-browser.test.ts`
