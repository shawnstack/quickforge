# SSH 远程执行架构设计（对齐业界 Remote-SSH Daemon 标准）

> 状态：已落地（M0–M4 全量实现并通过真实 `ssh2.Server` + `qf-remote` 端到端集成测试）
> 关联范围：`server/remote-daemon/`、`server/ssh/`、`server/workspace-backend/`、`server/tools/`、`server/routes/`、`desktop/`、`src/`

---

## 1. 目标与核心原则

将 QuickForge 的执行面透明扩展到任意可通过 SSH 访问的远端 Linux/macOS 机器，架构对齐 **VS Code Remote-SSH / Cursor / Zed**：

- **控制面留在本地**：LLM 请求与 API Key、SQLite 会话历史、全局记忆/工作记忆/经验库、工具审批与 UI 全部驻留本地 QuickForge，不向远端机泄露模型凭证或对话历史。
- **执行面下沉远端常驻 Daemon（`qf-remote`）**：SSH 建连后在远端 `~/.quickforge-server/` 自动部署并拉起常驻守护进程，所有文件读写/编辑/敏感路径校验、ripgrep 搜索、命令执行与后台任务托管、交互式 PTY 终端、Git/Worktree、项目级配置发现全部在远端本地执行。
- **断线不杀现场**：Daemon 以 `setsid` 脱离 SSH 会话常驻，监听 `0o600` Unix Domain Socket + token 鉴权；网络闪断或合盖重连后，正在运行的后台命令与 PTY 终端继续存活，重连凭游标无缝续传。
- **内网/离线机可用**：`qf-remote` 打包为零外部原生依赖的单文件 ESM bundle，由本地经 SSH 通道直接推送至远端并校验 SHA-256，不依赖远端访问公网；优先复用远端 `node >= 18`，缺失时支持自动下载/中转推送精简 Node 运行时到 `~/.quickforge-server/runtime/`。
- **本地/远端一等公民**：通过统一的 `WorkspaceBackend` 抽象层与 `pathOps`（POSIX/win32 解耦）同时支持 **SSH 远程项目** 与 **会话级 `executionTarget`**，Subagent、Workflow、Goal、影子备份与轮级回滚、文件树/预览、Git/Worktree、终端全链路透明继承。

---

## 2. 总体架构

```mermaid
flowchart LR
  subgraph Local["本地 QuickForge (控制面)"]
    UI["Web / Desktop / Android UI"]
    Core["Agent / LLM / SQLite / 记忆 / 审批"]
    WB["WorkspaceBackend\n(LocalBackend | RemoteSshBackend)"]
    SSH["SSH Connection Manager\n(ssh2 + Single-Flight Bootstrap + Pool)"]
    UI --> Core --> WB
    WB -->|ssh| SSH
  end

  subgraph Remote["远端机器 ~/.quickforge-server/ (执行面)"]
    SSHD["sshd (鉴权 + 隧道)"]
    Sock["UDS: run/qf-remote-<hash>.sock (0600)"]
    Daemon["qf-remote 常驻守护进程"]
    Mod["fs / search / exec / pty / git / workspace"]
    SSHD -->|StreamLocal / Loopback 转发| Sock --> Daemon --> Mod
  end

  SSH <==>|"长度前缀/NDJSON JSON-RPC 2.0"| SSHD
```

---

## 3. 远端 Daemon（`qf-remote`）设计

### 3.1 远端目录布局

```text
~/.quickforge-server/
├── bin/<contentHash>/qf-remote.mjs    # 零依赖单文件 ESM bundle，按内容哈希隔离版本
├── runtime/<nodeVersion>/bin/node     # 远端无合适 Node 时的独立运行时（可选自动安装）
├── run/qf-remote-<hash>.sock          # Unix Domain Socket（权限 0600）
├── run/qf-remote-<hash>.port          # 不支持 StreamLocal 时的 127.0.0.1 临时端口回退
├── run/qf-remote-<hash>.token         # 32-byte 随机 hex 鉴权令牌（权限 0600）
├── run/qf-remote-<hash>.pid           # 守护进程 PID
├── worktrees/<projectSeg>/            # 远端项目的 Git Worktree 托管目录
└── logs/
    ├── daemon-<hash>.log              # Daemon 自身日志
    └── tasks/<taskId>.log             # 后台任务持久化输出日志
```

### 3.2 Bootstrap 状态机与 Single-Flight

