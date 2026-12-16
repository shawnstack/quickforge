export const SSE_MESSAGE_UPDATE_THROTTLE_MS = 50

export const SSE_COALESCED_EVENTS = new Set(['message_update', 'tool_execution_update'])

export const SSE_BACKPRESSURE_BYTES = 4 * 1024 * 1024

const SSE_DROPPABLE_EVENTS = new Set(['message_update', 'tool_execution_update'])

/**
 * 合并流式增量事件的 SSE 写入器。
 *
 * 每个 token delta 都会产生一帧 message_update（帧内只带一份完整累积消息，
 * 见 `server/utils/sse-wire.mjs`），一回合累计写出量 O(N²)；高频工具输出
 * （长命令 / 流式工具日志）同理产生同量级的 tool_execution_update。
 * 窗口内每种事件只保留最后一帧，窗口到期后按到达顺序写出（trailing 合并）。
 *
 * 分槽的原因：message_update 与 tool_execution_update 会交错到达，单槽会让
 * 后到者顶掉前者，直接丢事件。两个槽共享一个窗口计时器，所以合计仍是最多
 * 20fps 的写出频率。
 *
 * 顺序保证：任何非合并事件到达时先 flush pending 帧再写该事件，
 * 否则客户端会先按终态清空流式容器、再收到迟到帧，导致已完成消息重复渲染。
 */
export function createSseUpdateThrottle({ write, windowMs = SSE_MESSAGE_UPDATE_THROTTLE_MS }) {
  const pending = new Map()
  const order = []
  let timer = null
  let disposed = false

  const clearTimer = () => {
    if (!timer) return
    clearTimeout(timer)
    timer = null
  }
  const writePending = () => {
    clearTimer()
    if (disposed || order.length === 0) return
    const keys = order.splice(0, order.length)
    for (const key of keys) {
      if (disposed) return
      const event = pending.get(key)
      pending.delete(key)
      if (event !== undefined) write(event)
    }
  }

  return {
    push(event) {
      if (disposed) return
      const type = event?.type
      if (!SSE_COALESCED_EVENTS.has(type)) {
        writePending()
        if (disposed) return
        write(event)
        return
      }
      const key = `${event?.sessionId ?? ''}\0${type}`
      if (!pending.has(key)) order.push(key)
      pending.set(key, event)
      if (timer) return
      timer = setTimeout(writePending, windowMs)
    },
    flush: writePending,
    dispose() {
      disposed = true
      clearTimer()
      pending.clear()
      order.length = 0
    },
  }
}

function isSseBackpressured(res) {
  return typeof res.writableLength === 'number' && res.writableLength > SSE_BACKPRESSURE_BYTES
}

export function writeSseKeepAlive(res) {
  if (isSseBackpressured(res)) return
  res.write(': ping\n\n')
}

const serializedFrameCache = new WeakMap()

function serializeFramePayload(data) {
  if (typeof data === 'string') return data
  if (data === null || typeof data !== 'object') return JSON.stringify(data)
  const cached = serializedFrameCache.get(data)
  if (cached !== undefined) return cached
  const text = JSON.stringify(data)
  serializedFrameCache.set(data, text)
  return text
}

export function writeSseEvent(res, event, data, id) {
  if (SSE_DROPPABLE_EVENTS.has(event) && isSseBackpressured(res)) return
  const payload = serializeFramePayload(data)
  const lines = payload.split('\n')
  if (Number.isInteger(id) && id > 0) res.write(`id: ${id}\n`)
  res.write(`event: ${event}\n`)
  for (const line of lines) {
    res.write(`data: ${line}\n`)
  }
  res.write('\n')
}
