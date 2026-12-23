# 小版本发布方案

## 1. 适用场景

当用户说“发布一个小版本”“发一个小版本”“小版本发布”等类似指令时，按本方案执行 patch 版本发布准备流程。

适用于：

- 当前分支已有待发布变更。
- 需要将 `package.json` / `package-lock.json` 的 patch 版本号递增。
- 需要更新 `CHANGELOG.md` 和 `README.md` 中的当前发布版本信息。
- 需要执行 test/lint/build 验证、运行时包、离线包生成。
- 需要提交 Git、打 tag、推送远端。
- npm 发布需要由用户在本地登录后手动执行，或用户明确授权且环境已登录 npm 后再执行。

## 2. 不适用场景

以下情况不要自动执行，需先向用户确认：

- 需要 minor/major 版本，而不是 patch 小版本。
- 工作区存在用户未说明的未提交变更，且不确定是否纳入发布。
- 涉及生产数据库迁移、密钥、权限、支付等高风险变更。
- 当前分支不是预期发布分支，或远端状态异常。
- `npm whoami` 未登录时，不要尝试 npm 发布。

## 3. 标准执行步骤

### 3.1 发布前检查

```bash
git status --short
git branch --show-current
git log --oneline -10 --decorate --all
```

如果工作区有未提交变更：

- 若变更正是本次待发布内容，可继续。
- 若变更来源不明，先询问用户。

### 3.2 快速准备脚本（仅人工调试使用，不要默认执行）

> 经验记录：2026-05-27 在 Windows 工作区中执行 `npm run release:patch:prepare -- --notes ...` 时，脚本在调用 `npm.cmd version patch --no-git-tag-version` 阶段失败，报错 `spawnSync npm.cmd EINVAL`。后续发布默认不要执行该脚本，改走 3.3 起的手动流程。仅在人工明确要求调试该脚本时使用。

该脚本原本用于自动化以下步骤：

```bash
npm run release:patch:prepare
```

它会：

- 执行 `npm version patch --no-git-tag-version`。
- 更新 `README.md` 中的版本徽章、npm 安装版本、离线包路径和 tag 文案。
- 在 `CHANGELOG.md` 顶部新增版本章节；默认基于最近 tag 之后的 commit 摘要和当前工作区文件生成草稿，也可用 `--notes` 或 `--notes-file` 提供更精确的发布说明。
- 执行 `npm run test`、`npm run lint` 和 `npm run build`（任一失败即停止）。
- 生成 `package-dist/`、`package-offline/`，并在 `package-offline/` 中执行 `npm pack` 生成用于 npm 发布的 tarball。
- 最后输出需要人工复核和执行的 Git / npm 命令。

脚本不会自动 Git commit、打 tag、push 或 npm publish；这些仍需复核后手动执行，或由 Agent 在用户明确授权后执行。

常用参数仅供调试参考：

```bash
# 仅预览目标版本、当前变更和将执行的步骤，不改文件
npm run release:patch:prepare -- --dry-run

# 使用手写发布说明（会追加 Released 小节）
npm run release:patch:prepare -- --notes-file release-notes.md

# 从失败的发布准备中继续：当前 package.json 版本已 bump 时使用
npm run release:patch:prepare -- --skip-version

# 只更新版本和文档，不跑 test / lint / 构建 / 打包（仅用于调试，正式发布不要跳过）
npm run release:patch:prepare -- --no-test --no-lint --no-build --no-pack
```

如果脚本被人工用于调试且失败：

- 若已经完成版本递增，修复问题后可用 `--skip-version` 继续，避免再次递增 patch。
- 若需要放弃本次准备，按 `git diff` / `git status` 检查后手动还原版本和文档改动。

### 3.3 手动版本递增（脚本不可用时）

```bash
npm version patch --no-git-tag-version
```

该命令会更新：

- `package.json`
- `package-lock.json`

