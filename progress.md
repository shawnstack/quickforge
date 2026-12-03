# Progress

只保留日期最新的一段与 Notes；更早的条目由 `node scripts/archive-harness.mjs` 归档到 `docs/archive/progress/`（按月分文件）。
新的段落加在最上面（时间倒序）。

## 记忆提示词补「开工前看」+ 经验库使用统计（2026-12-02）

- 用户诉求（两轮）：①开启工作记忆后，提示词里要能看出「干活前可以查看工作记忆的内容」「干完一件活可以写工作记忆」；②经验库也应该在干活前去看，并且如果调用了经验库，记录调用时间，据此反馈「这条经验是否需要改进」。
- 定位（结论）：`<working_memory>` 里**写**触发点早就有（`When you feel a task is finished...`），**读**触发点只有半句顺带说明（`listing the folder is the cheapest way to see what is already known`）——没有时机，模型会把目录当成「事后备查的档案」。`<experiences>` 更彻底：只有 `When a task looks familiar, read it yourself`，把触发点交给了模型自己判断「熟不熟」，实际等于不触发。
- 改动（1 个实现文件 `server/system-prompt.mjs`，两块各自成对）：
  - 工作记忆块：新增 `This folder has two moments, one at each end of a task: look before you start, write when you stop.` 与 `Before you start, list it (list_memory_notes, scope "working") and open the notes whose names look related — one left by an earlier session is cheaper than working the same thing out again.`；删掉原来夹在同一句里的 `Open only the notes whose names look relevant`（同一个意思不写两处），「文件名=一句话总结」改成「列表就够判断，不用打开任何文件」。收尾那段原样不动。
  - 经验库块：删掉 `When a task looks familiar, read it yourself with list_memory_notes ...`，换成 `Before you start something that looks like you may have solved it before, list it (list_memory_notes, scope "experience") and open the entries whose names fit — a procedure someone already worked out is cheaper than deriving it again. If none fit, go ahead without them; most tasks need nothing here.`；索引说明保留并加一句「名字就是结论，列表就够决定打开哪篇」。
  - 两块都配了抑制条件（`If nothing looks related, do not browse further` / `If none fit, go ahead without them`）——没有它，每个小任务都会先翻一遍目录，白付一次工具往返。
