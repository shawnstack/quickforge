---
name: inline-cards
description: 完整参考如何在 QuickForge 对话正文里编写 <card> 内联展示卡片（指标、占比、趋势、条形、区间条、时间线、进度、标签页、轮播、拼贴、翻卡、分步阅读）、本地公式计算（{formula}/<calc>/<when>/计算曲线）与交互表单/滑块/评分/清单/分页卡片，含全部属性与图标表。
metadata:
  displayName: Inline Cards
  version: 1.2.0
  tags:
    - inline-cards
    - ui
    - charts
    - forms
---
# 写卡片

卡片直接写在回复正文里，用 `<card>…</card>` 包住；前后的文字照常是气泡，界面按你写的顺序显示（气泡 → 卡片 → 气泡）。卡片是回复的一部分：气泡说结论、背景和下一步，不复述卡片里已经写出的内容。

```markdown
<card title="标题" subtitle="副标题（可选）" badge="状态（可选）" tone="info">
...
</card>
```

- `title` 是标题；不写时卡片内第一行 `# 标题` 当标题，它后面一行普通文字当副标题。
- `badge` 是标题旁的短状态词，`tone` 是它的语气：`success`、`info`、`warning`、`danger`、`neutral`。
- 卡片内照常写普通 Markdown：段落、列表、加粗、链接、行内代码、代码块、GFM 表格、单独一行的 `---`、单独一行的 `![说明](https://...)` 图片。
- 写法上的小错不吃亏：不认识的属性会忽略，漏了 `</card>` 会在下一张卡片前、半截标签处或回复结尾自动收口，解析不了的部分当普通文字显示；单张卡片超过 200 个组件或 100 KB 等校验不通过时会按只读显示。

## 展示组件

模型只声明「内容是什么」，字号、配色、间距和手机排版由界面统一决定。

### 关键数字 `<stat>`

要一眼看到的 2–4 个核心数字。连着写几个自动横排成一行（窄屏换行）。

```xml
<stat label="本月支出" value="14,860 元" note="较上月 -6.2%" tone="good" />
<stat label="待结金额" value="2,250 元" note="3 笔异常" tone="bad" />
<stat label="本周订单" value="1,240" unit="单" note="较上周 +8%" tone="good" trend="1120,1180,1200,1240" />
```

| 属性 | 必填 | 说明 |
|---|---|---|
| `label` | 是 | 小灰字指标名 |
| `value` | 是 | 主数字，可带单位 |
| `note` | 否 | 下方一行小字；也可以写在标签正文里 `<stat ...>说明</stat>` |
| `unit` | 否 | 单位，和 `value` 分开写时用 |
| `tone` | 否 | `good`（好）、`bad`（坏）、`neutral`（中性，默认），只影响数字颜色 |
| `trend` | 否 | 近几期的数，用逗号隔开（如 `trend="12,15,11,18"`），数字下面画一条小走势线；少于 3 个点不画，要看更长的走势就用 `<trend>` |

适合：几个要对比着看的数、完成情况、和目标的差距。有近几期的数、想顺手看出在涨还是在跌，加上 `trend`。不适合：一段解释、带很多条件的数——那是气泡里的话。

### 状态徽标 `<badge>`

一个短词加语义色，表示状态，不做装饰。可以单独放、写在 `<card badge="…">` 的标题旁、写在 `<item>` 右侧、或放进表格单元格。

```xml
<badge tone="success">已完成</badge>
<badge tone="info">进行中</badge>
<badge tone="warning">待确认</badge>
<badge tone="danger">失败</badge>
<badge>已跳过</badge>
```

`tone`：`success`、`info`、`warning`、`danger`、`neutral`（默认）。文字写在标签正文里；自闭合时写 `<badge text="已完成" tone="success" />`。

写在列表项、段落、表格单元格里的文字后面时，徽标就跟着那段文字排在同一行，不用为它单独起一行：

```markdown
- 血常规：<badge tone="success">正常</badge>
- 狂犬疫苗：<badge tone="warning">下月到期</badge>

| 检查项 | 结果 |
| --- | --- |
| 体重 | 5.6 kg <badge tone="warning">建议控食</badge> |
| 血常规 | <badge tone="success">正常</badge> |
```

### 条目行 `<item>`

一组同类的东西：清单、订单、文件、候选人、待办项。连着写几个自动编成列表，条目间加细线。

