import {
  COMMIT_GRAPH_LANE_GAP,
  COMMIT_GRAPH_LANE_PADDING_X,
  COMMIT_GRAPH_PALETTE,
  type CommitGraphRow,
} from './git-log-graph-layout'

const ROW_HEIGHT = 30
const NODE_Y = ROW_HEIGHT / 2

function laneX(lane: number) {
  return COMMIT_GRAPH_LANE_PADDING_X + lane * COMMIT_GRAPH_LANE_GAP
}

function laneStroke(colorIndex: number) {
  return COMMIT_GRAPH_PALETTE[colorIndex % COMMIT_GRAPH_PALETTE.length]
}

/** 渲染单行提交对应的多轨彩色 SVG 分叉与合流图形。 */
export function GitLogGraphCell({ row, width }: { row: CommitGraphRow; width: number }) {
  const cx = laneX(row.lane)
  const nodeColor = laneStroke(row.colorIndex)

  return (
    <svg
      width={width}
      height={ROW_HEIGHT}
      viewBox={`0 0 ${width} ${ROW_HEIGHT}`}
      className="block shrink-0"
      aria-hidden="true"
    >
      {row.topEdges.map((edge, index) => {
        const x1 = laneX(edge.fromLane)
        const x2 = laneX(edge.toLane)
        const stroke = laneStroke(edge.colorIndex)
        if (x1 === x2) {
          return (
            <line
              key={`t-${index}`}
              x1={x1}
              y1={0}
              x2={x2}
              y2={NODE_Y}
              stroke={stroke}
              strokeWidth={1.75}
              strokeOpacity={0.78}
            />
          )
        }
        return (
          <path
            key={`t-${index}`}
            d={`M ${x1} 0 C ${x1} ${NODE_Y * 0.6}, ${x2} ${NODE_Y * 0.4}, ${x2} ${NODE_Y}`}
            fill="none"
            stroke={stroke}
            strokeWidth={1.75}
            strokeOpacity={0.78}
          />
        )
      })}

      {row.bottomEdges.map((edge, index) => {
        const x1 = laneX(edge.fromLane)
        const x2 = laneX(edge.toLane)
        const stroke = laneStroke(edge.colorIndex)
        if (x1 === x2) {
          return (
            <line
              key={`b-${index}`}
              x1={x1}
              y1={NODE_Y}
              x2={x2}
              y2={ROW_HEIGHT}
              stroke={stroke}
              strokeWidth={1.75}
              strokeOpacity={0.78}
            />
          )
        }
        return (
          <path
            key={`b-${index}`}
            d={`M ${x1} ${NODE_Y} C ${x1} ${NODE_Y + 9}, ${x2} ${NODE_Y + 6}, ${x2} ${ROW_HEIGHT}`}
            fill="none"
            stroke={stroke}
            strokeWidth={1.75}
            strokeOpacity={0.78}
          />
        )
      })}

      {row.isMerge ? (
        <circle cx={cx} cy={NODE_Y} r={4.2} fill="var(--background)" stroke={nodeColor} strokeWidth={2} />
      ) : (
        <circle cx={cx} cy={NODE_Y} r={3.5} fill={nodeColor} stroke="var(--background)" strokeWidth={1.4} />
      )}
    </svg>
  )
}
