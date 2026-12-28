const VISUAL_HISTORY_TOOLS = new Set(['navigate', 'click', 'type', 'press_key', 'scroll', 'evaluate'])

/** 在工具执行或手动导航结束后按需捕获快照并回调持久化钩子（异常吞掉不干扰主流程）。 */
export function createHostHistoryTracker({ sessionId, onActionRecorded = null, onManualNavigation = null }) {
  let lastActionHighlight = null
  let hasCapturedPreview = false

  async function captureSnapshot(toolName, result, { cdp, actions }) {
    if (toolName === 'screenshot' && Buffer.isBuffer(result?.buffer) && result.buffer.byteLength > 0) {
      hasCapturedPreview = true
      return { screenshotBuffer: result.buffer, screenshotMimeType: 'image/png' }
    }
    if (!cdp?.attached || !actions?.url) {
      return { screenshotBuffer: null, screenshotMimeType: 'image/jpeg' }
    }
    if (!VISUAL_HISTORY_TOOLS.has(toolName) && hasCapturedPreview) {
      return { screenshotBuffer: null, screenshotMimeType: 'image/jpeg' }
    }
    try {
      const buffer = await actions.capturePreviewSnapshot()
      if (buffer && buffer.byteLength > 0) {
        hasCapturedPreview = true
        return { screenshotBuffer: buffer, screenshotMimeType: 'image/jpeg' }
      }
    } catch {
      return { screenshotBuffer: null, screenshotMimeType: 'image/jpeg' }
    }
    return { screenshotBuffer: null, screenshotMimeType: 'image/jpeg' }
  }

  return {
    beginAction() {
      lastActionHighlight = null
    },
    recordHighlight(payload) {
      lastActionHighlight = payload
    },
    async finishAction({ toolName, args, outcome, startedAt, cdp, actions }) {
      const highlight = lastActionHighlight
      lastActionHighlight = null
      if (typeof onActionRecorded !== 'function') return
      try {
        const snapshot = await captureSnapshot(toolName, outcome, { cdp, actions })
        const finishedAt = Date.now()
        await onActionRecorded({
          browserSessionId: sessionId,
          toolName,
          args,
          result: outcome,
          status: outcome?.ok === false ? 'error' : 'ok',
          url: actions?.url || (typeof outcome?.url === 'string' ? outcome.url : ''),
          title: actions?.title || (typeof outcome?.title === 'string' ? outcome.title : ''),
          highlight,
          durationMs: Math.max(0, finishedAt - startedAt),
          createdAt: finishedAt,
          screenshotBuffer: snapshot.screenshotBuffer,
          screenshotMimeType: snapshot.screenshotMimeType,
        })
      } catch {
        return
      }
    },
    async finishManualNavigation({ result, cdp, actions }) {
      if (typeof onManualNavigation !== 'function') return
      try {
        const snapshot = await captureSnapshot('navigate', result, { cdp, actions })
        await onManualNavigation({
          browserSessionId: sessionId,
          url: actions?.url || (typeof result?.url === 'string' ? result.url : ''),
          title: actions?.title || (typeof result?.title === 'string' ? result.title : ''),
          error: result?.ok === false && typeof result?.message === 'string' ? result.message : null,
          updatedAt: Date.now(),
          screenshotBuffer: snapshot.screenshotBuffer,
          screenshotMimeType: snapshot.screenshotMimeType,
        })
      } catch {
        return
      }
    },
  }
}
