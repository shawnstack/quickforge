# 真实报错形态（2026-11-27，本机数据）

- 取法：对运行中的库只读 `VACUUM INTO` 取一致性快照，查 `session_messages` 里 `stopReason:"error"` 的 assistant 消息，共 **337 条**；密钥已打码。快照用完即删，不在仓库里留数据。
- 用途：判断「对话报错显示」能不能按类型分类。结论是**分层：能可靠认的才认，认不出的老实说不知道**。

## 分布（按首行归并，数字已抹平）

| 类别 | 条数（约） | 例子 | 能否可靠识别 |
|---|---|---|---|
| HTTP 状态码 + JSON 正文 | 150（45%） | `429: {"code":"1308","message":"已达到 5 小时的使用上限…"}` | 能：读 JSON 里的 `code` / `type` |
| 状态码 + 短文本 | 50（15%） | `429 Too many requests`、`401 Invalid API key`、`404 Not Found` | 能：按状态码归大类 |
| 项目自己的超时 | 41（12%） | `AI stream idle/total timeout after Nms` | 能：已有翻译 |
| 中转站的非标准串 | 40（12%） | `terminated`、`Upstream response stream was interrupted`、`stream error: INTERNAL_ERROR` | 半能：只认得出「连接中断」 |
| 网关返回的 HTML 页 | 41（12%） | `<html>`、`<!DOCTYPE HTML>` | 半能：只有前面的状态码可用 |
| 各家自定义文案 | 15（4%） | `All credentials … cooling down`、`auth_unavailable`、`magpie knows no model` | 不能 |

## 三个要记住的事实

1. **最高频的一种（73 条，22%）是「429 + `code:1308`」**：状态码是 429，实际含义是「5 小时用量到上限，到点重置」。只看状态码会判成「请求太频繁，稍后重试」——建议是错的。服务商的 `code` 比状态码细，必须先读它。
2. **状态码在前、正文在后**是通用格式；HTML 报错页除了状态码什么都拿不到。所以规则顺序必须是「JSON 里的机器码 → 状态码 → 文本特征 → 兜底」，反过来必错。
3. 结构化信息在 SDK 那层本来有（`error.status`、`error.code`），被 `pi-ai` 压成了一段文本；项目的 `server/ai-http-logger.mjs` 在拿到响应时能直接读 `response.status`，目前只写日志。想让状态码这层完全不靠文本，得把它作为字段带到前端（要改服务端）。

## 对方案的含义

- 精确结论（带重置时间、欠费、模型名写错等）只给第 1 层；其余按大类给操作；兜底只显示「模型返回了错误」+ 原文 + 复制，不编原因。
- 实现时每种真实形态都要有测试钉住，至少覆盖：`429+1308`、`503+api_error`、HTML 页、`terminated`、超时、没见过的串。
