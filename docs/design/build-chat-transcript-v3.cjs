// 从设计稿生成带图的 HTML（一次性脚本，不进构建）。
// 图不是手写坐标：每张图是一组「块 + 箭头 + 标注」的声明，这里负责排版、转义、校验。
const fs = require('node:fs')
const path = require('node:path')

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const SANS = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif'
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace'

// 一张图 = 若干行；每行是一个或多个格子。
// 格子：{ w, title, lines[], kind: 'keep'|'new'|'rewrite'|'plain'|'bad', mono }
// kind 决定边框样式（实线=已有、蓝虚线=新建、红虚线=重写）。
function diagram(rows, { width = 880, gap = 14, pad = 18 } = {}) {
  const colors = {
    keep: { stroke: 'var(--ok)', dash: '', title: 'var(--ok)' },
    new: { stroke: 'var(--accent)', dash: '6 5', title: 'var(--accent)' },
    rewrite: { stroke: 'var(--warn)', dash: '6 5', title: 'var(--warn)' },
    plain: { stroke: 'var(--line)', dash: '', title: 'var(--fg)' },
    bad: { stroke: 'var(--bad)', dash: '', title: 'var(--bad)' },
  }
  const LINE_H = 20
  const BOX_PAD = 12
  let y = pad
  const out = []
  const inner = width - pad * 2
  const issues = []
  for (const row of rows) {
    if (row.note) {
      out.push(`<text x="${pad}" y="${y + 14}" font-size="12.5" fill="var(--muted)">${esc(row.note)}</text>`)
      y += 26
      continue
    }
    if (row.arrow) {
      const x1 = typeof row.arrow === 'number' ? row.arrow : pad + 40
      out.push(`<line x1="${x1}" y1="${y}" x2="${x1}" y2="${y + 22}" stroke="var(--muted)" stroke-width="1.3" marker-end="url(#arw)"/>`)
      if (row.label) out.push(`<text x="${x1 + 10}" y="${y + 15}" font-size="12" fill="var(--muted)">${esc(row.label)}</text>`)
      y += 34
      continue
    }
    const cells = Array.isArray(row) ? row : [row]
    const totalW = cells.reduce((a, c) => a + c.w, 0) + gap * (cells.length - 1)
    if (totalW > inner) issues.push(`row too wide: ${totalW} > ${inner}`)
    const boxH = BOX_PAD * 2 + LINE_H * (1 + (cells[0].lines?.length ?? 0))
    let x = pad
    for (const c of cells) {
      const k = colors[c.kind ?? 'plain']
      const fill = c.fill ?? 'var(--paper)'
      out.push(`<rect x="${x}" y="${y}" width="${c.w}" height="${boxH}" rx="7" fill="${fill}" stroke="${k.stroke}" stroke-width="1.4"${k.dash ? ` stroke-dasharray="${k.dash}"` : ''}/>`)
      const tx = x + BOX_PAD
      let ty = y + BOX_PAD + 14
      if (c.title) {
        out.push(`<text x="${tx}" y="${ty}" font-size="13.5" font-weight="600" fill="${k.title}">${esc(c.title)}</text>`)
        ty += LINE_H
      }
      for (const ln of c.lines ?? []) {
        if (!ln) { ty += LINE_H; continue }
        const mono = c.mono || /^\$ |[{}\[\]]/.test(ln)
        if (ln.length * (mono ? 7.2 : 12.5) > c.w - BOX_PAD * 2 - 4) issues.push(`line too long for w=${c.w}: ${ln}`)
        out.push(`<text x="${tx}" y="${ty}" font-size="${mono ? 12 : 12.5}" ${mono ? `font-family="${MONO}"` : ''} fill="var(--muted)">${esc(ln)}</text>`)
        ty += LINE_H
      }
      x += c.w + gap
    }
    y += boxH + 12
  }
  return { svg: `<svg viewBox="0 0 ${width} ${y + pad - 12}" xmlns="http://www.w3.org/2000/svg" font-family="${SANS}" role="img">\n<defs><marker id="arw" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="currentColor"/></marker></defs>\n${out.join('\n')}\n</svg>`, issues }
}

