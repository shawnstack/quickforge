export const MASCOT_VIEW_BOX = 512

export const MASCOT_BODY_SHAPE = { cx: 256, cy: 258, r: 150 }

export const MASCOT_EYE_SHAPE = {
  dx: 46,
  cy: 262,
  rx: 18,
  ry: 32,
}

export const MASCOT_ARC = { d: 'M -18 6 Q 0 -17 18 6', width: 11 }

export const MASCOT_DURATIONS = {
  idle: 3.60,
  thinking: 1.80,
  working: 0.70,
  happy: 0.90,
  sleepy: 3.20,
  waiting: 1.80,
  alert: 1.10,
  walk: 0.80,
  peek: 2.40,
  wave: 3.40,
  stretch: 3.00,
  yawn: 3.40,
  pleased: 1.80,
  surprise: 1.20,
} as const

export type MascotStateId = keyof typeof MASCOT_DURATIONS

export const MASCOT_STATE_LABELS_ZH: Record<MascotStateId, string> = {
  idle: '待机',
  thinking: '思考',
  working: '干活中',
  happy: '开心',
  sleepy: '犯困',
  waiting: '等待确认',
  alert: '提醒',
  walk: '走路',
  peek: '偷看打字',
  wave: '打招呼',
  stretch: '伸懒腰',
  yawn: '打哈欠',
  pleased: '被夸',
  surprise: '惊讶',
}

export type MascotPalette = { id: string; body: string; eye: string }

export const MASCOT_PALETTES: MascotPalette[] = [
  { id: 'ink', body: '#0B0B0C', eye: '#FFFFFF' },
  { id: 'inverse', body: '#FFFFFF', eye: '#0B0B0C' },
  { id: 'indigo', body: '#2C3E70', eye: '#FFFFFF' },
  { id: 'tangerine', body: '#EF8A3C', eye: '#FFFFFF' },
  { id: 'mint', body: '#57C2A6', eye: '#FFFFFF' },
  { id: 'grape', body: '#6C4AB6', eye: '#FFFFFF' },
  { id: 'butter', body: '#F2C94C', eye: '#242424' },
  { id: 'slate', body: '#4A5568', eye: '#F7FAFC' },
]

export const MASCOT_SHAPES = ['mochi', 'deskbot', 'cat', 'classic'] as const
export type MascotShapeId = (typeof MASCOT_SHAPES)[number]

export const MASCOT_TOPPERS = ['ahoge', 'sprout', 'orb'] as const
export type MascotTopperId = (typeof MASCOT_TOPPERS)[number]

export const MASCOT_CAT_ACCESSORIES = ['classic', 'bell', 'floppy'] as const
export type MascotCatAccessoryId = (typeof MASCOT_CAT_ACCESSORIES)[number]

export const MASCOT_DESKBOT_ACCESSORIES = ['antenna', 'dual', 'retro'] as const
export type MascotDeskbotAccessoryId = (typeof MASCOT_DESKBOT_ACCESSORIES)[number]

export type MascotShapeMeta = {
  id: MascotShapeId
  labelKey: 'botMascotShapeMochi' | 'botMascotShapeDeskbot' | 'botMascotShapeCat' | 'botMascotShapeClassic'
  hasTopper: boolean
}

export const MASCOT_SHAPE_OPTIONS: readonly MascotShapeMeta[] = [
  { id: 'mochi', labelKey: 'botMascotShapeMochi', hasTopper: true },
  { id: 'deskbot', labelKey: 'botMascotShapeDeskbot', hasTopper: false },
  { id: 'cat', labelKey: 'botMascotShapeCat', hasTopper: false },
  { id: 'classic', labelKey: 'botMascotShapeClassic', hasTopper: false },
]

export type MascotTopperMeta = {
  id: MascotTopperId
  labelKey: 'botMascotTopperAhoge' | 'botMascotTopperSprout' | 'botMascotTopperOrb'
}

export const MASCOT_TOPPER_OPTIONS: readonly MascotTopperMeta[] = [
  { id: 'ahoge', labelKey: 'botMascotTopperAhoge' },
  { id: 'sprout', labelKey: 'botMascotTopperSprout' },
  { id: 'orb', labelKey: 'botMascotTopperOrb' },
]

export type MascotCatAccessoryMeta = {
  id: MascotCatAccessoryId
  labelKey: 'botMascotCatAccessoryClassic' | 'botMascotCatAccessoryBell' | 'botMascotCatAccessoryFloppy'
}

export const MASCOT_CAT_ACCESSORY_OPTIONS: readonly MascotCatAccessoryMeta[] = [
  { id: 'classic', labelKey: 'botMascotCatAccessoryClassic' },
  { id: 'bell', labelKey: 'botMascotCatAccessoryBell' },
  { id: 'floppy', labelKey: 'botMascotCatAccessoryFloppy' },
]