- 语义取舍：用「值得看一眼」而不是「必须」。这两层记忆大多数任务用不上，写成硬性要求就变成每轮固定一次工具调用；抑制条件就是这个取舍的出口。
- 测试：`tests/server/system-prompt.test.mjs` 从 14 例增到 16 例——工作记忆那组把原来钉 `Open only the notes...` 的断言换成 4 条（timing 句 / `Before you start, list it` / `open the notes whose names look related` / 抑制条件），另新增经验库两例（注入块 + 开工前触发点 + 索引正文不注入 + `（特殊）`/`★` 说明仍在；空库时整段不出现）。**「删掉就红」逐条验证过**：把 timing 句替换成 `TIMING_REMOVED` → exit 1；把经验库触发句替换成 `CUE_REMOVED` → exit 1；两次都随后还原并 `git diff` 确认。
- 验证：system-prompt 16 例 + memory-notes 31 例全过；改动文件 eslint 0；`npm run check:wiki` bad=19（全部既有 DRIFT，新声明的 `system-prompt.mjs` 296 行没进 DRIFT 列表）。
- 文档：`docs/wiki/server/README.md`（working-memory 节写「读/写触发点成对」、注入策略三级改「索引本体不注入」、system-prompt.mjs 段与行数 294→296）、`docs/wiki/README.md`（工作记忆补「名字都不相关就别继续翻」；经验库条目由「只注入扫描生成的 index.md」改成「只给一句指路」）、`docs/architecture/memory-system.zh-CN.md`（§5 注入策略改成「索引本体与正文都不注入」并重写那段理由；新增「读触发点和写触发点必须成对」）。
- 顺手修的既有文档漂移：`a69221a0` 之后代码已不注入经验索引，但 `docs/wiki/README.md`、`docs/wiki/server/README.md:403,711`、`memory-system.zh-CN.md §5` 仍写着「只注入 index.md」。这次动同一处描述，一并改对。
- **②（记录调用时间 + 反馈是否需要改进）已实施**：
  - 存储：SQLite 新表 `experience_reads (name TEXT PRIMARY KEY, read_count INTEGER NOT NULL, last_read_at INTEGER NOT NULL)`，migration 追加为 `BASELINE_VERSION + 3`（schema 22，append-only）。写入是单行 upsert：`read_count = read_count + 1`、`last_read_at = MAX(last_read_at, excluded.last_read_at)`——计数在 SQL 里自增（读旧值再写回会丢一次并发读），时间只前进不后退（晚到的旧时间戳不许盖掉新的）。存聚合不存逐次追加：唯一的消费者是设置页列表，追加会随使用次数无限增长。
  - 写入点：`server/tools/memory-notes.mjs` 的 `toolReadMemoryNote`，仅 `scope === 'experience'` 且读成功后记 `note.name`（规范化后的真名，`x` 与 `x.md` 不会记成两行）；`list_memory_notes` 不记（列目录不代表用过某一条）。记账包在 try/catch 里——SQLite 没初始化时静默跳过，绝不让统计失败影响「读一篇经验」。**dreaming 整理员不计**：`curator.mjs` 的 handler 映射改成 `(params) => toolReadMemoryNote(params, { countUsage: false })`，它每轮为去重会打开很多篇，计进去会把「使用」虚高成「维护」。
  - 为什么不写进经验文件：写盘会改 mtime，而 `buildExperienceIndex()` 按 `updatedAt` 倒序排——「最近读过」会冒充「最近更新」把条目顶到索引最前，属于语义污染。也不写 `settings.json`（整表读写踩 DoD 红线）。
  - 透出与展示：`GET /api/dreaming/experiences` 每条加 `readCount` / `lastReadAt`（没读过是 `0` / `null`，两者含义不同：「没用过」≠「统计还没开始」），一次读全表 join（行数=经验篇数，上限 200）；设置页经验列表第三条元信息显示「用过 N 次 · 上次 X」或「还没被打开过」，i18n 新增 `dreamingExperienceUsage` / `dreamingExperienceNeverUsed`（中英）。
  - **明确不做**「按读取次数自动判定该改进」：读 0 次可能是没再遇到同类问题，读 5 次可能是照着做仍然踩坑；`server/dreaming/prompt.mjs` 现有准则就写着 `Never archive an experience just because it is old. An unused procedure is not a wrong one.`，这条不能推翻。而整理员根本看不到工具调用（`dreaming/collect.mjs` 只投影 user 轮 + 最终回答，`prompt.mjs` 明写 `Tool calls and tool output are not included`），喂给它次数也判不了质量。所以这个数字只给人看。
  - 历史不回填：库里已有约 378 条 `read_memory_note` 调用痕迹，但参数结构不稳定，回填做成一次性脚本比塞进 migration 安全；先不上，需要时再单独做。所以设置页上的次数从这次升级后开始计。
  - 与历史 `dreaming_note_stats`（v18 建、v20 因「已无写入方」删）的差别：这次写入方是 `toolReadMemoryNote` 本身，只要读取还走这个工具就永远有写入方。migration 注释里写了这条依赖，防止将来被同样的理由再删一次。
  - ②的测试：新增 `tests/server/experience-usage-repository.test.mjs` 5 例（首次计数、连读累加、**晚到的旧时间戳不覆盖新的**、空名忽略且条目独立、空表返回空 Map）；`tests/server/memory-notes.test.mjs` 加 3 例（读经验记一次并用规范化名、读工作记忆不记、`countUsage: false` 不记）；`tests/server/routes/dreaming.test.mjs` 加 1 例并补 0/null 断言；`tests/frontend/dreaming-experiences-pager.test.ts` 加 1 例（用过显示次数、没用过显示「还没被打开过」）；`tests/server/sqlite-storage-foundation.test.mjs` 的表清单加 `experience_reads`。**「删掉就红」验证过**：把 `recordRead` 调用替换成 `undefined` → memory-notes 用例报 `expected [] to deeply equal [...]`。
  - ②的验证：定向 10 个文件 128 例全过；`npx tsc -b` 通过（24s）；改动文件 eslint 0；`check:wiki` bad=19。全量 `npm run test`：6807 例里 **32 红 / 6773 绿 / 2 跳过**，红与上一轮基线同名同数（全是既有未落地线：fill-guard 5、tool-message 1、positioned-actions 5、rollback-adoption 3、server-agent 3、workbench 2、workbench-screensaver 2、lazy-materialize 9、session-state-worker 1、definitions 1、workspace 1），本次新增 12 例全绿、绿数正好 +12。
