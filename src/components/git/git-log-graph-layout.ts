import type { GitLogCommit } from '@/components/workspace/workspace-types'

export type CommitGraphEdge = {
  fromLane: number
  toLane: number
  colorIndex: number
}

export type CommitGraphRow = {
  commit: GitLogCommit
  lane: number
  colorIndex: number
  isMerge: boolean
  topEdges: CommitGraphEdge[]
  bottomEdges: CommitGraphEdge[]
  laneCount: number
}

type LaneSlot = {
  hash: string
  colorIndex: number
}

export const COMMIT_GRAPH_LANE_GAP = 14
export const COMMIT_GRAPH_LANE_PADDING_X = 11

/** 计算提交图谱列所需的 SVG 宽度。 */
export function commitGraphWidth(maxLanes: number) {
  const clamped = Math.max(2, Math.min(maxLanes, 8))
  return COMMIT_GRAPH_LANE_PADDING_X * 2 + (clamped - 1) * COMMIT_GRAPH_LANE_GAP
}

export const COMMIT_GRAPH_PALETTE = [
  'var(--qf-git-lane-0)',
  'var(--qf-git-lane-1)',
  'var(--qf-git-lane-2)',
  'var(--qf-git-lane-3)',
  'var(--qf-git-lane-4)',
  'var(--qf-git-lane-5)',
]

function firstFreeLane(lanes: Array<LaneSlot | null>): number {
  const emptyIndex = lanes.findIndex((slot) => slot === null)
  return emptyIndex >= 0 ? emptyIndex : lanes.length
}

function trimTrailingNulls(lanes: Array<LaneSlot | null>) {
  while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
    lanes.pop()
  }
}

/** 为 Git 提交列表计算多轨彩色 DAG 布局，支持分支分叉、合流收敛与多父提交。 */
export function computeCommitGraphRows(commits: GitLogCommit[]): { rows: CommitGraphRow[]; maxLanes: number } {
  const lanes: Array<LaneSlot | null> = []
  const rows: CommitGraphRow[] = []
  let nextColor = 0
  let maxLanes = 1

  for (const commit of commits) {
    const matchingLaneIndices: number[] = []
    for (let index = 0; index < lanes.length; index += 1) {
      if (lanes[index]?.hash === commit.hash) {
        matchingLaneIndices.push(index)
      }
    }

    let lane: number
    let colorIndex: number
    const topEdges: CommitGraphEdge[] = []

    if (matchingLaneIndices.length > 0) {
      lane = matchingLaneIndices[0]
      colorIndex = lanes[lane]!.colorIndex
      for (const matchedIndex of matchingLaneIndices) {
        topEdges.push({
          fromLane: matchedIndex,
          toLane: lane,
          colorIndex: lanes[matchedIndex]!.colorIndex,
        })
        if (matchedIndex !== lane) {
          lanes[matchedIndex] = null
        }
      }
    } else {
      lane = firstFreeLane(lanes)
      colorIndex = nextColor % COMMIT_GRAPH_PALETTE.length
      nextColor += 1
      lanes[lane] = { hash: commit.hash, colorIndex }
    }

    for (let index = 0; index < lanes.length; index += 1) {
      const slot = lanes[index]
      if (!slot || index === lane) continue
      topEdges.push({
        fromLane: index,
        toLane: index,
        colorIndex: slot.colorIndex,
      })
    }

    const bottomEdges: CommitGraphEdge[] = []
    for (let index = 0; index < lanes.length; index += 1) {
      const slot = lanes[index]
      if (!slot || index === lane) continue
      bottomEdges.push({
        fromLane: index,
        toLane: index,
        colorIndex: slot.colorIndex,
      })
    }

    const parents = commit.parents
    if (parents.length === 0) {
      lanes[lane] = null
    } else {
      const firstParent = parents[0]
      const existingFirstLane = lanes.findIndex((slot, index) => index !== lane && slot?.hash === firstParent)
      if (existingFirstLane >= 0) {
        bottomEdges.push({
          fromLane: lane,
          toLane: existingFirstLane,
          colorIndex,
        })
        lanes[lane] = null
      } else {
        lanes[lane] = { hash: firstParent, colorIndex }
        bottomEdges.push({
          fromLane: lane,
          toLane: lane,
          colorIndex,
        })
      }

      for (let parentIndex = 1; parentIndex < parents.length; parentIndex += 1) {
        const parentHash = parents[parentIndex]
        const existingLane = lanes.findIndex((slot) => slot?.hash === parentHash)
        if (existingLane >= 0) {
          bottomEdges.push({
            fromLane: lane,
            toLane: existingLane,
            colorIndex: lanes[existingLane]!.colorIndex,
          })
        } else {
          const targetLane = firstFreeLane(lanes)
          const branchColor = nextColor % COMMIT_GRAPH_PALETTE.length
          nextColor += 1
          lanes[targetLane] = { hash: parentHash, colorIndex: branchColor }
          bottomEdges.push({
            fromLane: lane,
            toLane: targetLane,
            colorIndex: branchColor,
          })
        }
      }
    }

    const rowLaneCount = Math.max(
      lane + 1,
      lanes.length,
      ...topEdges.map((edge) => Math.max(edge.fromLane, edge.toLane) + 1),
      ...bottomEdges.map((edge) => Math.max(edge.fromLane, edge.toLane) + 1),
    )
    maxLanes = Math.max(maxLanes, rowLaneCount)

    rows.push({
      commit,
      lane,
      colorIndex,
      isMerge: parents.length > 1,
      topEdges,
      bottomEdges,
      laneCount: rowLaneCount,
    })

    trimTrailingNulls(lanes)
  }

  return { rows, maxLanes }
}