### 3.4 更新发布文档

更新 `CHANGELOG.md`：

- 在顶部新增当前版本章节。
- 日期使用当前日期。
- 内容基于上一个 tag 到当前 HEAD 的 commit 摘要整理。
- 保留 `Released` 小节，写明 npm 包名和离线包路径。

可用命令辅助识别变更：

```bash
git describe --tags --abbrev=0
git log --oneline <last-tag>..HEAD
git diff --stat <last-tag>..HEAD
```

更新 `README.md`：

- 版本徽章更新为新版本。
- npm 安装命令更新为新版本。
- 离线包路径更新为新版本。
- tag 文案更新为新版本。

### 3.5 验证与构建

必须执行：

```bash
npm run test
npm run lint
npm run build
```

若自上一个 tag 以来修改过 `package.json` 或 `package-lock.json`（或切换了 `.nvmrc` 的 Node 版本），还必须额外执行一次 lockfile 一致性预检，确保与 GitHub Actions（`.nvmrc` 指定版本）兼容：

```bash
npm ci --dry-run
```

> 另用 `.nvmrc` 对应最新 Node 补丁版自带的 npm 精确版本执行 `npx --yes npm@<ci-npm-version> ci --dry-run --ignore-scripts`，不能只对齐主版本。v2.7.1 的锁文件在 npm 11.6.2 通过，11.21.3 却报缺少 `@emnapi/core` 和 `@emnapi/runtime`。若报 `Missing: ... from lock file`，先补齐锁文件、复核差异并用两个版本重新验证，均通过才能继续发版。

test 为发布硬门禁：正式发布任何 test 失败，不得创建 release commit、tag 或 push，不能以“历史失败”豁免；修复并重新通过后才可继续。

如命令失败：

- 停止发布。
- 汇总失败命令、关键错误、建议修复点。
- 不提交 release commit，不打 tag，不推送。

### 3.6 生成运行时包和离线包

执行：

```bash
node scripts/prepare-runtime-package.cjs
node scripts/prepare-offline-package.cjs
cd package-offline
npm pack
cd ..
```

预期生成：

```text
package-offline/shawnstack-quickforge-<version>.tgz
```

该 tarball 保留 `package-offline` 发布路径和 QuickForge 运行时资源（`bin/`、`server/`、`skills/`、`vendor/`、`dist/`、`README.md`、`LICENSE`），但不内置 `node_modules` / `bundledDependencies`，避免 npm/cnpm 因包版本体积过大拒绝同步；安装时由 npm 按当前平台解析并安装依赖。

注意：`dist/`、`package-dist/`、`package-offline/` 通常被 `.gitignore` 忽略，不纳入 Git 提交。

离线发布包会将 `@vscode/ripgrep` 保持为 `optionalDependencies` 且不加入常规依赖，避免把构建机平台绑定的 ripgrep 二进制（如 Windows `rg.exe`）作为必需依赖发布给其他平台。终端功能不再依赖 `node-pty` 可选依赖：`vendor/node-pty/` 随包分发 Windows、macOS、Linux glibc 2.28+ 各自的 x64 和 arm64 最小运行时。检查两份 tarball 内含 `prebuilds/linux-{x64,arm64}/pty.node`，升级原生依赖按 `vendor/node-pty/README.md` 重建。如果目标环境无法联网安装 ripgrep，安装不会因此失败，运行时会继续回退到系统 `rg` 或 Node 搜索实现。

### 3.7 Git 提交、打 tag、推送

先确认差异：

```bash
git diff -- CHANGELOG.md README.md package.json package-lock.json
git status --short
```

提交并推送：

```bash
git add package.json package-lock.json CHANGELOG.md README.md
git commit -m "chore(release): v<version>"
git tag v<version>
git push origin <branch> --tags
```

推送后检查：

```bash
git status --short
git log --oneline -1
git tag --points-at HEAD
```

