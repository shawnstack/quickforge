# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## 模型调用统一无损自动重试落地（2026-12-28）

- 新增 `server/ai-stream-retry.mjs` 与 `server/ai-http-log-recorder.mjs`，并在 `server/ai-provider-options.mjs` 新增 `DEFAULT_AI_MAX_RETRY_DELAY_MS`（60s）；改造 `server/ai-http-logger.mjs` 的 `streamSimpleWithAiHttpLogging` / `wrapStreamWithTimeouts`：透传给底层 Provider SDK 的 `maxRetries` 统一收敛为 `0`（避免与外层乘法叠加及 SDK 退避睡眠不可取消），由外层在**首实质事件前**统一接管瞬态错误（HTTP 408/409/429/5xx、网络断连、HTTP 200 后首包前 SSE 错误与提前 EOF）的指数退避重试，以及最多 1 次的正常结束空响应重试。
- 复用 `@earendil-works/pi-ai` 内置 `isRetryableAssistantError` / `isContextOverflow`，明确排除余额/配额耗尽（含伪装 429 的 `insufficient_quota`/`billing`）、4xx 认证与参数错（避免 400 文案含 500 数字误判）、内容审核、Context Overflow 与用户主动中止；解析上游 `Retry-After` / 等待提示并受 `maxRetryDelayMs` 与剩余 `totalTimeoutMs` 封顶（超出则立即放弃不死等）；退避期间暂停 idle 计时并毫秒级响应 `parentSignal` 中止；同步守卫 `stream.result()` 与 `asyncIterator` 的同 tick 竞态，复用前端 `model_stream_retry` 进度提示条；显式 `maxRetries: 0`（连通性测试、Bot 自省、下一步预测）同时禁用错误与 idle 重试。
- 补齐 5 处非流式无工具辅助调用（`server/conversation-compaction.mjs`、`server/routes/agent-profiles.mjs`、`server/scheduled-task-instruction-parser.mjs`、`server/routes/workspace-git-service.mjs`、`server/session-utils.mjs`）的 `stopReason === 'error' | 'aborted'` 显式判错，并在正常结束但输出为空或 JSON 畸形时最多无损重试 1 次。
- 顺手修复工作区中 AI 浏览器改动遗留的 4 项全量测试失败：`tests/server/subagent-failure-handoff.test.mjs` 与 `tests/server/routes/agent.goal.test.mjs` 补齐 `logger.child` mock；`tests/frontend/focus-ring-invariant.test.ts` 将 URL `<input>` 豁免路径更新为 `src/components/preview/WebPreviewToolbar.tsx`；`src/components/preview/{AgentBrowserSnapshotStage,BrowserActionHistoryPanel,WebPreviewContent,WebPreviewToolbar}.tsx` 的 12 处透明度语义色类名收敛到 `semantic-color-class-parity.test.ts` 白名单内。
- 验证通过：全量 `npm run test` **809 / 809** 测试文件、**7760** 项测试全部通过（2 skipped）；所有改动/新增文件 `eslint` 0 errors / 0 warnings、`npx tsc -b` 通过、`npm run check:wiki:strict` 0 bad / 0 unresolved。

## Notes

- 2026-12-28 曾执行 `git pull --ff-only origin dev` 两次，因无法连接 GitHub `443` 失败；本地 `HEAD` 仍为 `bf495dc1`，远端跟踪分支此前同为该提交。目标 `v2.7.4` tag 本地与远端均不存在。
- `npm ci --dry-run --ignore-scripts` 输出了 `@asamuzakjp/css-color`、`@asamuzakjp/dom-selector`、`jsdom`、`w3c-xmlserializer` 对 Node `v24.12.0` 的既有 EBADENGINE warning，但命令成功；未改动依赖声明。
- 构建输出有既有大 chunk、插件耗时和两处 ineffective dynamic import warning，但 exit code 为 0。