export type MascotDeskbotAccessoryMeta = {
  id: MascotDeskbotAccessoryId
  labelKey: 'botMascotDeskbotAccessoryAntenna' | 'botMascotDeskbotAccessoryDual' | 'botMascotDeskbotAccessoryRetro'
}

export const MASCOT_DESKBOT_ACCESSORY_OPTIONS: readonly MascotDeskbotAccessoryMeta[] = [
  { id: 'antenna', labelKey: 'botMascotDeskbotAccessoryAntenna' },
  { id: 'dual', labelKey: 'botMascotDeskbotAccessoryDual' },
  { id: 'retro', labelKey: 'botMascotDeskbotAccessoryRetro' },
]

export const MASCOT_MOCHI_BODY_PATH =
  'M 256 130 C 338 130 400 198 406 286 C 412 364 358 408 256 408 C 154 408 100 364 106 286 C 112 198 174 130 256 130 Z'

export const MASCOT_DESKBOT_SHELL_PATH =
  'M 150 148 C 190 136 322 136 362 148 C 398 159 412 192 414 268 C 416 346 394 388 352 394 C 310 400 202 400 160 394 C 118 388 96 346 98 268 C 100 192 114 159 150 148 Z'

export const MASCOT_CAT_BODY_PATH =
  'M 256 154 C 336 154 396 212 402 290 C 408 364 354 408 256 408 C 158 408 104 364 110 290 C 116 212 176 154 256 154 Z'

export const MASCOT_QUALITY = {
  sheen: { cx: 210, cy: 170, r: 172 },
  shade: { cy: 150, r: 390 },
  rim: { cy: 512, r: 330 },
} as const

export const MASCOT_DEFAULT = {
  shape: 'mochi' as MascotShapeId,
  topper: 'ahoge' as MascotTopperId,
  catAccessory: 'classic' as MascotCatAccessoryId,
  deskbotAccessory: 'antenna' as MascotDeskbotAccessoryId,
  body: '#0B0B0C',
  eye: '#FFFFFF',
  animated: true,
  showOnComposer: true,
}

export type DerivedMascotColors = {
  blush: string
  earInner: string
  screenGlow: string
  catchlight: string
  catchlightOpacity: number
}

/** 校验值是否在合法形态白名单中。 */
export function isMascotShape(value: unknown): value is MascotShapeId {
  return typeof value === 'string' && (MASCOT_SHAPES as readonly string[]).includes(value)
}

/** 校验值是否在合法头顶饰件白名单中。 */
export function isMascotTopper(value: unknown): value is MascotTopperId {
  return typeof value === 'string' && (MASCOT_TOPPERS as readonly string[]).includes(value)
}

/** 校验值是否在合法小猫样式白名单中。 */
export function isMascotCatAccessory(value: unknown): value is MascotCatAccessoryId {
  return typeof value === 'string' && (MASCOT_CAT_ACCESSORIES as readonly string[]).includes(value)
}

/** 校验值是否在合法小机宠款式白名单中。 */
export function isMascotDeskbotAccessory(value: unknown): value is MascotDeskbotAccessoryId {
  return typeof value === 'string' && (MASCOT_DESKBOT_ACCESSORIES as readonly string[]).includes(value)
}

function clampUnit(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex.trim())
  if (!match) return null
  const raw = match[1]
  return [
    parseInt(raw.slice(0, 2), 16),
    parseInt(raw.slice(2, 4), 16),
    parseInt(raw.slice(4, 6), 16),
  ]
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const delta = max - min
  if (delta === 0) return [0, 0, l]
  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min)
  let h: number
  if (max === rn) h = ((gn - bn) / delta + (gn < bn ? 6 : 0)) * 60
  else if (max === gn) h = ((bn - rn) / delta + 2) * 60
  else h = ((rn - gn) / delta + 4) * 60
  return [h, s, l]
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360
  const sat = clampUnit(s, 0, 1)
  const lig = clampUnit(l, 0, 1)
  const c = (1 - Math.abs(2 * lig - 1)) * sat
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = lig - c / 2
  let rn = 0
  let gn = 0
  let bn = 0
  if (hue < 60) {
    rn = c
    gn = x
  } else if (hue < 120) {
    rn = x
    gn = c
  } else if (hue < 180) {
    gn = c
    bn = x
  } else if (hue < 240) {
    gn = x
    bn = c
  } else if (hue < 300) {
    rn = x
    bn = c
  } else {
    rn = c
    bn = x
  }
  const toHex = (channel: number) => Math.round(clampUnit(channel + m, 0, 1) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase()
  return `#${toHex(rn)}${toHex(gn)}${toHex(bn)}`
}