const figures = {}

figures.layers = diagram([
  [{ w: 300, title: '输入区', kind: 'keep', lines: ['文字 · 附件 · 草稿', '状态存在 React 之外', '已做，不动'] },
   { w: 544, title: '消息区', kind: 'plain', lines: ['只接收「消息快照」这一个输入；输入框的任何状态不走这条路'] }],
  { arrow: 640, label: '发送' },
  [
    { w: 560, title: '窗口层：哪些轮在页面里', kind: 'rewrite', lines: ['记「已经挂到哪」：补 8 轮 → 量一次 → 不够再补', '补多少看像素，不估算；裁剪只裁远端旧轮', '滚动位置只有一个写入者'] },
    { w: 284, title: '', kind: 'plain', lines: ['上一轮已定稿', '五步待执行'] },
  ],
  [
    { w: 560, title: '行层：每一行画到什么程度', kind: 'new', lines: ['外壳常驻：高度、锚点、装饰层要的节点', '内容按需：进入「可视区 ± 1 屏」才画', '过程组：摘要常驻，详情展开才生成', '工具详情：折叠时不生成', '命令输出：先结尾一段，点击才加载全部'] },
    { w: 284, title: '已有，保留', kind: 'keep', lines: ['行与行互不重画', 'Markdown 定稿缓存', '滚动锚点事务'] },
  ],
], { width: 920 })

figures.offscreen = diagram([
  { note: '一条长对话，从上往下滚。浅色 = 画了内容，白色 = 只有外壳' },
  [{ w: 260, kind: 'plain', fill: 'var(--soft)', lines: ['第 31 轮', '文字 + 代码块', '（已画）'] },
   { w: 260, kind: 'plain', fill: 'var(--soft)', lines: ['第 32 轮', '三条工具调用', '（已画）'] },
   { w: 260, kind: 'plain', fill: 'var(--soft)', lines: ['第 33 轮', '（已画）'] }],
  { note: '—— 屏幕下沿再往下 1 屏：到这里为止都画 ——' },
  [{ w: 260, kind: 'new', lines: ['第 34 轮', '（外壳，高度记住）'] },
   { w: 260, kind: 'new', lines: ['第 35 轮', '（外壳）'] },
   { w: 260, kind: 'new', lines: ['第 36 轮', '（外壳）'] }],
  { note: '再往下：轮本身不在页面里（窗口层管）' },
])

figures.toolcard = diagram([
  { note: '现在：折叠只是藏起来' },
  [{ w: 480, kind: 'bad', title: '▸ 读取 src/app.ts                        0.3s', lines: ['输入   <pre>…</pre>        已生成，看不见', '输出   <pre>…3000 行…</pre>  已生成，看不见'] }],
  { note: '新设计：折叠时下面什么都不生成' },
  [{ w: 480, kind: 'keep', title: '▸ 读取 src/app.ts                        0.3s', lines: ['（无）'] }],
  { note: '展开后' },
  [{ w: 480, kind: 'new', title: '▾ 读取 src/app.ts                        0.3s', lines: ['输入   { path: "src/app.ts" }', '输出   结尾一段…      [加载完整输出]', '耗时   0.3s'] }],
])

figures.cmdout = diagram([
  { note: '默认：命令 + 结尾一段' },
  [{ w: 620, kind: 'new', mono: true, lines: ['[加载完整输出]  （前面还有 1,842 行）', '$ npm test', 'PASS tests/frontend/a.test.ts', 'Done in 4.2s                    复制（复制结尾一段）'] }],
  { arrow: 60, label: '点击' },
  { note: '卡片内就地展开，分块加载，滚到底再读下一块' },
  [{ w: 620, kind: 'new', mono: true, lines: ['[收起]', '$ npm test', '> vitest run', 'RUN  v3.0.0 D:/quickforge', '…（第 1 块，256KB）', '…（滚到底自动读第 2 块）', 'Done in 4.2s                    复制（复制全部）'] }],
])