```xml
<item icon="doc" title="PO-1104 办公耗材" sub="实收少 2 箱碳粉" badge="差额 -1,180 元" tone="danger" />
<item icon="file" title="Q3 报价单.pdf" sub="华盛包装 · 含税含运费" value="4.80 元/个" />
<item icon="alert" title="冷链账单异常" sub="多计夜间加急费 420 元">
  <button action="dispute">发起核对</button>
</item>
```

| 属性 | 必填 | 说明 |
|---|---|---|
| `title` | 是 | 条目主标题；也可写在标签正文里 |
| `sub` | 否 | 标题下一行小字 |
| `icon` | 否 | 左侧线性图标，用下列名字（见下） |
| `thumb` | 否 | 左侧缩略图，`https://` 地址；和 `icon` 二选一 |
| `badge` + `tone` | 否 | 右侧徽标 |
| `value` | 否 | 右侧数字或短值 |
| 子 `<button>` | 否 | 右侧一个按钮 |

**右侧只能放一样：`badge`、`value`、子 `<button>`、`rating` 四选一。** 两样都写时只显示第一样。

可用 `icon`：速查里的 8 个最常用：`check`、`alert`、`clock`、`user`、`doc`、`file`、`star`、`info`；其余：`folder`、`table`、`code`、`globe`、`mail`、`cal`、`bell`、`lock`、`key`、`server`、`chart`、`tasks`、`image`、`dl`、`retry`、`book`、`term`、`bulb`、`layers`、`archive`、`storage`、`backup`。不在表里的名字会被忽略。

### 阶段进度 `<progress>`

表达确定步骤走到哪一步，或确定的完成计数。没有依据的百分比不画。

```xml
<progress label="发版流程" steps="构建|冒烟测试|灰度|全量" current="2" />
<progress label="订单核对" value="23" total="28" />
```

| 属性 | 说明 |
|---|---|
| `label` | 进度标题 |
| `steps` + `current` | 步骤模式：步骤名用 `|` 分隔，`current` 是当前步（从 1 起，或写步骤名）；前面的算完成 |
| `value` + `total` | 计数模式：已完成数和总数 |

两种模式二选一。几件事各做到哪、而不是一条线上的步骤时，用 `<item>` 加 `badge` 更清楚。

### 占比 `<share>`

表达几样东西加起来是一个整体，要看各占多少（比如预算构成、时间分配、空间划分、客群组成）。支持环形（`ring`，默认）和分段横条（`bar`）两种画法；颜色由卡片按顺序固定分配，百分比由卡片按数值自动计算，你把原始数值照样写上就行（直接写百分比也可以）。超过 8 项时，前 7 项单独列出，其余自动合成「其他」。

```xml
<!-- 环形（默认）：左边环中间显示总数，右边图例 -->
<share title="温室展区面积" unit="㎡" total-label="总面积">
  <part label="热带雨林馆" value="620" />
  <part label="多肉沙生区" value="280" />
  <part label="兰花育苗室" value="180" />
  <part label="蕨类阴生区" value="120" />
</share>

<!-- 分段横条：顶部一条切开的色条，下方图例带小字与百分比 -->
<share style="bar" unit="课时">
  <part label="打版与裁皮" value="6" sub="认识植鞣革与下料" />
  <part label="双针手缝" value="10" sub="斩距控制与收针" />
  <part label="边油与打磨" value="4" sub="多层封边处理" />
</share>
```

`<share>` 属性：

| 属性 | 必填 | 说明 |
|---|---|---|
| `style` | 否 | `ring`（环形，默认）或 `bar`（分段横条；每项要配小字说明时横条更宽裕） |
| `title` | 否 | 这一块占比的小标题（卡片已有主标题时可省略） |
| `unit` | 否 | 数值的单位（如 `元`、`㎡`、`课时`、`%`） |
| `total-label` | 否 | 环形中间总数下面的一行小字（如 `总面积`；不写默认显示「总计」） |

`<part>` 属性：

| 属性 | 必填 | 说明 |
|---|---|---|
| `label` | 是 | 这一类的名字 |
| `value` | 是 | 非负数值（整数、小数、千分位或带 `%` 的百分比都可以）；数值不是数、为负数或全为 0 时不画图，按条目列出 |
| `sub` | 否 | 名字下方的一行小字说明 |