同一 `hostId` 的所有并发请求经连接池做 **single-flight** 合并，经历以下状态机并实时推送给前端：

`disconnected` → `connecting` → `verifying_host_key` → `bootstrapping` → `ready` →（异常时 `reconnecting` / `error`）

Bootstrap 流程：
1. 建立 `ssh2` 连接，按 `~/.ssh/known_hosts` 校验 Host Key（未知主机进入 `verifying_host_key` 等待用户确认指纹 TOFU；指纹变更立即失败阻断）。
2. 执行轻量探测脚本：获取 `uname -sm`、`$HOME`、已安装 `node` 版本、已有运行中同 `<contentHash>` daemon 的健康状态（PID 存活且 socket/port 存在）。
3. 若同版本 Daemon 已存活：读取 `~/.quickforge-server/run/qf-remote-<hash>.token` 直接建隧道握手复用。
4. 若缺少合适 Node（`< 18` 或不存在）：
   - 按 `uname -sm` 映射官方精简包平台（`linux-x64`、`linux-arm64`、`darwin-arm64`、`darwin-x64`）；
   - **按 glibc 版本选构建**：探测 `getconf GNU_LIBC_VERSION`，glibc >= 2.28 用官方构建，2.17 ~ 2.27 改用 unofficial-builds 的 glibc-217 兼容构建（仅 x64），< 2.17 直接报错并提示升级系统；
   - **下载优先在远端执行**：远端有 curl/wget 时由远端自己下载（服务器出海带宽通常远优于本机），失败再回退本地下载后经 SFTP 中转上传；两条路径都校验 SHA-256，不匹配即中止；
   - 若主机允许自动安装 runtime（默认开启），离线/受限环境也能工作；失败则报清晰错误与手动安装指引。
5. 若 `~/.quickforge-server/bin/<hash>/qf-remote.mjs` 缺失或 SHA-256 不匹配：通过 SFTP 写入临时文件 + 校验哈希 + 原子 `rename`。
6. 启动 Daemon：通过独立后台进程（`nohup <node> <bundle> --hash <hash> ... </dev/null >>daemon.log 2>&1 &` 或 `setsid`）拉起，等待 ready 标记输出（包含 socket 路径 / fallback 端口 / token）。
7. 建立传输隧道：优先 OpenSSH `openssh_forwardOutStreamLocal` 直连 UDS，不支持时回退 `forwardOut('127.0.0.1', 0, '127.0.0.1', port)`。 两者都被服务器拒绝时（如 AllowTcpForwarding no），降级为 stdio 桥接：在 exec 通道里用远端自带的 Node 把守护进程 UDS 接到标准输入输出，无需转发权限。
8. 发送 `system.handshake`（携带 token 与协议版本），进入 `ready` 并启动周期性 `system.ping` 心跳。

执行命令时的 PATH 处理：本地只传 `QUICKFORGE_REMOTE_PATH_PREPEND`（值 `$HOME/.quickforge-server/runtime/node-<ver>/bin`），远端守护进程负责把 `$HOME` 展开为真实家目录并**前置**到自身 PATH 之前，随后删除该内部变量。这样既不会覆盖远端原有的 PATH，也不会把内部变量泄漏给被执行的命令；当远端未把 Node 装进系统 PATH 时，AI 在远端执行 `node` 仍可用。

### 3.3 空闲回收与断线恢复

- **远端空闲回收**：Daemon 跟踪当前活跃 RPC 客户端数 + 运行中后台任务数 + 活跃 PTY 数。三者均为 0 且超过 `idleTimeoutMs`（默认 30 分钟）后自动清理 socket/pid 文件并退出。
- **断线重连**：SSH 连接异常断开后，状态转 `reconnecting`，自动指数退避重连（可手动取消/立即重连）。重连后重新握手同一存活 Daemon，恢复后台任务与 PTY 订阅。

### 3.4 JSON-RPC 2.0 协议定义

在单条双向流上使用换行分隔 JSON 帧（NDJSON，二进制内容 base64 或分块传输，单帧上限 32MB），包含：
- 请求：`{ jsonrpc: "2.0", id, method, params }`
- 响应：`{ jsonrpc: "2.0", id, result | error: { code, message, data? } }`
- 推送通知：`{ jsonrpc: "2.0", method, params }`（用于流式输出 `exec.output`、`exec.exit`、`pty.data`、`pty.exit`）
- 取消：`{ jsonrpc: "2.0", method: "$/cancelRequest", params: { id } }`

