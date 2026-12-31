export type MascotPaletteLabelKey =
  | 'botMascotPaletteTerracotta'
  | 'botMascotPaletteTeal'
  | 'botMascotPaletteGlacier'
  | 'botMascotPaletteSage'
  | 'botMascotPaletteAmber'
  | 'botMascotPaletteIris'
  | 'botMascotPaletteRose'
  | 'botMascotPaletteGraphite'

export type MascotAccentTokens = {
  a: string
  b: string
  c: string
  strokeLight: string
  strokeDark: string
  tintLight: string
  tintDark: string
  tint2Light: string
  tint2Dark: string
}

export type MascotPalette = {
  id: string
  labelKey: MascotPaletteLabelKey
  body: string
  eye: string
  tokens: MascotAccentTokens
}

export const MASCOT_PALETTES: readonly MascotPalette[] = [
  {
    id: 'terracotta',
    labelKey: 'botMascotPaletteTerracotta',
    body: '#C46D4E',
    eye: '#1E2027',
    tokens: {
      a: '#FB923C',
      b: '#F472B6',
      c: '#FBBF24',
      strokeLight: '#B55B3D',
      strokeDark: '#FDBA74',
      tintLight: 'rgba(208, 116, 82, 0.23)',
      tintDark: 'rgba(235, 140, 104, 0.28)',
      tint2Light: 'rgba(218, 165, 78, 0.22)',
      tint2Dark: 'rgba(242, 188, 92, 0.26)',
    },
  },
  {
    id: 'teal',
    labelKey: 'botMascotPaletteTeal',
    body: '#2AA694',
    eye: '#1E2027',
    tokens: {
      a: '#2DD4BF',
      b: '#38BDF8',
      c: '#818CF8',
      strokeLight: '#1F8A7B',
      strokeDark: '#5EEAD4',
      tintLight: 'rgba(45, 212, 191, 0.22)',
      tintDark: 'rgba(45, 212, 191, 0.26)',
      tint2Light: 'rgba(96, 165, 250, 0.20)',
      tint2Dark: 'rgba(96, 165, 250, 0.24)',
    },
  },
  {
    id: 'glacier',
    labelKey: 'botMascotPaletteGlacier',
    body: '#4A82B8',
    eye: '#1E2027',
    tokens: {
      a: '#60A5FA',
      b: '#38BDF8',
      c: '#A78BFA',
      strokeLight: '#3B6FA0',
      strokeDark: '#93C5FD',
      tintLight: 'rgba(96, 165, 250, 0.22)',
      tintDark: 'rgba(96, 165, 250, 0.26)',
      tint2Light: 'rgba(167, 139, 250, 0.20)',
      tint2Dark: 'rgba(167, 139, 250, 0.24)',
    },
  },
  {
    id: 'sage',
    labelKey: 'botMascotPaletteSage',
    body: '#578772',
    eye: '#1E2027',
    tokens: {
      a: '#34D399',
      b: '#2DD4BF',
      c: '#A3E635',
      strokeLight: '#46735F',
      strokeDark: '#86EFAC',
      tintLight: 'rgba(87, 135, 114, 0.22)',
      tintDark: 'rgba(110, 175, 145, 0.26)',
      tint2Light: 'rgba(163, 230, 53, 0.18)',
      tint2Dark: 'rgba(163, 230, 53, 0.22)',
    },
  },
  {
    id: 'amber',
    labelKey: 'botMascotPaletteAmber',
    body: '#C8923C',
    eye: '#1E2027',
    tokens: {
      a: '#FBBF24',
      b: '#FB923C',
      c: '#FDE047',
      strokeLight: '#A87526',
      strokeDark: '#FCD34D',
      tintLight: 'rgba(217, 160, 68, 0.22)',
      tintDark: 'rgba(245, 185, 75, 0.26)',
      tint2Light: 'rgba(214, 118, 84, 0.20)',
      tint2Dark: 'rgba(235, 138, 102, 0.24)',
    },
  },
  {
    id: 'iris',
    labelKey: 'botMascotPaletteIris',
    body: '#7C6BB2',
    eye: '#1E2027',
    tokens: {
      a: '#A78BFA',
      b: '#60A5FA',
      c: '#F472B6',
      strokeLight: '#6756A0',
      strokeDark: '#C4B5FD',
      tintLight: 'rgba(147, 125, 214, 0.22)',
      tintDark: 'rgba(167, 139, 250, 0.26)',
      tint2Light: 'rgba(244, 114, 182, 0.18)',
      tint2Dark: 'rgba(244, 114, 182, 0.22)',
    },
  },
  {
    id: 'rose',
    labelKey: 'botMascotPaletteRose',
    body: '#C46C84',
    eye: '#1E2027',
    tokens: {
      a: '#FB7185',
      b: '#C084FC',
      c: '#FDA4AF',
      strokeLight: '#AA526B',
      strokeDark: '#FDA4AF',
      tintLight: 'rgba(214, 116, 142, 0.22)',
      tintDark: 'rgba(244, 132, 160, 0.26)',
      tint2Light: 'rgba(192, 132, 252, 0.18)',
      tint2Dark: 'rgba(192, 132, 252, 0.22)',
    },
  },
  {
    id: 'graphite',
    labelKey: 'botMascotPaletteGraphite',
    body: '#647082',
    eye: '#1E2027',
    tokens: {
      a: '#94A3B8',
      b: '#64748B',
      c: '#CBD5E1',
      strokeLight: '#525C6B',
      strokeDark: '#CBD5E1',
      tintLight: 'rgba(115, 125, 142, 0.20)',
      tintDark: 'rgba(160, 172, 192, 0.25)',
      tint2Light: 'rgba(148, 163, 184, 0.16)',
      tint2Dark: 'rgba(148, 163, 184, 0.22)',
    },
  },
]

