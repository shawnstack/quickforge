# Current Session Handoff

只保留最近一轮交接；更早轮次由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/handoffs/`（按月分文件）。
新一轮的「本轮」段落加在最上面。

## 本轮：窗口翻页 v2 设计定稿 + P1 已提交，重构待执行（2026-12-03）

> **压缩上下文后从这里接**：读 `docs/design/chat-window-redesign.html`（v2 定稿设计）→ `docs/design/chat-window-redesign-plan.md`（五步执行清单 + 硬规则 + 测试判据）→ 直接开工，不用再问设计。

- 当前目标：把对话渲染窗口重构成「像素目标 + 轮粒度」的 reducer 模型，修掉「对话多时往上翻一页就自动连翻加载」。设计已定稿并经用户确认；**本轮只做设计 + 提交，未动实现代码**。
- 状态：`docs/design/chat-window-redesign.html`（v2，含 5 张图与 v1→v2 修正记录）、`docs/design/chat-window-redesign-plan.md`（执行清单）已写入并提交。上一版 `chat-window-paging-review.html` 是 v1 视角的评审图，**已过时，别照着做**。
- 上一轮已完成的 P1（`trimFollowedTail` + 提交后重报 viewport）：已提交。它是止血性质，会被 v2 第 3/5 步整体取代——v2 删掉 `pinned` 之后 `trimFollowedTail` 并入 `trim`。
- v2 的三条硬规则（违反就白做）：①扩页原子性（`protected` 不可裁）②裁剪只用真实高度、不许估算 ③余量用 O(1) 标量算。设计文档里有反面图。
- 参数：`maxScreens = 3`（用户未最终拍板，先按 3，改动只需一个常量）、扩页粒度 8 轮、滚动中最多 3 pass、首屏不限 pass。
- 五步顺序与验收见 plan；**第 3、4 步必须同批发布**（只改一边会留下混合态）。
- 已知红：`chat-surface-fill-guard` 5 条（布局盒唤醒线），是本次重构的直接产物，必须转绿，不许带红上线。
- 风险：装饰层（`data-window-start` / `getMessageAt` / `messageIndexOffset`）耦合按「引用清零」估会少一半工作量。
- blocker：无。

