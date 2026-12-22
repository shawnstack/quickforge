# `server/utils/` — 后端工具函数

## 文件清单

| 文件 | 说明 | 行数 |
|------|------|------|
| [logger.mjs](../../../../server/utils/logger.mjs) | 日志工具（文件名的日期口径见 `server/log-file-name.mjs`） | 180 |
| [process-error-guards.mjs](../../../../server/utils/process-error-guards.mjs) | 进程级异常兜底 | 63 |
| [network.mjs](../../../../server/utils/network.mjs) | 网络工具 | 38 |
| [platform.mjs](../../../../server/utils/platform.mjs) | 平台工具 (跨平台) | 495 |
| [response.mjs](../../../../server/utils/response.mjs) | HTTP 响应工具（`sendError` 序列化 + `requestErrorLogLevel` 请求级错误分级） | 89 |
| [text-diff.mjs](../../../../server/utils/text-diff.mjs) | 文本差异对比 | 215 |
| [workspace.mjs](../../../../server/utils/workspace.mjs) | 工作区路径工具 | 298 |
| [password-auth.mjs](../../../../server/utils/password-auth.mjs) | 密码哈希和令牌生成 | 44 |
| [package-update.mjs](../../../../server/utils/package-update.mjs) | Runtime 更新检查与 npm registry 解析 | 267 |
| [command-log.mjs](../../../../server/utils/command-log.mjs) | 命令日志路径判定与只读读取（isCommandLogPath / readCommandLog，限 dataDir 下 logs/commands） | 98 |
| [process-env.mjs](../../../../server/utils/process-env.mjs) | 子进程环境变量装配（createNodeProcessEnv） | 7 |
| [process-tree.mjs](../../../../server/utils/process-tree.mjs) | 进程树信号与终止（signalProcessTree / terminateProcessTree） | 88 |
| [ripgrep.mjs](../../../../server/utils/ripgrep.mjs) | ripgrep 可执行文件解析与校验（候选路径探测、可用性验证） | 40 |
| [scheduled-tasks.mjs](../../../../server/utils/scheduled-tasks.mjs) | 定时任务纯时间算法（daily/weekly/interval/monthly/cron 下次执行时间与 cron 校验） | 179 |
| [sse-wire.mjs](../../../../server/utils/sse-wire.mjs) | SSE 出站帧形状投影（toSseWireEvent，削去 message_update 的 partial 副本） | 15 |

---

## 各工具说明

### logger.mjs — 日志工具 (180 行)

- 输出到 stderr 和文件 (`~/.quickforge/logs/server-YYYY-MM-DD.log`)
- **文件名按本地日期翻页**，与行内时间戳同口径；口径本体在 `server/log-file-name.mjs`，`bin/quickforge.mjs` 打印 / 监听日志路径时用的是同一份实现（以前 CLI 用 UTC，本地 00:00–08:00 会把用户引到服务端没在写的文件上）
- 级别: `info`, `warn`, `error`
- 支持自动日志轮转

### process-error-guards.mjs — 进程级异常兜底 (63 行)

- `createProcessErrorHandlers({ onFatalError, exitProcess, shutdownTimeoutMs })` — 返回 `{ handleUncaughtException, handleUnhandledRejection }` 纯处理器（可注入 `exitProcess` 供测试）
- `handleUncaughtException`（fatal）：记录错误（含 `.stack` 与 `fatal: 'uncaughtException'` 字段）→ best-effort 优雅关闭（`Promise.race`，`shutdownTimeoutMs` 默认 5s 上限）→ `flushLogger()` → `exitProcess(1)`；re-entrancy 守卫使 fatal 关闭期间的二次异常只补记日志并立即 flush + exit
- `handleUnhandledRejection`（非 fatal）：仅记录（Error 取 `.stack`，非 Error 经 `util.inspect` 转字符串）并继续运行——不调用 `flushLogger`（会关闭日志流）、不退出进程、不触发 `onFatalError`
- `installProcessErrorHandlers(options)` — 内部 create 后向 `process` 注册 `uncaughtException` / `unhandledRejection` 监听

### network.mjs — 网络工具 (38 行)

- `isPrivateIpv4()` — 判断是否为私有 IPv4 地址
- `isLoopbackAddress()` — 判断是否为回环地址
- `getLanIpv4Addresses()` — 获取所有 LAN IPv4 地址
- `getLanUrls()` — 生成 LAN 访问 URL

### platform.mjs — 跨平台工具 (495 行)

- `selectDirectoryDialog()` — 打开系统原生目录选择器（跨平台实现）
- `openFileWithDefaultApp()` — 使用操作系统默认程序打开本地文件（Windows 经环境变量 `QUICKFORGE_OPEN_FILE` + PowerShell `ProcessStartInfo` `UseShellExecute=$true` 避免命令行注入，macOS 用 `/usr/bin/open`，Linux 优先 `gio open`、`ENOENT` 回退 `xdg-open`）
- `openPathInFileManager()` — 在文件管理器中打开目录或定位选中具体文件（win32 优先经 Win32 `SHOpenFolderAndSelectItems` 与窗口置前在前台打开并选中，失败回退 `explorer.exe` + `windowsVerbatimArguments`；darwin `open -R`；Linux 打开父目录）；参数构造见 `createFileManagerOpenArgs()`
- `openPathInVSCode()` / `openPathInIDEA()` — 在对应编辑器中打开目录或具体文件
- `openBrowser()` — 打开浏览器
- `spawnCollect()` — 子进程执行并收集输出