figures.fill = diagram([
  { note: '现在：滚到边就补 6 轮，一次手势可以连翻好几页' },
  [{ w: 150, kind: 'plain', fill: 'var(--soft)', lines: ['滚到边'] },
   { w: 150, kind: 'plain', fill: 'var(--soft)', lines: ['补 6 轮'] },
   { w: 150, kind: 'bad', lines: ['还在边'] },
   { w: 150, kind: 'plain', fill: 'var(--soft)', lines: ['又补 6 轮'] },
   { w: 150, kind: 'bad', lines: ['停不下来'] }],
  { note: '新设计：补多少看「还差多少像素」，补一轮量一次' },
  [{ w: 198, kind: 'plain', fill: 'var(--soft)', lines: ['上方余量不足'] },
   { w: 198, kind: 'keep', lines: ['补 8 轮'] },
   { w: 198, kind: 'keep', lines: ['量一次'] },
   { w: 198, kind: 'keep', lines: ['够了 → 停'] }],
])

let issues = []
for (const [k, v] of Object.entries(figures)) issues.push(...v.issues.map((i) => `${k}: ${i}`))
if (issues.length) {
  console.error('FIGURE ISSUES:\n' + issues.join('\n'))
  process.exit(1)
}

const md = fs.readFileSync(path.join(__dirname, 'chat-transcript-v3.md'), 'utf8')

// 正文：Markdown → 极简 HTML（只支持这份文档用到的语法，够用即可）。
function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
}
function renderMd(src) {
  const out = []
  const lines = src.split('\n')
  let i = 0
  let inList = null
  const closeList = () => { if (inList) { out.push(inList === 'ul' ? '</ul>' : '</ol>'); inList = null } }
  while (i < lines.length) {
    const l = lines[i]
    if (/^```/.test(l)) {
      closeList()
      const buf = []
      i++
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++])
      i++
      out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`)
      continue
    }
    let m
    if ((m = /^(#{1,3}) (.*)$/.exec(l))) {
      closeList()
      const lvl = m[1].length
      const text = m[2]
      const anchor = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      if (lvl === 1) out.push(`<h1>${inline(text)}</h1>`)
      else if (lvl === 2) out.push(`<h2 id="${anchor}">${inline(text)}</h2>`)
      else out.push(`<h3>${inline(text)}</h3>`)
      i++
      continue
    }
    if (/^\|/.test(l)) {
      closeList()
      const rows = []
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++])
      const cells = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
      const head = cells(rows[0])
      const body = rows.slice(2).map(cells)
      out.push('<table><thead><tr>' + head.map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>')
      for (const r of body) out.push('<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>')
      out.push('</tbody></table>')
      continue
    }
    if (/^> /.test(l)) {
      closeList()
      const buf = []
      while (i < lines.length && /^> /.test(lines[i])) buf.push(lines[i++].slice(2))
      out.push(`<div class="note">${buf.map(inline).join('<br>')}</div>`)
      continue
    }
    if ((m = /^(- |\d+\. )(.*)$/.exec(l))) {
      const kind = m[1] === '- ' ? 'ul' : 'ol'
      if (inList !== kind) { closeList(); out.push(kind === 'ul' ? '<ul>' : '<ol>'); inList = kind }
      out.push(`<li>${inline(m[2])}</li>`)
      i++
      continue
    }
    if (l.trim() === '') { closeList(); i++; continue }
    // 段落：吃到空行或任何块级开头为止。逐条显式判断，不用一个大正则
    // （`#{1,3} ` 与 `|` 写在同一个组里时优先级会错，表格会被并进段落）。
    const isBlockStart = (s) => /^#{1,3} /.test(s) || /^\|/.test(s) || /^> /.test(s) || /^- /.test(s) || /^\d+\. /.test(s) || /^```/.test(s)
    const buf = []
    while (i < lines.length && lines[i].trim() !== '' && !isBlockStart(lines[i])) buf.push(lines[i++])
    out.push(`<p>${buf.map(inline).join(' ')}</p>`)
  }
  closeList()
  return out.join('\n')
}

