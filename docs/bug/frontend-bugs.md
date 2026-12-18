# 前端 Bug 列表 (src/)

审查日期：2026-05-29  
处理分支：`fix/triage-docs-bugs`

本文件仅保留源码核对后仍需要修复或后续专项确认的问题；误判、过时记录、产品设计选择和纯最佳实践项已删除。

## 已在本分支修复

| # | 文件 | 处理 |
|---|------|------|
| F-01 | `src/lib/server-agent.ts`, `src/lib/shared-server-agent.ts` | 核对后当前代码已在 SSE/state 同步时设置 syncing flag；无需额外修改，原问题已不存在 |
| F-02 | `src/lib/deferred-session-agent.ts` | `DeferredSessionAgent.dispose()` 后清理异步创建完成的 real agent |
| F-03 | `src/lib/patch-thinking-selector.ts` | 文件已随 Lit UI 移除而删除，本条目失效（保留仅作历史记录） |
| F-07 | `src/components/terminal/TerminalDock.tsx` | 初始终端 session 异步创建完成后若组件已卸载，立即请求删除服务端 session |
| F-08 | `src/components/chat/panel-host/use-composer-drafts.ts`, `src/components/chat/panel-decoration/drafts.ts` | 草稿恢复改造：`scheduleComposerDraftRestore` 改为返回 `{ cancel }`（清理 rAF 与 5 个 timeout，已应用后自行停止），句柄存进 `restoredDraftRestoreRef`；重排/重放前先 `cancelRestoredDraftRestore()`，组件卸载的 effect cleanup 调 `cancelPendingDraftSave()` + `cancelRestoredDraftRestore()` |
| F-09 | `src/lib/server-agent.ts` | SSE reconnect timer 执行时再次检查是否仍有 handler |
| F-10 | `src/hooks/useCrossTabSync.ts` | BroadcastChannel 不可用或构造失败时优雅降级，保留 visibility refresh |
| F-11 | `src/components/ui/toast.tsx` | 追踪并清理 toast 自动关闭的二级 timer |
| F-13 | `src/components/chat/panel-decoration.ts` | readOnly 检查提前，避免给即将移除的 composer 注册 handler |
| F-14 | `src/lib/share-client.ts` | 分享密码生成优先使用 `crypto.getRandomValues`，仅在不可用时回退 `Math.random` |
| F-06 | `src/components/share/SharedConversationPage.tsx`, `src/components/settings/SettingsWorkspacePage.tsx`, `src/components/sidebar/chat-sidebar/SidebarSessionRow.tsx`, `src/hooks/useAppTerminal.ts` | 剩余硬编码中文全部改走 i18n：分享页 11 处（默认标题、局域网标题、密码说明、解锁按钮、徽标与状态、只读布局提示、复制按钮文案与 aria-label / title；密码 placeholder 复用 `sharePasswordTitle`，只读复制链接复用 `copyShareLink`）新增 12 个键；设置页「返回工作区 / 返回设置 / 返回顶部」（`backToWorkspace` / `backToSettings` / `backToTop`）；侧栏会话行运行中 / 未读 `aria-label`（`sessionRunning` / `sessionUnread`）；终端远程客户端拒绝提示（`terminalRemoteClientUnavailable`）。测试断言渲染结果随语言切换、且四个文件注释外无中文字面量 |
| F-18 | `src/hooks/useSentinel.ts` | 哨兵节点改由 `useState` 持有、把 setter 当 callback ref 返回（原来只建一次 IntersectionObserver，节点被替换后观察的还是旧节点）。节点变化即重建观察者并 disconnect 旧的；首次渲染时哨兵尚未挂上、随后才出现也能被观察；`onIntersect` 经 `callbackRef` 取最新值；`enabled` 翻转与卸载同样断开。回归见 `tests/frontend/use-sentinel.test.ts`（节点替换后重新观察新节点 / 延迟挂载 / 交叉时用最新回调 / `enabled` 翻转与卸载断开 / 最近可滚动祖先作 root） |

## 保留：后续专项确认 / 修复

当前无条目（原 F-18 已修复，见上表）。
