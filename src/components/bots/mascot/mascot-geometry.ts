import {
  MASCOT_PALETTES,
  deriveMascotAccentTokens,
  findMascotPaletteByHex,
  type MascotAccentTokens,
  type MascotPalette,
  type MascotPaletteLabelKey,
} from './mascot-palettes'

export {
  MASCOT_PALETTES,
  deriveMascotAccentTokens,
  type MascotAccentTokens,
  type MascotPalette,
  type MascotPaletteLabelKey,
}

export const MASCOT_VIEW_BOX = 120
export const MASCOT_COMPACT_SIZE_THRESHOLD = 28

export type MascotShapeDefIds = {
  clipId: string
  maskId: string
  baseId: string
  g1Id: string
  g2Id: string
  g3Id: string
  specId: string
  blurId: string
  coreId: string
}

export const MASCOT_DURATIONS = {
  idle: 4.20,
  thinking: 2.80,
  working: 0.90,
  happy: 1.00,
  sleepy: 4.40,
  waiting: 2.10,
  alert: 1.10,
  walk: 0.80,
  peek: 2.20,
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

export const MASCOT_SERIES = ['cats', 'orbs', 'editorial'] as const
export type MascotSeriesId = (typeof MASCOT_SERIES)[number]

export const MASCOT_SHAPES = [
  'cat_kuro',
  'cat_fold',
  'cat_calico',
  'cat_siam',
  'cat_loaf',
  'cat_peek',
  'orb_aura',
  'orb_astrolabe',
  'orb_enso',
  'ed_sora',
  'ed_quill',
] as const
export type MascotShapeId = (typeof MASCOT_SHAPES)[number]

export const MASCOT_COATS = ['paper', 'cream', 'ink'] as const
export type MascotCoatId = (typeof MASCOT_COATS)[number]

export type MascotStance = 'sit' | 'ledge' | 'float'

export type MascotSeriesLabelKey =
  | 'botMascotSeriesCats'
  | 'botMascotSeriesOrbs'
  | 'botMascotSeriesEditorial'

export type MascotShapeLabelKey =
  | 'botMascotShapeCatKuro'
  | 'botMascotShapeCatFold'
  | 'botMascotShapeCatCalico'
  | 'botMascotShapeCatSiam'
  | 'botMascotShapeCatLoaf'
  | 'botMascotShapeCatPeek'
  | 'botMascotShapeOrbAura'
  | 'botMascotShapeOrbAstrolabe'
  | 'botMascotShapeOrbEnso'
  | 'botMascotShapeEdSora'
  | 'botMascotShapeEdQuill'

export type MascotCoatLabelKey =
  | 'botMascotCoatPaper'
  | 'botMascotCoatCream'
  | 'botMascotCoatInk'

export type MascotSeriesMeta = {
  id: MascotSeriesId
  labelKey: MascotSeriesLabelKey
  supportsCoat: boolean
}

export const MASCOT_SERIES_OPTIONS: readonly MascotSeriesMeta[] = [
  { id: 'cats', labelKey: 'botMascotSeriesCats', supportsCoat: true },
  { id: 'orbs', labelKey: 'botMascotSeriesOrbs', supportsCoat: false },
  { id: 'editorial', labelKey: 'botMascotSeriesEditorial', supportsCoat: true },
]

export type MascotShapeMeta = {
  id: MascotShapeId
  series: MascotSeriesId
  labelKey: MascotShapeLabelKey
  stance: MascotStance
  compactViewBox: string
}

export const MASCOT_SHAPE_OPTIONS: readonly MascotShapeMeta[] = [
  { id: 'cat_kuro', series: 'cats', labelKey: 'botMascotShapeCatKuro', stance: 'sit', compactViewBox: '16 14 90 88' },
  { id: 'cat_fold', series: 'cats', labelKey: 'botMascotShapeCatFold', stance: 'sit', compactViewBox: '14 18 92 86' },
  { id: 'cat_calico', series: 'cats', labelKey: 'botMascotShapeCatCalico', stance: 'sit', compactViewBox: '16 14 90 88' },
  { id: 'cat_siam', series: 'cats', labelKey: 'botMascotShapeCatSiam', stance: 'sit', compactViewBox: '16 12 90 90' },
  { id: 'cat_loaf', series: 'cats', labelKey: 'botMascotShapeCatLoaf', stance: 'ledge', compactViewBox: '12 24 96 82' },
  { id: 'cat_peek', series: 'cats', labelKey: 'botMascotShapeCatPeek', stance: 'ledge', compactViewBox: '14 22 92 84' },
  { id: 'orb_aura', series: 'orbs', labelKey: 'botMascotShapeOrbAura', stance: 'float', compactViewBox: '14 14 92 92' },
  { id: 'orb_astrolabe', series: 'orbs', labelKey: 'botMascotShapeOrbAstrolabe', stance: 'float', compactViewBox: '14 14 92 92' },
  { id: 'orb_enso', series: 'orbs', labelKey: 'botMascotShapeOrbEnso', stance: 'float', compactViewBox: '14 14 92 92' },
  { id: 'ed_sora', series: 'editorial', labelKey: 'botMascotShapeEdSora', stance: 'sit', compactViewBox: '16 14 88 88' },
  { id: 'ed_quill', series: 'editorial', labelKey: 'botMascotShapeEdQuill', stance: 'sit', compactViewBox: '16 14 88 88' },
]

export type MascotCoatMeta = {
  id: MascotCoatId
  labelKey: MascotCoatLabelKey
}

export const MASCOT_COAT_OPTIONS: readonly MascotCoatMeta[] = [
  { id: 'paper', labelKey: 'botMascotCoatPaper' },
  { id: 'cream', labelKey: 'botMascotCoatCream' },
  { id: 'ink', labelKey: 'botMascotCoatInk' },
]

export const MASCOT_DEFAULT = {
  shape: 'cat_kuro' as MascotShapeId,
  coat: 'paper' as MascotCoatId,
  body: '#C46D4E',
  eye: '#1E2027',
  animated: true,
  showOnComposer: true,
}

const SHAPE_META_BY_ID = new Map<MascotShapeId, MascotShapeMeta>(
  MASCOT_SHAPE_OPTIONS.map((item) => [item.id, item]),
)

const SERIES_META_BY_ID = new Map<MascotSeriesId, MascotSeriesMeta>(
  MASCOT_SERIES_OPTIONS.map((item) => [item.id, item]),
)

/** 校验值是否在合法系列白名单中。 */
export function isMascotSeries(value: unknown): value is MascotSeriesId {
  return typeof value === 'string' && (MASCOT_SERIES as readonly string[]).includes(value)
}

/** 校验值是否在合法形态白名单中。 */
export function isMascotShape(value: unknown): value is MascotShapeId {
  return typeof value === 'string' && (MASCOT_SHAPES as readonly string[]).includes(value)
}

/** 校验值是否在合法纸面质感白名单中。 */
export function isMascotCoat(value: unknown): value is MascotCoatId {
  return typeof value === 'string' && (MASCOT_COATS as readonly string[]).includes(value)
}

/** 解析并兼容旧版四形态（mochi/deskbot/cat/classic）到系列化新形态。 */
export function resolveMascotShape(
  candidate: unknown,
  legacyContext?: { catAccessory?: unknown } | null,
): MascotShapeId | null {
  if (isMascotShape(candidate)) return candidate
  if (candidate === 'mochi') return 'cat_kuro'
  if (candidate === 'cat') return legacyContext?.catAccessory === 'floppy' ? 'cat_fold' : 'cat_kuro'
  if (candidate === 'deskbot') return 'orb_astrolabe'
  if (candidate === 'classic') return 'orb_aura'
  return null
}

/** 读取指定形态的完整元信息（所属系列、站位与 24px LOD 视窗）。 */
export function getMascotShapeMeta(shape: MascotShapeId): MascotShapeMeta {
  return SHAPE_META_BY_ID.get(shape) ?? MASCOT_SHAPE_OPTIONS[0]
}

/** 按形态反查所属系列。 */
export function getMascotSeries(shape: MascotShapeId): MascotSeriesId {
  return getMascotShapeMeta(shape).series
}

/** 读取指定系列的元信息。 */
export function getMascotSeriesMeta(series: MascotSeriesId): MascotSeriesMeta {
  return SERIES_META_BY_ID.get(series) ?? MASCOT_SERIES_OPTIONS[0]
}

/** 列出指定系列下的全部款型。 */
export function getMascotShapesBySeries(series: MascotSeriesId): readonly MascotShapeMeta[] {
  return MASCOT_SHAPE_OPTIONS.filter((item) => item.series === series)
}

/** 判断指定形态是否支持纸面质感切换（猫猫系列与纸面轻灵支持，光核系列不适用）。 */
export function mascotSupportsCoat(shape: MascotShapeId): boolean {
  return getMascotSeriesMeta(getMascotSeries(shape)).supportsCoat
}

export type MascotAppearancePreset = {
  shape: MascotShapeId
  coat: MascotCoatId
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

const CAT_SHAPE_IDS: readonly MascotShapeId[] = MASCOT_SHAPE_OPTIONS
  .filter((item) => item.series === 'cats')
  .map((item) => item.id)

/**
 * 新建 bot 时自动错开已有（尤其是最后一个）bot 的形态、质感与点缀色，避免侧栏撞脸。
 * 优先在猫猫系列内轮换不同猫猫，全员出场后再自然扩展到光核与纸面轻灵。
 */
export function pickDistinctInitialMascot(
  existing?: ReadonlyArray<{
    mascot?: Partial<MascotAppearancePreset> & { catAccessory?: unknown } | null
  }>,
): MascotAppearancePreset {
  if (!existing || existing.length === 0) {
    return {
      shape: MASCOT_DEFAULT.shape,
      coat: MASCOT_DEFAULT.coat,
      body: MASCOT_DEFAULT.body,
      eye: MASCOT_DEFAULT.eye,
    }
  }
  const shapes: MascotShapeId[] = []
  const coats: MascotCoatId[] = []
  const paletteIds: string[] = []

  for (const entry of existing) {
    const m = entry.mascot
    if (!m) continue
    const resolved = resolveMascotShape(m.shape, m)
    if (resolved) shapes.push(resolved)
    if (isMascotCoat(m.coat)) coats.push(m.coat)
    const palette = findMascotPaletteByHex(m.body)
    if (palette) paletteIds.push(palette.id)
  }

  const last = existing[existing.length - 1]?.mascot
  const lastShape = resolveMascotShape(last?.shape, last) ?? undefined
  const lastCoat = isMascotCoat(last?.coat) ? last.coat : undefined
  const lastPaletteId = findMascotPaletteByHex(last?.body)?.id

  const unusedCats = CAT_SHAPE_IDS.filter((id) => !shapes.includes(id))
  const shapePool = unusedCats.length > 0 ? unusedCats : MASCOT_SHAPES
  const nextShape = pickLeastUsed(shapePool, shapes, lastShape)

  const allPaletteIds = MASCOT_PALETTES.map((p) => p.id)
  const nextPaletteId = pickLeastUsed(allPaletteIds, paletteIds, lastPaletteId)
  const palette = MASCOT_PALETTES.find((p) => p.id === nextPaletteId) ?? MASCOT_PALETTES[0]

  return {
    shape: nextShape,
    coat: pickLeastUsed(MASCOT_COATS, coats, lastCoat),
    body: palette.body,
    eye: palette.eye,
  }
}

/** 随机挑选一套系列款型、纸面质感与点缀色，尽量避开与当前完全相同的外观。 */
export function pickRandomMascotPreset(
  current?: Partial<MascotAppearancePreset> | null,
  random: () => number = Math.random,
  seriesFilter?: MascotSeriesId,
): MascotAppearancePreset {
  const pickFrom = <T>(items: readonly T[]): T => {
    const idx = Math.floor(Math.max(0, Math.min(0.999999, random())) * items.length)
    return items[idx] ?? items[0]
  }
  const shapePool = seriesFilter
    ? getMascotShapesBySeries(seriesFilter).map((item) => item.id)
    : MASCOT_SHAPES
  const currentBody = current?.body?.toUpperCase()

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const shape = pickFrom(shapePool)
    const coat = pickFrom(MASCOT_COATS)
    const palette = pickFrom(MASCOT_PALETTES)
    const sameShape = current?.shape === shape
    const sameCoat = current?.coat === coat
    const sameColor = currentBody === palette.body.toUpperCase()
    if (!sameShape || !sameColor || !sameCoat) {
      return { shape, coat, body: palette.body, eye: palette.eye }
    }
  }

  const fallbackShape = shapePool.find((item) => item !== current?.shape) ?? shapePool[0]
  const fallbackPalette = MASCOT_PALETTES.find(
    (item) => item.body.toUpperCase() !== currentBody,
  ) ?? MASCOT_PALETTES[0]
  return {
    shape: fallbackShape,
    coat: pickFrom(MASCOT_COATS),
    body: fallbackPalette.body,
    eye: fallbackPalette.eye,
  }
}
