import type { ReactElement } from 'react'
import type { MascotShapeId } from './mascot-geometry'
import type { MascotInteractHandlers } from './mascot-interactions'
import { renderCatDefs, renderCatShape, type CatShapeId } from './shapes/cat-shapes'
import { renderOrbDefs, renderOrbOrEditorialShape } from './shapes/orb-editorial-shapes'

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

function isCatShape(shape: MascotShapeId): shape is CatShapeId {
  return shape.startsWith('cat_')
}

/** 渲染各系列款型所需的独立 SVG defs（按需输出，ID 经 useId 隔离）。 */
export function renderMascotDefs(
  shape: MascotShapeId,
  ids: MascotShapeDefIds,
  compact: boolean,
): ReactElement | null {
  if (isCatShape(shape)) return renderCatDefs(shape, ids)
  return renderOrbDefs(shape, ids, compact)
}

/** 按系列路由渲染全部 11 款纯 SVG 精雕造型，便于后续按系列文件扩展新家族。 */
export function renderMascotShape(
  shape: MascotShapeId,
  ids: MascotShapeDefIds,
  compact: boolean,
  ballHandlers: Partial<MascotInteractHandlers>,
): ReactElement {
  if (isCatShape(shape)) return renderCatShape(shape, ids, compact, ballHandlers)
  return renderOrbOrEditorialShape(shape, ids, compact, ballHandlers)
}
