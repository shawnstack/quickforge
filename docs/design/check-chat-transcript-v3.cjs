// 校验生成的 HTML：标签配对、无残留标记、每张图里的文字都在各自的框内。
// 单独一个文件而不是 shell 单行：之前三次把多行脚本塞进命令行都被转义吃掉。
const fs = require('node:fs')
const path = require('node:path')

const file = path.join(__dirname, 'chat-transcript-v3.html')
const h = fs.readFileSync(file, 'utf8')
let fail = 0
const cnt = (re) => (h.match(re) || []).length

// 1. 标签配对（自闭合的 SVG 元素不算）。
for (const t of ['html', 'head', 'body', 'main', 'div', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'ul', 'ol', 'li', 'p', 'h1', 'h2', 'h3', 'pre', 'figure', 'svg', 'defs', 'marker', 'strong']) {
  const o = cnt(new RegExp('<' + t + '(?=[\\s>])', 'g'))
  const c = cnt(new RegExp('</' + t + '>', 'g'))
  if (o !== c) { console.log(`MISMATCH <${t}> open=${o} close=${c}`); fail++ }
}
console.log(`h1=${cnt(/<h1/g)} h2=${cnt(/<h2/g)} h3=${cnt(/<h3/g)} tables=${cnt(/<table/g)} figures=${cnt(/<figure/g)} svg=${cnt(/<svg/g)}`)

// 2. 残留的 Markdown 标记 / 占位。
const leftovers = [
  ['figure placeholder', /figure:(layers|offscreen|toolcard|cmdout|fill)/g],
  ['bold marker **', /\*\*/g],
  ['table row', /(?:^|>)\s*\|/gm],
  ['heading hash', /(?:^|<p>)#{1,3} /gm],
  ['fence', /```/g],
  ['raw html comment', /<!--/g],
]
for (const [name, re] of leftovers) {
  const n = cnt(re)
  if (n) { console.log(`LEFTOVER ${name}: ${n}`); fail++ }
}

// 3. 图内文字是否超框：<text> 的 x + 估算宽度 必须 ≤ 同行 <rect> 的右边界。
//    估算按字符类：CJK/全角 ≈ 字号，ASCII ≈ 0.55×字号（等宽 0.6×）。
function textWidth(s, size, mono) {
  let w = 0
  for (const ch of s) w += /[\u2e80-\uffff]/.test(ch) ? size * (mono ? 1.0 : 1.0) : size * (mono ? 0.6 : 0.55)
  return w
}
const svgs = [...h.matchAll(/<svg viewBox="0 0 (\d+) (\d+)"[^>]*>([\s\S]*?)<\/svg>/g)]
svgs.forEach((m, idx) => {
  const [, vw, , inner] = m
  const rects = [...inner.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map((r) => ({ x: +r[1], y: +r[2], w: +r[3], h: +r[4] }))
  const texts = [...inner.matchAll(/<text x="([\d.]+)" y="([\d.]+)" font-size="([\d.]+)"(?: font-family="[^"]+")?[^>]*>([^<]*)<\/text>/g)]
  for (const t of texts) {
    const x = +t[1], y = +t[2], size = +t[3]
    const raw = t[4].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    const mono = /font-family=/.test(t[0])
    const w = textWidth(raw, size, mono)
    const base = y - size * 0.8
    const box = rects.find((r) => x >= r.x && x <= r.x + r.w && base >= r.y && base <= r.y + r.h)
    if (box && x + w > box.x + box.w - 4) { console.log(`FIG${idx + 1} TEXT OVERFLOW "${raw}" right=${(x + w).toFixed(0)} > ${box.x + box.w - 4}`); fail++ }
    if (!box && x + w > +vw) { console.log(`FIG${idx + 1} NOTE OVERFLOW "${raw}"`); fail++ }
    if (y > +m[2] - 2) { console.log(`FIG${idx + 1} TEXT BELOW VIEWBOX "${raw}" y=${y} viewBoxH=${m[2]}`); fail++ }
  }
})

console.log(fail ? `CHECK FAILED (${fail})` : 'CHECK OK')
process.exit(fail ? 1 : 0)