和关键数字、条目、表格怎么分：
- **用 `<share>`**：各项合起来构成同一个整体（总和有意义），用户关心「各占多少」；没有依据的比例不画。
- **用 `<stat>`（关键数字）**：单独几个要一眼看到的指标（如温度、完成率、营收），彼此并不相加。
- **用 `<bars>`（条形）**：几样各自独立的数放在一起比大小（几个人各自的成绩、几家供应商的报价），或按大小排成排行。
- **用 `<trend>`（趋势）**：同一个指标随时间变（一款指标随时间的变化）。
- **用表格或 `<item>`**：要按同样的几个方面逐项看（价格、尺寸、状态一起看），或者只有一个单独的比例。

### 趋势 `<trend>`

一个数随时间怎么变：按天、按周、按月的数字，画成折线（`line`，默认）或柱子（`bar`）。横轴的标签和纵轴的刻度由卡片算，你只把标签和数值照原样写上。

```xml
<trend title="夜场预约人次" unit="人次" labels="周一|周二|周三|周四|周五" values="86|74|92|101|168" />

<trend style="bar" unit="杯" labels="第1周|第2周|第3周">
  <series label="白班" values="620|655|611" />
  <series label="晚班" values="380|420|455" />
</trend>
```

`<trend>` 属性：

| 属性 | 必填 | 说明 |
|---|---|---|
| `labels` | 是 | 横轴的时间标签，用 `|` 隔开；点和标签一一对应 |
| `values` | 一条线时必填 | 数值，用 `|` 隔开，和 `labels` 一样多；数值照原样写（数字、小数、负数都可以） |
| `style` | 否 | `line`（折线，默认）或 `bar`（柱子） |
| `unit` | 否 | 数值的单位 |
| `title` | 否 | 这一块的小标题 |

几条线一起比：每条线写一个子 `<series label="名字" values="…" />`，一到三条，多于一条时自动带图例。

只有一两个点的、数值不是数的，不画图，照条目列出，卡片也会告诉你哪里可以改。

适合：一个指标随时间的走势，比如每天的客流、每周的用量、每月的营收、每次测量的温度。不适合：只有一两个时间点、一句话就说清的变化（放进气泡或 `<stat>`）；要点出每个点的准确数字、还要看别的列（用表格）。

### 条形 `<bars>`

几样各自独立的数放在一起比大小：它们不组成一个整体，只是放在一起看谁高谁低。横向条形，名字一行、数值一行，可以按大小排成排行。

```xml
<bars title="暑期活动报名" unit="人" sort="desc">
  <part label="亲子木工入门" value="42" sub="周六上午 · 还有 8 个名额" />
  <part label="拉坯与手捏陶艺" value="36" sub="周三晚 · 还有 4 个名额" />
  <part label="社区街拍摄影" value="28" sub="周日下午 · 还有 2 个名额" />
</bars>
```

| 属性 | 必填 | 说明 |
|---|---|---|
| `title` | 否 | 这一块的小标题 |
| `unit` | 否 | 数值的单位 |
| `sort` | 否 | `desc`（从大到小）或 `asc`（从小到大）；不写时按你写的顺序 |

子标签 `<part>` 的属性同占比：`label`（名字）、`value`（数值）、`sub`（名字下面一行小字）。数值可以是负数（比如盈亏里的亏损），负数的条从零轴往左画；数值不是数、或者全是 0 时，不画图，照条目列出。

适合：几样各自独立的数比大小（各片区盈亏、各家报价、各项报名人数），或要一眼看出排行。不适合：各项加起来是一个整体（用 `<share>`）；还要按同样的几个方面逐项看（用表格）。

### 时间线 `<timeline>`

几件事按时间先后发生，每件一两句，竖着排下来。适合汇报经过：一次事故怎么处理的、一次搬迁经过了哪些节点、一件事到今天的进展。

```xml
<timeline title="发生了什么">
  <event time="20:12" title="灰度组出现 5xx" sub="约 3% 的请求失败" tone="danger" />
  <event time="20:26" title="停掉灰度" sub="把 5% 的流量切回上一版" tone="active" />
  <event time="20:57" title="全量并复核" sub="失败率回到发布前的水平" tone="success" />
</timeline>
```

| 属性 | 必填 | 说明 |
|---|---|---|
| `title` | 否 | 这一块的小标题 |

子标签 `<event>` 的属性：

| 属性 | 必填 | 说明 |
|---|---|---|
| `time` | 是 | 什么时候发生的；日期、时刻、第几天都行，照原样显示 |
| `title` | 是 | 发生了什么；也可以写在标签正文里 |
| `sub` | 否 | 标题下一行的一两句说明 |
| `tone` | 否 | 这个节点的状态色：`success`、`active`、`warning`、`danger`、`neutral`（默认） |