核心方法族：
- `system.handshake` / `system.ping` / `system.inspect` / `system.shutdown`
- `fs.stat` / `fs.lstat` / `fs.realpath` / `fs.readdir` / `fs.readFile` / `fs.writeFile` / `fs.editFile` / `fs.mkdir` / `fs.rm` / `fs.assertSafePath` / `fs.previewMeta` / `fs.readChunk`
- `search.grep` / `search.files`
- `exec.run` / `exec.abort` / `exec.listBackground` / `exec.attachBackground` / `exec.stopBackground`
- `pty.create` / `pty.write` / `pty.resize` / `pty.kill` / `pty.attach` / `pty.list`
- `git.exec` / `git.status` / `git.worktrees`
- `workspace.discover`（一次返回远端 `AGENTS.md`/`CLAUDE.md`、项目 Skills、自定义命令、项目 Agent Profiles）

---

## 4. 数据模型与安全边界

### 4.1 SSH Host Profile（`~/.quickforge/config/ssh-hosts.json`，`0o600`）

```ts
interface SshHostProfile {
  id: string
  name: string
  host: string
  port: number                    // 默认 22
  username: string
  authType: 'agent' | 'key' | 'password'
  privateKeyPath?: string         // 仅存本机路径，不存私钥正文
  hasSavedSecret?: boolean        // 响应投影：是否已保存密码/口令（绝不返回明文）
  jumpHostId?: string             // ProxyJump 跳板机 ID
  defaultRemotePath?: string      // 默认远端目录（如 /home/dev/app）
  autoInstallRuntime?: boolean    // 远端无合适 Node 时自动部署运行时（默认 true）
  readOnly?: boolean              // 主机级只读保护：禁止写/编辑/破坏性操作
  disallowYolo?: boolean          // 主机级禁止完全访问模式
  forwardLocalApi?: boolean       // 默认 false，不向远端暴露本地 QUICKFORGE_API_BASE
  createdAt: string
  updatedAt: string
}
```

### 4.2 凭证分级保护

- **不走通用 `/api/storage/*`、不纳入明文备份导出**，独立由 `/api/ssh/*` 管理且仅对已认证客户端开放（本地修改/敏感凭证管理受 `isLocalRequest` 保护）。
- **私钥**：仅记录本机路径，连接时现读；优先使用本机 `ssh-agent`（Windows `\\.\pipe\openssh-ssh-agent` / Unix `SSH_AUTH_SOCK`）。
- **密码与私钥口令**：
  - Electron 桌面端：主进程通过 `safeStorage` 加密持久化一份 32-byte 随机主密钥，经进程间环境传给本地 server 子进程；server 用 AES-256-GCM 密文存入 `~/.quickforge/config/ssh-secrets.enc`（`0o600`），前端永远拿不到明文。
  - CLI / 纯 Web 端：无 `safeStorage` 主密钥时，密码/口令仅存进程内存 Map（支持可选 TTL），重启即清，不落明文盘。

### 4.3 Host Key 校验（TOFU + 防 MITM）

- 解析 `~/.ssh/known_hosts`（支持明文主机名与 `|1|salt|hash` 散列主机名）。
- 匹配且一致 → 放行；
- 未记录 → 挂起连接进入 `verifying_host_key`，向前端返回 `{ challengeId, host, port, keyType, fingerprintSha256 }`；用户确认后写入 `~/.ssh/known_hosts` 并放行，拒绝则断开；
- 已有记录但指纹变化 → **硬阻断**（`SSH_HOST_KEY_MISMATCH`），明确警告潜在中间人攻击或主机重装。

### 4.4 项目与会话绑定

- **SSH 远程项目**：`ProjectInfo` 新增可选字段 `remote?: { type: 'ssh', hostId: string, remotePath: string }`。项目创建/校验跳过本地 `assertDirectory`，按远端路径规范化。
- **会话级执行目标**：Session 元数据与持久化快照新增 `executionTarget?: { type: 'ssh', hostId: string, remotePath: string }`（与 `worktree` 平级）。
  - 优先级：`session.executionTarget` > `project.remote` > 本地 `workspaceRoot`。
  - 既支持长期维护的「SSH 远程项目」，也支持在任意对话里临时指定把当前任务发到某台 SSH 主机执行。