- **②踩到的两个坑（都已修，全量测试第二次才暴露）**：
  - `tests/server/sqlite-legacy-upgrade.test.mjs` 用 `SELECT version, name FROM schema_migrations`（无 `ORDER BY`）对账迁移行。`schema_migrations` 是 `version INTEGER PRIMARY KEY` + `name TEXT NOT NULL UNIQUE`，优化器用 **name 的唯一覆盖索引**回答这个查询，返回的是名字字母序。以前三条迁移的名字（baseline / drop_dreaming_note_stats / session_messages_turn_starts）恰好两种顺序一致，所以一直绿；`experience_reads` 按字母排在 `session_messages_turn_starts` 前面才把它暴露成 18 条红。修法：查询加 `ORDER BY version`（顺序不是被测行为，版本连续才是），并把 `experience_reads` 补进 `BASELINE_TABLES`。**教训：断言整表行序时必须自己写 ORDER BY，别指望表和索引的默认返回顺序。**
  - `memory-notes.mjs` 一开始在顶层静态 `import` 使用统计仓库，连带把 `sqlite/database.mjs` 拉进模块图，而后者顶层就执行 `logger.child({ component: 'sqlite' })`——`tests/server/routes/agent.goal.test.mjs` mock 的 logger 没有 `child`，于是 8 条用例在 import 阶段就炸了（`logger.child is not a function`）。改成在记账那一刻动态 `import()`：笔记是纯文件，读它不该因为「SQLite 那条依赖链在当前进程里加载不了」而整个模块起不来；顺带让记账失败被 `catch` 吞掉这件事真正成立（静态 import 失败时 catch 根本接不住）。
- 顺手改对的过时文案：`dreamingExperienceIndexDescription`（中英）原来写「这就是每次会话在系统提示词里看到的内容」——索引早已不注入，改成「每次读取时由目录扫描生成；系统提示词里只写它在哪，用到时再按需打开」。

## Notes

- 与本 feature 无关的在途改动未处理。
- 数据层暂不逐出：要封顶内存，逐出尾部必须和「下一次 append 遇到 gap」一起设计（现在会走整段重拉）。
- `docs/architecture/render-memory-and-attachment-boundary.zh-CN.md` §3 曾写「2026-11-27 起已落地 + 逐出」，但那一版实现不在本工作区；本轮按现状重写该节。
- 工作区另有若干测试编码了未落地的设计（fill-guard 的布局盒唤醒、turn index、`loadMoreMessages` 返回类型），本轮未处理，避免扩大范围。
- 轮次导航只处理了后台命令通知；goal 续跑提示（`metadata.quickforgeGoalRun`）仍占一格（它仍渲染、只是 CSS 隐藏）。用户这次只报 `<task-notification>`，要一并处理改同一处加 `isGoalInternalUserMessage` 即可。
- 回滚完整性核查（2026-12-01，用户追问「都回滚了么」）：聊天区分页与上翻反馈**无残留**——`older-page.ts`、`OlderMessagesLoader.tsx` 已删，`loadOlderMessages`/`hasOlderMessages`/`olderExhausted`/`olderMessagesLoading`/`.qf-message-row-fresh` 在 `src` 全无命中，`server/` 也无分页端点（只剩重试用的 `fromSeq`，属另一功能）。四处非本次范围的残留，均不影响聊天行为：① `ConversationTraceView.tsx` 的 `hasOlderMessages`/`onLoadOlderPage`/`messageOffset` 属轨迹视图（`ab31b218`）预留接口，`AppMain` 从未传过（`git log -S onLoadOlderPage -- AppMain.tsx` 无结果），按钮一直不显示——**2026-12-01 经用户确认已作为死代码清掉**（连同 `loadingOlder`/`loadOlder`、按钮 JSX、i18n 死键 `trace.loadEarlierMessages`）；② `windowed-messages.ts` 的 eviction/`restoreEviction()` 是 v2.5.0 就有的窗口预算裁剪，不是分页；③ `chat-surface-fill-guard.test.ts`、`server-agent-rollback-adoption.test.ts` 里留着分页时代的夹具与 `agent.hasOlderMessages` 断言——用 `git worktree` 在 `fb225b44` 上跑同一批是**完全相同的 8 条红**，与回滚无关（属「布局盒唤醒」「回滚偏移采纳」两条未落地线）；④ `docs/wiki/src/hooks/README.md` 仍写「按需分页后…换算只经 `src/lib/message-coordinates.ts`」，而该文件已不存在，是更早就过时的描述（`check:wiki` 既有 DRIFT）。本条记录未提交。