和进度怎么分：**进度**讲的是固定的几步走到了第几步（`<progress>`）；**时间线**讲的是什么时候发生了什么，不要求有固定的几步。和条目怎么分：条目是一组同类的东西，不强调先后；时间线按时间排下来。

### 提示框 `<callout>`

一段需要特别注意的提醒或风险说明。

```xml
<callout tone="warning" title="不可撤销">
删除归档后，30 天前的明细将无法找回。
</callout>
```

`tone`：`info`（默认）、`success`（成功）、`warning`（提醒）、`danger`（风险）；`title` 可选。正文里可以写 Markdown。

### 表格、分割线、图片

直接用标准 Markdown：GFM 表格（数字列自动右对齐，单元格里可以写文字、`<badge>`，或者「文字 + 徽标」混着写）、单独一行的 `---`、单独一行的 `![说明](https://...)`（只接受 `https://`）。宽表在手机上可以在框里左右滑，右边还有列时边上会渐隐提示。

表格适合几样东西按同样几个方面比；超过四五列或单元格要写长句时，改成 `<item>` 列表或气泡里说。

### 分栏 `<columns>`

并排对比少量内容（手机上自动竖排）。

```xml
<columns weights="2 1">
<col>
左栏内容
</col>
<col>
右栏内容
</col>
</columns>
```

`weights` 可选，用空格分隔各栏权重，默认等宽。

### 折叠 `<details>`

默认收起的次要细节（明细、长日志）；写 `<details open>` 默认展开。

```xml
<details>
<summary>查看 3 笔差异明细</summary>
这里放详细说明或表格。
</details>
```

## 交互组件

输入控件直接写在 `<card>` 里，不用另包 `<form>`（写了 `<form name="…">…</form>` 也认）。每个控件写一个不重复、看得懂的 `name`。

交互卡片分三种，按有没有回话按钮来分（`url` 链接按钮不算）：

- **问题卡**：改字段只更新值。回话按钮提交整卡当前值，链接只导航。保存和定格由接入方决定。
- **活卡片**：放字段但不放回话按钮，供用户自己调整。
- **快捷提问**：只有一道单选，且无其他字段或回话按钮时，用户点选即答。

```xml
<!-- 活卡片示例 -->
<card title="阳台多肉换盆准备">
<toggle name="soil" label="颗粒土与泥炭按 7:3 拌好" />
<toggle name="pot" label="陶盆底孔垫好防漏网" />
<input name="note" label="顺手记一句" placeholder="例如：哪盆根系需要修剪" />
</card>

<!-- 快捷提问示例：只有一道单选且没按钮，选项就是按钮 -->
<card title="周末摄影外拍去哪">
<choice name="spot" label="挑一个地方" options="植物园温室|老码头仓库|江边芦苇滩" />
</card>
```

### 输入框 `<input>`

```xml
<input name="city" label="出发城市" placeholder="如：上海" required />
<input name="budget" label="预算（元）" type="number" min="100" max="50000" default="3000" />
<input name="note" label="补充说明" type="multiline" placeholder="可选" />
```

`type`：`text`（默认）、`multiline`、`number`。**不能写 `type="password"`**：密码和密钥这类值交给插件的卡片收（比如密码管理插件），不经过你。

### 选择 `<choice>`

```xml
<choice name="plan" label="选择方案" options="方案甲|方案乙|方案丙" default="方案甲" required />
<choice name="channels" label="通知渠道" options="邮件|短信|应用内" default="邮件|应用内" multiple />
<choice name="other" label="其他" options="无|有" allow-custom placeholder="自己写一句" />
```

- 选项用半角 `|` 分隔；`default` 是默认选中的（多选写多个）。
- `multiple`：多选；`allow-custom`：允许不选预设项、自己写一句。
- `display="chips"` 画成圆角小块、`display="dropdown"` 画成下拉；不写时选项少画出来、多了自动下拉。
- 也认 `<option value="…">文字</option>` 子标签写法。

### 日期与时间

```xml
<date name="start" label="开始日期" default="2026-12-20" required />
<time name="at" label="提醒时间" default="09:30" />
<datetime name="deadline" label="截止时间" />
```

### 开关 `<toggle>`

```xml
<toggle name="notify" label="处理完成后通知我" checked />
```

### 按钮 `<button>`

相邻的按钮自动成组。提交时带上整张卡片的当前字段值。