- **权限叠加**：若目标主机开启 `readOnly: true`，强制阻止 `write_file` / `edit_file` 与写类 Git 操作，并提示模型主机为只读；若开启 `disallowYolo: true`，强制拒绝该会话切换为完全访问模式（审批始终生效）。

---

## 5. `WorkspaceBackend` 抽象与模块改造范围

### 5.1 统一抽象接口（`server/workspace-backend/`）

- `types.mjs` / `path-ops.mjs`：按 `pathStyle: 'posix' | 'win32'` 统一封装 `resolve` / `relative` / `join` / `dirname` / `isAbsolute` / `isInside` / `isSensitiveWorkspacePath`，消除宿主机 OS 泄漏。
- `local-backend.mjs`：`LocalBackend`（包装现有 `node:fs` / `child_process` / `ripgrep` / `node-pty`）。
- `remote-ssh-backend.mjs`：`RemoteSshBackend`（经 `SshConnectionManager` 调用 `qf-remote` JSON-RPC）。
- `resolver.mjs`：`attachWorkspaceBackend(context)`，由 `resolveWorkspaceContext` 和 `projectContextFromId` 统一调用。

### 5.2 消费模块改造清单

| 模块 | 改造要点 |
| :--- | :--- |
| `server/utils/workspace.mjs` | 路径解析/边界检查感知 `context.pathStyle`（SSH 强制 POSIX）；`assertSafeWorkspacePath` 在远端上下文委派 `backend.assertSafePath` |
| `server/tools/file-search.mjs` | `read_file` 走 `backend.readFile`（本地命令日志例外保留）；`grep_files` 走 `backend.grep` |
| `server/tools/file-write.mjs` | `write_file` / `edit_file` 走 `backend.readFile` / `backend.writeFile`（或远端 `edit`） |
| `server/tools/run-command.mjs` | 走 `backend.execCommand`，流式输出、总/空闲超时、Abort 进程树中止、后台任务重连 `attachBackground`、日志同步写本地 command log |
| `server/tools/present-files.mjs` | 走 `backend.stat` |
| `server/session-file-backups.mjs` | 读前/写后校验与回滚写回通过 `backend` 接口执行，兼容远端 POSIX 路径与内容哈希比对 |
| `server/project-config.mjs` & `server/worktree-service.mjs` | 支持 `project.remote` 与 `session.executionTarget`；远端项目配置发现走 `backend.discoverWorkspace()`；支持远端 Git Worktree |
| `server/system-prompt.mjs` | `<workspace_context>` 注入远端主机名、OS/arch、POSIX 路径、只读/非本地 API 提示 |
| `server/routes/terminal.mjs` & `terminal-manager.mjs` | SSH 上下文经 `backend.createPty()` 复用现有 WebSocket + xterm 协议，含断线重连画面补帧 |
| `server/routes/workspace*.mjs` | 文件树、搜索、`@` 引用、只读文件阅读、流式预览、Git 全走 `context.backend`；远端项目禁用「在本地资源管理器/IDE 打开」 |
| `server/routes/filesystem.mjs` / `server/routes/ssh.mjs` | 新增 `/api/ssh/*`（主机 CRUD、`~/.ssh/config` 导入、连通性测试、Host Key 确认、连接/断开、状态流、远端目录浏览） |
| `src/` 前端 | 设置页「SSH 主机」Tab、远程项目/会话目标选择器、远端目录浏览器、Host Key 确认弹窗、会话顶栏 SSH 状态胶囊、审批卡主机徽标 |

---

## 6. 验证策略

1. **真实 SSH 协议端到端集成测试（无外部机器依赖）**：使用 `ssh2.Server` 在 Vitest 内启动真实本机 SSH 测试服务器（支持 SFTP + `exec` + `tcpip`/`streamlocal` 转发），完整跑通：Host Key 校验（TOFU + 变更阻断）→ Single-Flight Bootstrap 推送并拉起真实 `qf-remote` 进程 → JSON-RPC 握手 → `RemoteSshBackend` 全套工具（读写/编辑/敏感路径拦截/grep/run_command/后台任务断线重连续传/PTY/Git/Worktree/影子备份回滚）。
2. **契约与竞态测试**：遵循项目 Definition of Done，验证并发连接 single-flight、晚到旧响应不覆盖新状态、卸载/关闭清理不遗漏、前端状态同步与组件交互。
3. **全量门禁**：`npm run test`、`npm run lint`、`npm run build`、`npm run check:wiki`。