随后核对 GitHub Actions 的 `Desktop Build` 工作流是否已被新 tag 触发并顺利通过 `Run npm ci`（可通过 GitHub 页面或 API 查询对应 tag 的最新 run），确认没有因依赖或环境问题早退后再结束发版流程。

## 4. npm 发布策略

默认不要替用户发布 npm，除非同时满足：

1. 用户明确说“继续发布 npm”或等价指令。
2. `npm whoami` 成功，确认当前 npm 账号已登录。
3. 包内容已构建、离线包已生成、Git tag 已推送。

如果未登录 npm，最终只给用户完整发布指令，并提醒先执行 `npm login`。

检查 npm 登录：

```bash
npm whoami
```

用户手动发布前如未登录 npm，先执行：

```bash
npm login
```

用户手动发布指令：

```bash
cd package-offline
npm publish --access public
```

发布后可验证：

```bash
npm view @shawnstack/quickforge version
npm view @shawnstack/quickforge dist-tags
```

## 5. 风险与处理

- `npm run build` 可能出现已知 warning，例如 Vite externalized module、KaTeX 字体未解析、大 chunk。只要 exit code 为 0，可记录 warning 后继续。
- `npm pack` 可能输出较长的 tarball 文件清单。只要 exit code 为 0，可记录生成的 tarball 路径和大小后继续。
- `package-offline` 不写入 `bundledDependencies`，也不在发布准备阶段安装 `node_modules`，避免 npm/cnpm 因版本体积超过限制拒绝同步。
- 离线发布包将 `@vscode/ripgrep` 作为 optionalDependencies；在线安装时 npm 会按用户平台安装对应可选依赖。若目标环境无法联网且没有系统 `rg`，文件搜索会自动回退到 Node 实现，功能可用但大仓库搜索性能可能下降。终端运行时由 `vendor/node-pty/` 随包提供；Linux 在对应架构上执行 `node scripts/smoke-linux-pty.mjs <解包根目录>` 验收，不依赖开发环境的 node-pty。Alpine/musl 暂无专用预编译。
- 如果 `git push origin <branch> --tags` 推送了历史本地 tag，需要在结果里说明。
- 如果 tag 已存在，不要覆盖；先停止并提示用户确认处理方式。

## 6. 回滚方式

如果已 commit 但未 push：

```bash
git tag -d v<version>
git reset --hard HEAD~1
```

如果已 push commit 和 tag：

```bash
git revert <release-commit>
git push origin <branch>
git push origin :refs/tags/v<version>
git tag -d v<version>
```

如果 npm 已发布：

- npm 包通常不建议删除或覆盖。
- 优先发布下一个 patch 版本修复。
- 如必须废弃当前版本：

```bash
npm deprecate @shawnstack/quickforge@<version> "Deprecated release, please upgrade to a newer patch version."
```

## 7. 触发口令与执行约定

当用户说：

- “发布一个小版本”
- “发一个小版本”
- “小版本发布”
- “你帮我发个 patch 版本”

默认执行：

1. 检查工作区和分支。
2. 默认按 3.3–3.6 手动流程执行：patch 递增、发布文档更新、test/lint/build 验证、运行时包和离线包生成；`npm run release:patch:prepare` 仅当人工明确要求调试该脚本时使用（见 3.2）。
3. 复核脚本输出、`git diff` 和 `git status`。
4. Git commit、tag、push，并核对对应 tag 的 `Desktop Build` Actions 工作流已触发且未在 `Run npm ci` 阶段早退。
5. 不自动 npm publish；最终给用户完整 npm 发布指令。

最终回复必须包含：

- 新版本号。
- release commit。
- tag。
- test、lint、build、离线包生成结果（以及改过依赖时的 `npm ci --dry-run` 结果）。
- 离线包路径。
- `Desktop Build` 工作流触发/状态。
- npm 发布指令。
- 发现的 warning / 风险。