```xml
<button primary submit>确认报名</button>
<button>暂不参加</button>
<button ghost>查看说明</button>
<button danger>取消预约</button>
<button url="https://example.com/report">打开原文</button>
```

| 属性 | 说明 |
|---|---|
| `primary` / `danger` / `ghost` | 层级：主按钮 / 危险 / 文字按钮；都不写是次要按钮 |
| `submit` | 提交前校验必填、范围和日期时间字段 |
| `url` | 打开链接，推荐完整 HTTPS 地址 |
| `action` | 点了以后随回执一起传回的动作名（条目里的按钮还会带上条目标题，同名按钮也能分清） |

一张卡片最多一个 `primary`；按钮文字写成明确的动作（「锁定这家」「确认报名」），不写「确定」「好的」。

## 切换、查看和回答

把新增容器放在卡片根级。新结构最深 4 层，整卡最多 200 个节点、100 KiB。tab、slide、flash、区间 part 和内嵌按钮也计数。字段与动作不完整时卡片会转为只读。布尔属性可裸写，用 true/1 开启，false/0 关闭。

### 只读视图和自测

```xml
<card title="进度记录">
<tabs label="范围">
  <tab label="全部"><item title="已完成" value="6"/><item title="待办" value="2"/></tab>
  <tab label="待办"><item title="核对原文"/><item title="确认时间"/></tab>
</tabs>
</card>
<card title="复习">
<flashcards title="词义">
  <flash front="current" back="当前的" hint="与时间有关"/>
  <flash front="previous" back="先前的"/>
</flashcards>
</card>
```

- tabs 写 2–6 个 label 各异的 tab，各写 1–24 个静态块。直接写出各面板的 Markdown、表格、指标、图表或无动作的条目和提示框。字段、按钮放在面板外，面板内不放折叠、布局或其他切换容器。
- flashcards 放 2–30 个 flash。front 和 back 各限 500 字。hint 可选，最多 160 字。切换、翻面、标记和重来都在本地，不交回答案。

### 勾选、数值和分页

```xml
<card title="准备工作">
<checklist title="已完成">
  <toggle name="read" label="读原文" checked/>
  <toggle name="verify" label="核对数字" hint="对照原表"/>
</checklist>
<toggle name="notify" label="提醒我"/>
</card>
<card title="调整" paged>
<choice name="kind" label="类别" options="A|B" allow-custom required/>
<slider name="amount" label="用量" min="0" max="10" step="0.5" unit="g" default="2"/>
<rating name="result" label="评分" required/>
<button primary submit action="save" hint="提交后生成建议">保存偏好</button>
</card>
```

| 写法 | 取值和行为 |
|---|---|
| checklist | 2–30 个直接 toggle，需 name 和 label。恢复初始勾选只恢复本组的 checked，reset="false" 隐藏恢复按钮。普通开关不联动，单项退为开关。也可放进普通表单。 |
| slider | 默认 min=0、max=100、step=1。max 和 default 要落在以 min 为起点的 1–10000 格刻度上。缺省取 min。unit 仅供显示。十进制绝对值最多 10⁹，最多 6 位小数，错位不会取整。 |
| rating | 1–5 整星。default 可省略，未评或清除后为空串，required 时提交前要评分。两种数值输入都交回数字，可直接放在卡片、普通表单或折叠项内。 |
| card paged | 2–20 道直接题，末尾一个显式 submit 回话按钮。支持上面的字段和 input、date、time、datetime、toggle。每题有题干。翻页保值，末页一次提交。普通长表单保持原布局。 |

分页也可用末尾唯一的 `<form name="survey" paged>`，前面可写只读说明。两种分页写法选一种。新字段 name 为 1–64 字，全卡唯一，避开表单名、首尾空白、控制字符、__proto__、prototype、constructor 和 __custom 后缀。toggle、button、slider、rating 可加简短 hint。用户按回话按钮会交回整卡并定格，链接只导航。

### 比较、状态和范围

```xml
<card title="检查">
<stats layout="grid">
  <stat label="通过" value="12" icon="check" badge="完成" badge-tone="success"/>
  <stat label="耗时" value="3" unit="s" icon="clock"/>
</stats>
<item title="变化" value="−4%" value-sub="少 1 秒" value-tone="good"/>
<item title="体验" rating="4.8"/>
<bars mode="range" unit="ms">
  <part label="上午" min="3" max="9" sub="120 次"/>
  <part label="下午" min="4" max="7"/>
</bars>
<details controls subtitle="3 条"><summary>日志</summary>全部完成。</details>
<details><summary>下一步</summary>复核。</details>
<callout tone="success" title="完成" badge="通过" badge-tone="success">已恢复。
<button action="inspect">查看详情</button>
</callout>
</card>
```