### windows-file-manager.mjs — Windows 资源管理器前台打开与选中

- `openPathInWindowsFileManager()` — 通过隐藏 STA PowerShell 调用 Win32 `SHOpenFolderAndSelectItems`（或打开目录）并匹配 `Shell.Application` 窗口句柄置前激活，避免 `explorer.exe` 引号/逗号解析缺陷与后台打开问题

### response.mjs — HTTP 响应工具 (89 行)

- `sendJson()` — 发送 JSON 响应
- `sendError()` — 发送错误响应
- `readJsonBody()` — 读取并解析 JSON 请求体（带大小限制）
- `decodeSegment()` — URL 解码路径段
- `requestErrorLogLevel()` — 请求级错误该记 ERROR 还是 WARN：数字且 4xx（参数缺失 / body 太大 / JSON 坏 / 会话写租约冲突 / 找不到）判 `warn`，5xx 与拿不到 `statusCode` 的异常判 `error`（`sendError` 会把后者当 500 写出）。`server/index.mjs` 的请求级 catch 按它分流、只有 5xx 带 stack——4xx 是客户端/协议错，不该占用「服务端出事了」这个指标

### text-diff.mjs — 文本差异 (215 行)

- `createTextDiff()` — 计算两段文本的行级差异
- 基于 LCS（最长公共子序列）的自定义实现
- 大文件保护：超过 200 万 cells 时回退到全删全插
- 上下文行支持（默认 3 行）

### workspace.mjs — 工作区工具 (298 行)

- `resolveWorkspacePath()` — 将相对/绝对路径解析为工作区内绝对路径；越界抛 403 `WORKSPACE_PATH_OUTSIDE_PROJECT`
- `assertSafeWorkspacePath()` / `assertSafeWorkspacePathWithRoot()` — 路径安全断言：默认（`options.allowSensitive` 未开启）先按 `isSensitiveWorkspacePath()` 拦截，再做 realpath 与 workspace 边界检查，最后对真实目标**复查一次**敏感路径（防止普通路径经内部符号链接伪装指向敏感文件）；越界抛 403 `WORKSPACE_PATH_ESCAPE`，敏感抛 403 `WORKSPACE_SENSITIVE_PATH`（均带稳定 `errorCode`，供上层映射为业务错误码）
- `isSensitiveFilePath()` / `isSensitiveWorkspacePath()` — 敏感路径判定（前者亦供 `external-read-paths.mjs` 复用于工作区外直引文件）；路径分段先 `toLowerCase()` 归一，**大小写不敏感**匹配 `.git`、`.env*`、密钥/证书、token、credentials/secrets 等
- `createWorkspacePathValidator()` — 基于会话 workspace 上下文构造路径校验器（workspace 搜索/mention-search 遍历复用）
- `toWorkspaceRelative()` — 将绝对路径转为工作区相对路径
- `walkFiles()` — 递归遍历文件
- `directorySize()` — 递归计算目录大小（带缓存）

### password-auth.mjs — 密码工具 (44 行)

- `hashPassword()` — scrypt 密码哈希
- `verifyPassword()` — 密码验证（常量时间比较）
- `createRandomToken()` — 生成加密随机令牌
- `sha256Base64Url()` — SHA-256 哈希（Base64URL 编码）
- `safeHashEqual()` — 安全哈希比较

### package-update.mjs — 更新检查工具 (267 行)

- `getPackageInfo(projectRoot)` — 读取本地 package.json 元数据（name/version/repository 等）
- `resolveRegistry(packageName, options)` — 解析更新检查使用的 npm registry，优先级为 npm 配置子集：环境变量 `npm_config_registry` / `NPM_CONFIG_REGISTRY` > 用户级 `.npmrc`（路径取 `NPM_CONFIG_USERCONFIG` 或 `~/.npmrc`；包名带 scope 时 `@scope:registry` 覆盖通用 `registry` 键）> 默认 `https://registry.npmjs.org/`；只读取 registry 相关键，不读取也不发送 `.npmrc` 中的凭据；项目级/全局 `.npmrc` 不参与
- `fetchLatestVersion(packageName)` — 请求 `{registry}/{package}` packument 取 `dist-tags.latest`（5 秒超时）；CLI `qf check-update` 也复用此函数（bin 侧先初始化网络代理再委托，不再自带副本）
- `getUpdateCheckState(projectRoot, { force })` — npm 运行时更新检查的**非阻塞快照**（HTTP `GET /api/system/update/check` 使用）：同步返回 `{ status: 'checking' | 'ok' | 'error', ...结果, checkError?, checkedAt }`，永不等网络；结果过期（5 分钟冷却）、尚未检查或失败退避（30 秒）到期时在后台触发刷新，`force: true`（对应 `?force=1`，手动检查）跳过缓存与退避；网络失败只落在快照的 `error` 状态，不再向 HTTP 层抛出 500
- `checkForUpdates(projectRoot)` — 显式等待最新检查结果（`POST /api/system/update` 更新流程使用）：成功结果走 5 分钟冷却缓存复用并与快照状态机共享同一后台 Promise，失败直接抛出（更新流程需要如实知道失败）
- `compareVersions()` — 语义化版本比较（含 prerelease 排序）
- `installLatestVersion()` — spawn `npm install -g <pkg>@latest`（npm runtime 更新执行链使用）
