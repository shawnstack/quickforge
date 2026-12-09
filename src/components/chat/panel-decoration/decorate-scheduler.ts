export type ChatDecorateMode = 'streaming' | 'full'

export type ChatDecorateScheduler = {
  schedule: (mode?: ChatDecorateMode) => void
  cancel: () => void
}

export function createChatDecorateScheduler(
  run: (mode: ChatDecorateMode) => void,
  requestFrame: (callback: FrameRequestCallback) => number,
  cancelFrame: (handle: number) => void,
): ChatDecorateScheduler {
  let frame: number | undefined
  let pending: ChatDecorateMode | null = null

  const schedule = (mode: ChatDecorateMode = 'full') => {
    if (pending === null || mode === 'full') pending = mode
    if (frame !== undefined) return
    frame = requestFrame(() => {
      frame = undefined
      const next = pending ?? 'full'
      pending = null
      run(next)
    })
  }

  return {
    schedule,
    cancel() {
      if (frame !== undefined) cancelFrame(frame)
      frame = undefined
      pending = null
    },
  }
}