- stats 只包 2–6 个 stat，layout 仅 grid，可省。也可放在 tab。裸 stat 仍横排。icon 用上面的图标名。badge-tone 与标题徽标同义。value-sub 和 value-tone 依赖 value，颜色取 good、bad 或 neutral。条目右侧冲突按 badge、value、button、rating 顺序保留一项。
- callout 可在正文末尾放一个直接按钮。连续 details 自动成组，首项 controls 提供全部展开和收起，open 默认关闭。
- 区间 bars 用 2–30 个 part。端点精度同 slider，min ≤ max。等值画点，错误区间退文字，省去 sort 和 value。图表自动显示探测值。

### 图片

```xml
<card title="款式">
<carousel title="比较">
  <slide title="轻便" cover="https://example.org/a.jpg" alt="正面" source="图册" subtitle="小号" value="¥80" rating="4.5" badge="新" points="轻|薄">
    <button action="pick">选这款</button>
  </slide>
  <slide title="经典" cover="https://example.org/b.jpg"><button url="https://example.org/b">看详情</button></slide>
</carousel>
<collage>
![正面](https://example.org/front.jpg)
![背面](https://example.org/back.jpg)
</collage>
</card>
```

carousel 放 2–10 个 slide。title 和 cover 必填，alt 默认标题。source 最多 32 字。points 用竖线分 1–3 条，每条最多 80 字。末尾可放一个按钮。slide 和 item 的静态 rating 是 0–5，最多一位小数。collage 放 2–12 行单独的图片。连续图片自动拼贴，用独立的 --- 隔开可逐张展示。灯箱和滑动只在本地。图片和内嵌链接用完整 HTTPS 地址，省去账户信息。无效链接不可点，链接不要混写 action 或 submit。

## 本地计算与分步阅读

引用同卡具名字段。根级 `<calc>` 定义唯一中间量。用字母或下划线开头，后接字母、数字或下划线，最多 64 字符，避开关键字、函数名和 `__custom` 后缀。表达式用花括号包住，普通正文须引用已声明的名称。空值或计算出错显示 —。接入方可以关闭计算，密码字段会让整卡停止计算。

```xml
<card title="费用估算">
<slider name="n" label="数量" default="20" />
<calc name="cost" value="{n*2}" />
<stat label="合计" value="{cost}" />
<when test="{cost >= 30}"><callout>可用折扣 <badge tone="success">符合条件</badge></callout></when>
<trend x="n" from="0" to="100" points="40"><series label="费用" value="{cost}" /></trend>
</card>
```

```xml
<card title="读图步骤">
<steps initial="1">
<step title="坐标">核对两轴单位。</step>
<step title="变化">比较首尾两点。</step>
</steps>
</card>
```

支持算术、比较（`== != < > <= >=`，不能连写，区间写成 `1 < x && x < 10`）、`and`、`or`、`not`、`条件 ? 是 : 否` 及函数 `min max round floor ceil abs sqrt pow exp ln log10 sum avg if`。`round(x, 位数)` 的位数取 −10 到 10 的整数。单式最多 500 码元，全卡最多 200 个公式槽。曲线横轴用滑块、评分或数字框，端点须合法，1–3 条系列，每条 2–100 个样点。只在本地计算，不接脚本、网络和外部钩子。

`when` 和 `steps` 都放在根级。每组 2–10 步，每步有标题。每步或条件块放 1–24 个纯展示组件，字段、动作、链接、图片、开关和其他容器放在外面。题干、控件、回执标题和地址保持静态。行内徽标也可写成 `<badge text="就绪" />`。

## 什么时候写卡片

- 先看信息形状：有能单独认出、看状态或接着操作的东西，或几样东西要按同样几个方面比，才做成卡片；一句话能说清的，就是一句话。
- 让用户看完内容就能操作，把选项和相关信息放在一起。

- 徽标和颜色只表达状态；一张卡保持聚焦。汇报结果里要一眼看清的数字、状态、对比放进卡片，和气泡写在同一条回复里；大段分析和长报告不往卡片里塞，用户要留存或细读的完整材料写成文件或页面，结果照样在回复里讲清。
- 密码、密钥这类值不放进你写的卡片。
