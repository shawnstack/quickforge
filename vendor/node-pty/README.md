# Vendored node-pty runtime

[node-pty](https://github.com/microsoft/node-pty) 的最小运行时分发副本，随 QuickForge 的 npm、离线包和桌面包一起分发。保留 `lib/` 与 `prebuilds/<platform>-<arch>/` 的上游相对布局，不需要用户安装编译器或 node-pty。

- Windows / macOS：x64、arm64，采用上游预编译文件，排除 `.pdb`。
- Linux：x64、arm64，面向 glibc 2.28+，不含 musl/Alpine 专用版本。上游 1.1.0 无 Linux 预编译，使用锁文件指定的 node-pty `src/unix/pty.cc` 与 node-addon-api 构建 Node-API 8 共享库。Linux 直接用 `forkpty`，不需要 macOS 的 `spawn-helper`。
- `VENDOR.json` 记录上游版本、平台及两个 Linux 文件的 SHA-256。许可见 `LICENSE` 与 `licenses/`。

## 同步与重建

同版本刷新执行 `node scripts/vendor-node-pty.mjs`。脚本在清理前校验现有两个 Linux ELF 的架构、版本与摘要，保留已验证的二进制；缺件或不匹配时停止。

升级 node-pty 时，先更新锁文件和安装目录。使用 Linux 官方 Node.js 22.19.0 发行包（包含 `include/node`）和 Zig 0.14.1 交叉编译，或手动运行 `Rebuild Linux PTY` 工作流。工具链只在重建时需要，不加入生产依赖。

```bash
npm ci --ignore-scripts
ZIG=/path/to/zig node scripts/vendor-node-pty.mjs --build-linux
node scripts/smoke-linux-pty.mjs
```

工作流在两个架构验证后，取回 `linux-pty` 产物中的清单与 `prebuilds/` 放到本目录，再运行普通同步刷新 JS 与其余平台。核对许可、二进制和清单一起入库。可用 `node scripts/smoke-linux-pty.mjs <解包根目录>` 验证真实 PTY 读写、尺寸与退出；直接加载指定目录，不回退至开发依赖。

macOS 直接 `posix_spawn` 执行 `prebuilds/darwin-*/spawn-helper`。Windows 打包可能丢失可执行位，服务端加载后会尽力恢复。重新生成后检查 git index 为 100755：

```bash
git update-index --chmod=+x vendor/node-pty/prebuilds/darwin-*/spawn-helper
```
