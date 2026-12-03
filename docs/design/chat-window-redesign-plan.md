# 对话窗口 v2 重构 · 执行计划

> 配套设计：`docs/design/chat-window-redesign.html`（v2，定稿）。
> 本文件只写「怎么落地」，设计理由全在 HTML 里。执行前先读那份，再读这份。

## 一句话

**目标用像素，粒度用轮。** 窗口由纯 reducer 按事件演进（扩 / 裁 / 聚焦 / 回尾），裁剪只用真实高度且保护刚扩进来的区间，补多少由宿主循环「扩—测—再扩」决定，谁写的 scrollTop 由写入层自己标记。**不预测，只迭代。**

## 三条硬规则（违反任意一条，重构就白做）

1. **扩页原子性**：本次 `expand` 扩进来的区间记入 `protected[]`，同一次 `trim` 不得裁剪它。否则超预算时「扩了又被裁」，每次 commit 重建 DOM。
2. **裁剪只用真实高度**：`getBoundingClientRect()` 实测值。这个设计里没有估算器的位置，不许再引入「平均高度外推」。
3. **余量用标量算**：`scrollHeight − scrollTop − clientHeight` / `scrollTop`，O(1)，可在 rAF 每帧读；逐行 rect 只在「确定要扩或要裁」时测一次。

## 五步（每步可编译 + 可定向测试；第 3、4 步必须同批发布）

| 步 | 动作 | 验收 |
|---|---|---|
| 1 | 新增 `src/components/chat/window-reducer.ts`：`{startOrdinal, endOrdinal, protected[]}` + 四个 action（expand / trim / focus / reset），纯函数、不碰 DOM | reducer 单测：扩/裁/focus/reset，含「扩了不被裁」 |
| 2 | 新增 `src/components/chat/window-metrics.ts`：逐行 rect → 每轮高度；只测不估 | 测量器单测（jsdom 假 rect） |
| 3 | `ChatSurface` 换 reducer + `reconcile()` 循环；删 `setViewport` / pinned 相关；合并 `pageInFlight` / `fillInFlight` 为 `mutating` | 行为对齐测试全绿；`chat-surface-fill-guard` 那 5 条已知红必须转绿 |
| 4 | `scroll-sync` 删掉 `onReachTop` / `onReachBottom` 的补页触发，只留 `isFollowing` 与贴底恢复；余量判据搬到 surface | 补「被动 scroll 不触发补页」用例 |
| 5 | 删 `windowed-messages.ts` 控制器；宿主接口去掉 `loadMoreMessages` / `loadNewerMessages`；`showMessageIndex` 改为 focus + 滚动 | grep 无残留；`npx tsc -b` + 全量 `npm run test` + eslint + `npm run build` |

第 3、4 步只改一边会留下「窗口按像素演进 + 触发按事件补页」的混合态，比现状更难查。

## 参数取值

- `maxScreens = 3`（视口上下各 1 屏缓冲 + 1 屏视口）。理由：一次触控板手势通常 1–1.5 屏。用户未最终拍板，先按 3 落地，改动只需一个常量。
- 扩页粒度 `8` 轮（单次操作上限，不是预算）。
- 滚动中 `MAX_PASSES = 3`；**首屏不限 pass**（无锚点约束，一次性补到预算，否则矮轮次会复现「一点点长出来」）。

## 测试判据（每条都能验「换回旧写法就红」）

| 锁什么 | 用例 | 换回旧写法应红 |
|---|---|---|
| 扩页单调性 | 超预算时 expand 后窗口内容确实增加 | 去掉 `protected` → 红 |
| 不裁视口内轮 | 视口覆盖的轮任意预算下都保留 | 改「超预算就从远端裁」→ 红 |
| 余量驱动 | 一次手势只补到 ≥ 1 屏，再补需真实滚动 | 改回「触顶补 6 轮」→ 红 |
| 自识别 | 补偿写入的 scroll 不触发补页；一帧后同值不误吞 | 去掉一次性或过期 → 红 |
| 隐藏态 | `clientHeight = 0` 时不扩、不报错 | 去掉早退 → 红 |
| 几何不变量 | 随机视口 × 随机轮高：视口 ⊆ 窗口，窗口 ≤ max(3 屏, 视口+1 轮) | 性质测试 |
| 锚点不跳 | 扩页前后锚点行 viewport 偏移不变（±1px） | 沿用 `scroll-owner` 用例 |

现有 33 条 `windowed-messages` 用例里「轮数上限 / 双向驱逐 / pinned」语义变了，**改写不删除**——它们记录的失败场景仍然有效，只是判据换了。

## 不做

高度估算器（v1 有、v2 删）、滞回双阈值、手势状态机 / 方向令牌、虚拟列表库、像素占位、数据层逐出、改锚点 / clamp / 回滚事务。

## 动手前先确认的三件事

1. `docs/design/chat-window-redesign.html` 是最终版（v2，含 v1→v2 修正记录），别照 v1 的 `chat-window-paging-review.html` 做。
2. 装饰层耦合比看上去大：`data-window-start`、`getMessageAt`、`messageIndexOffset` 被 `panel-decoration` / `message-actions` / `turn-navigation` 依赖，工作量按「引用清零」估会少一半。
3. 本仓库有 5 条既有红（`chat-surface-fill-guard` 的布局盒唤醒线），它们是这次重构的直接产物，必须转绿，不许带红上线。