const PALETTE_BY_HEX = new Map<string, MascotPalette>(
  MASCOT_PALETTES.map((item) => [item.body.toUpperCase(), item]),
)

export function findMascotPaletteByHex(hex?: string | null): MascotPalette | null {
  if (!hex) return null
  return PALETTE_BY_HEX.get(hex.trim().toUpperCase()) ?? null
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

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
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
  return [
    Math.round(clampUnit(rn + m, 0, 1) * 255),
    Math.round(clampUnit(gn + m, 0, 1) * 255),
    Math.round(clampUnit(bn + m, 0, 1) * 255),
  ]
}

function hslToHex(h: number, s: number, l: number): string {
  const [r, g, b] = hslToRgb(h, s, l)
  const toHex = (value: number) => value.toString(16).padStart(2, '0').toUpperCase()
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

function hslToRgba(h: number, s: number, l: number, alpha: number): string {
  const [r, g, b] = hslToRgb(h, s, l)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/**
 * 由点缀色 hex 自动推导协调的光核三色、亮暗描边与 Risograph 轻套色。
 * 预设色盘走手工精调配方；旧默认纯黑/纯白或低饱和灰自动映射为高质感石墨银，保证绝不脏糊或融底。
 */
export function deriveMascotAccentTokens(accentHex: string): MascotAccentTokens {
  const preset = findMascotPaletteByHex(accentHex)
  if (preset) return preset.tokens

  const rgb = parseHexRgb(accentHex)
  if (!rgb) return MASCOT_PALETTES[0].tokens

  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2])
  if (s < 0.1 || l < 0.12 || l > 0.92) {
    return MASCOT_PALETTES[MASCOT_PALETTES.length - 1].tokens
  }

  const baseSat = clampUnit(s, 0.36, 0.72)
  const glowSat = clampUnit(s * 1.1, 0.56, 0.86)
  return {
    a: hslToHex(h, glowSat, 0.62),
    b: hslToHex(h + 28, clampUnit(glowSat * 0.95, 0.5, 0.84), 0.64),
    c: hslToHex(h - 26, clampUnit(glowSat * 0.9, 0.48, 0.82), 0.70),
    strokeLight: hslToHex(h, clampUnit(baseSat * 1.05, 0.38, 0.75), clampUnit(l * 0.88, 0.34, 0.48)),
    strokeDark: hslToHex(h, clampUnit(glowSat, 0.58, 0.88), 0.74),
    tintLight: hslToRgba(h, clampUnit(baseSat * 1.05, 0.42, 0.78), 0.56, 0.22),
    tintDark: hslToRgba(h, clampUnit(glowSat, 0.52, 0.82), 0.64, 0.26),
    tint2Light: hslToRgba(h + 32, clampUnit(baseSat * 0.95, 0.38, 0.72), 0.58, 0.20),
    tint2Dark: hslToRgba(h + 32, clampUnit(glowSat * 0.95, 0.48, 0.78), 0.66, 0.24),
  }
}