let body = renderMd(md)

// 图的占位：Markdown 源里独占一行的 <!-- figure:xxx -->，渲染时原位替换。
const captions = {
  layers: '四层。输入区与消息区之间没有共享的渲染状态；消息区内部，窗口层决定「哪些轮在页面里」，行层决定「每一行画到什么程度」。蓝虚线 = 新建，橙虚线 = 重写，绿实线 = 已有。',
  offscreen: '屏幕外的行只留外壳。高度由外壳记住，滚回来时内容重新挂载。',
  toolcard: '工具卡：摘要行常驻，详情展开才生成。',
  cmdout: '命令输出：默认只给结尾一段，点击后在卡片内分块加载。',
  fill: '窗口边界：从「滚到边就补」改成「余量不足才补，补了就量」。',
}
const used = new Set()
for (const [k, caption] of Object.entries(captions)) {
  const fig = `<figure>${figures[k].svg}<figcaption>${esc(caption)}</figcaption></figure>`
  const before = body
  body = body.replace(`&lt;!-- figure:${k} --&gt;`, () => fig)
  if (body === before) { console.error('figure placeholder not found in md: ' + k); process.exit(1) }
  used.add(k)
}

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>对话界面 v3 设计</title>
<style>
  :root { color-scheme: light dark; --fg:#171717; --muted:#737373; --line:#e5e5e5; --soft:#f5f5f5; --paper:#ffffff; --rule:#d4d4d4;
    --ok:#15803d; --warn:#b45309; --bad:#b91c1c; --accent:#2563eb; }
  @media (prefers-color-scheme: dark) { :root { --fg:#ededed; --muted:#a3a3a3; --line:#404040; --soft:#262626; --paper:#1e1e1e; --rule:#525252;
    --ok:#4ade80; --warn:#fbbf24; --bad:#f87171; --accent:#60a5fa; } }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--paper); color:var(--fg); font-family:${SANS}; font-size:15px; line-height:1.8; }
  main { max-width:980px; margin:0 auto; padding:56px 32px 120px; }
  h1 { font-size:30px; line-height:1.3; font-weight:600; margin:0 0 20px; letter-spacing:-0.01em; }
  h2 { font-size:21px; font-weight:600; margin:64px 0 14px; padding-top:24px; border-top:1px solid var(--line); }
  h3 { font-size:16px; font-weight:600; margin:30px 0 8px; }
  p { margin:0 0 14px; }
  strong { font-weight:600; }
  code { font-family:${MONO}; font-size:.86em; background:var(--soft); padding:1px 5px; border-radius:4px; }
  pre { font-family:${MONO}; font-size:12.5px; line-height:1.7; background:var(--paper); border:1px solid var(--line); border-radius:8px; padding:14px 18px; overflow-x:auto; margin:14px 0 18px; }
  pre code { background:none; padding:0; font-size:inherit; }
  table { width:100%; border-collapse:collapse; margin:12px 0 20px; font-size:14px; }
  th, td { text-align:left; vertical-align:top; padding:8px 14px 8px 0; border-bottom:1px solid var(--line); }
  th { font-weight:600; color:var(--muted); font-size:13px; }
  ul, ol { margin:0 0 14px; padding-left:22px; }
  li { margin:4px 0; }
  figure { margin:22px 0 28px; }
  figure svg { display:block; width:100%; height:auto; color:var(--muted); }
  figcaption { font-size:13px; color:var(--muted); margin-top:8px; }
  .note { background:var(--soft); border-radius:8px; padding:12px 18px; margin:16px 0; font-size:14px; }
</style>
</head>
<body><main>
${body}
</main></body></html>
`

fs.writeFileSync(path.join(__dirname, 'chat-transcript-v3.html'), html)
console.log('written', html.length, 'bytes; figures:', Object.keys(figures).join(', '))