function relativeLuminance(r: number, g: number, b: number): number {
  const linear = (channel: number) => {
    const c = channel / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

/**
 * 由主色与眼色自动推导协调的腮红、内耳、机宠屏显柔光与眼神高光色，
 * 保证任意自定义 hex 颜色在深浅主题下都不融底、不刺眼。
 */
export function deriveMascotColors(
  body: string,
  eye: string,
  isDark = false,
): DerivedMascotColors {
  const normalizedBody = body.trim().toUpperCase()
  const normalizedEye = eye.trim().toUpperCase()
  const isDefaultInk = normalizedBody === MASCOT_DEFAULT.body && normalizedEye === MASCOT_DEFAULT.eye
  const effectiveBodyHex = isDefaultInk && isDark ? '#FFFFFF' : normalizedBody
  const effectiveEyeHex = isDefaultInk && isDark ? '#0B0B0C' : normalizedEye

  const [br, bg, bb] = parseHexRgb(effectiveBodyHex) ?? [11, 11, 12]
  const [er, eg, eb] = parseHexRgb(effectiveEyeHex) ?? [255, 255, 255]
  const [bh, bs, bl] = rgbToHsl(br, bg, bb)
  const [eh, es, el] = rgbToHsl(er, eg, eb)

  let blush = '#F48A8A'
  if (bs > 0.35 && bh >= 14 && bh <= 40 && bl > 0.3 && bl < 0.78) {
    blush = '#FDE047'
  } else if (bs > 0.35 && (bh >= 340 || bh < 14) && bl > 0.3 && bl < 0.78) {
    blush = '#FBCFE8'
  } else if (bs > 0.25 && bh >= 248 && bh < 340) {
    blush = '#F9A8D4'
  } else if (bs > 0.25 && bh >= 130 && bh < 248) {
    blush = '#F499A4'
  } else if (bl >= 0.8) {
    blush = '#F4978E'
  }

  let earInner: string
  if (bs < 0.14) {
    if (bl >= 0.8) earInner = isDark ? '#E99B92' : '#F6B8AE'
    else earInner = '#F2A59B'
  } else if (bl > 0.82) {
    earInner = hslToHex(bh, clampUnit(bs * 0.85, 0.25, 0.72), clampUnit(bl - 0.18, 0.56, 0.72))
  } else {
    const lifted = bl < 0.5 ? clampUnit(bl + 0.28, 0.56, 0.76) : clampUnit(bl + 0.15, 0.68, 0.84)
    earInner = hslToHex(bh, clampUnit(bs * 0.72, 0.25, 0.78), lifted)
  }

  let screenGlow: string
  if (es >= 0.28) {
    screenGlow = hslToHex(eh, clampUnit(es, 0.58, 0.9), clampUnit(el, 0.68, 0.82))
  } else if (bs >= 0.14) {
    screenGlow = hslToHex(bh, clampUnit(bs * 1.15, 0.58, 0.9), 0.74)
  } else {
    screenGlow = bl < 0.5 ? '#6CE5C2' : '#38BDF8'
  }

  const eyeLuminance = relativeLuminance(er, eg, eb)
  const lightEye = eyeLuminance >= 0.7
  return {
    blush,
    earInner,
    screenGlow,
    catchlight: lightEye ? effectiveBodyHex : '#FFFFFF',
    catchlightOpacity: lightEye ? 0.22 : 0.92,
  }
}

export type MascotAppearancePreset = {
  shape: MascotShapeId
  topper: MascotTopperId
  catAccessory: MascotCatAccessoryId
  deskbotAccessory: MascotDeskbotAccessoryId
  body: string
  eye: string
}

function pickLeastUsed<T extends string>(
  pool: readonly T[],
  used: readonly T[],
  avoid?: T,
): T {
  const counts = new Map<T, number>()
  for (const item of pool) counts.set(item, 0)
  for (const item of used) {
    if (counts.has(item)) counts.set(item, (counts.get(item) ?? 0) + 1)
  }
  const candidates = pool.filter((item) => item !== avoid)
  const ordered = candidates.length > 0 ? candidates : [...pool]
  ordered.sort((a, b) => (counts.get(a) ?? 0) - (counts.get(b) ?? 0))
  return ordered[0] ?? pool[0]
}

/** 新建 bot 时自动错开已有（尤其是最后一个）bot 的形态、配色与饰件，避免侧栏撞脸。 */
export function pickDistinctInitialMascot(
  existing?: ReadonlyArray<{
    mascot?: Partial<MascotAppearancePreset> | null
  }>,
): MascotAppearancePreset {
  if (!existing || existing.length === 0) {
    return {
      shape: MASCOT_DEFAULT.shape,
      topper: MASCOT_DEFAULT.topper,
      catAccessory: MASCOT_DEFAULT.catAccessory,
      deskbotAccessory: MASCOT_DEFAULT.deskbotAccessory,
      body: MASCOT_DEFAULT.body,
      eye: MASCOT_DEFAULT.eye,
    }
  }
  const shapes: MascotShapeId[] = []
  const toppers: MascotTopperId[] = []
  const catAccessories: MascotCatAccessoryId[] = []
  const deskbotAccessories: MascotDeskbotAccessoryId[] = []
  const paletteIds: string[] = []

  const resolvePaletteId = (body?: string, eye?: string): string | null => {
    if (!body || !eye) return null
    const upperBody = body.toUpperCase()
    const upperEye = eye.toUpperCase()
    const match = MASCOT_PALETTES.find(
      (item) => item.body.toUpperCase() === upperBody && item.eye.toUpperCase() === upperEye,
    )
    return match?.id ?? null
  }

  for (const entry of existing) {
    const m = entry.mascot
    if (!m) continue
    if (isMascotShape(m.shape)) shapes.push(m.shape)
    if (isMascotTopper(m.topper)) toppers.push(m.topper)
    if (isMascotCatAccessory(m.catAccessory)) catAccessories.push(m.catAccessory)
    if (isMascotDeskbotAccessory(m.deskbotAccessory)) deskbotAccessories.push(m.deskbotAccessory)
    const pid = resolvePaletteId(m.body, m.eye)
    if (pid) paletteIds.push(pid)
  }

  const last = existing[existing.length - 1]?.mascot
  const lastShape = isMascotShape(last?.shape) ? last.shape : undefined
  const lastTopper = isMascotTopper(last?.topper) ? last.topper : undefined
  const lastCat = isMascotCatAccessory(last?.catAccessory) ? last.catAccessory : undefined
  const lastDesk = isMascotDeskbotAccessory(last?.deskbotAccessory) ? last.deskbotAccessory : undefined
  const lastPaletteId = resolvePaletteId(last?.body, last?.eye) ?? undefined

  const allPaletteIds = MASCOT_PALETTES.map((p) => p.id)
  const nextPaletteId = pickLeastUsed(allPaletteIds, paletteIds, lastPaletteId)
  const palette = MASCOT_PALETTES.find((p) => p.id === nextPaletteId) ?? MASCOT_PALETTES[0]

  return {
    shape: pickLeastUsed(MASCOT_SHAPES, shapes, lastShape),
    topper: pickLeastUsed(MASCOT_TOPPERS, toppers, lastTopper),
    catAccessory: pickLeastUsed(MASCOT_CAT_ACCESSORIES, catAccessories, lastCat),
    deskbotAccessory: pickLeastUsed(MASCOT_DESKBOT_ACCESSORIES, deskbotAccessories, lastDesk),
    body: palette.body,
    eye: palette.eye,
  }
}

/** 随机挑选一套形态、饰件与预设配色，并尽量避开与当前完全相同的外观。 */
export function pickRandomMascotPreset(
  current?: Partial<MascotAppearancePreset> | null,
  random: () => number = Math.random,
): MascotAppearancePreset {
  const pickFrom = <T>(items: readonly T[]): T => {
    const idx = Math.floor(Math.max(0, Math.min(0.999999, random())) * items.length)
    return items[idx] ?? items[0]
  }
  const currentBody = current?.body?.toUpperCase()
  const currentEye = current?.eye?.toUpperCase()

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const shape = pickFrom(MASCOT_SHAPES)
    const topper = pickFrom(MASCOT_TOPPERS)
    const catAccessory = pickFrom(MASCOT_CAT_ACCESSORIES)
    const deskbotAccessory = pickFrom(MASCOT_DESKBOT_ACCESSORIES)
    const palette = pickFrom(MASCOT_PALETTES)
    const sameShape = current?.shape === shape
    const sameColor = currentBody === palette.body.toUpperCase() && currentEye === palette.eye.toUpperCase()
    if (!sameShape || !sameColor) {
      return {
        shape,
        topper,
        catAccessory,
        deskbotAccessory,
        body: palette.body,
        eye: palette.eye,
      }
    }
  }

  const fallbackShape = MASCOT_SHAPES.find((item) => item !== current?.shape) ?? MASCOT_SHAPES[0]
  const fallbackPalette = MASCOT_PALETTES.find(
    (item) => item.body.toUpperCase() !== currentBody || item.eye.toUpperCase() !== currentEye,
  ) ?? MASCOT_PALETTES[0]
  return {
    shape: fallbackShape,
    topper: pickFrom(MASCOT_TOPPERS),
    catAccessory: pickFrom(MASCOT_CAT_ACCESSORIES),
    deskbotAccessory: pickFrom(MASCOT_DESKBOT_ACCESSORIES),
    body: fallbackPalette.body,
    eye: fallbackPalette.eye,
  }
}
