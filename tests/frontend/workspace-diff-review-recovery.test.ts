import { afterEach, describe, expect, it, vi } from 'vitest'
import { getGitFileDiff } from '../../src/components/workspace/workspace-api'

function stubPendingFetch() {
  const calls: { url: string; signal: AbortSignal | undefined }[] = []
  vi.stubGlobal('fetch', vi.fn((url: string, init?: { signal?: AbortSignal }) => {
    calls.push({ url, signal: init?.signal })
    return new Promise<never>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
    })
  }))
  return calls
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('getGitFileDiff connection-pool guard', () => {
  it('aborts the request signal after the 10s timeout so the HTTP connection is released', async () => {
    vi.useFakeTimers()
    const calls = stubPendingFetch()
    const rejection = getGitFileDiff('project-a', 'src/deleted.ts').catch((error: unknown) => error)

    expect(calls[0]?.url).toBe('/api/git/file-diff?projectId=project-a&path=src%2Fdeleted.ts')
    const signal = calls[0]?.signal
    expect(signal?.aborted).toBe(false)

    await vi.advanceTimersByTimeAsync(9_999)
    expect(signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(signal?.aborted).toBe(true)

    const error = await rejection
    expect(error).toBeInstanceOf(DOMException)
    expect((error as DOMException).name).toBe('TimeoutError')
  })

  it('clears the timeout once the request settles successfully', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ path: 'src/a.ts', status: 'modified', oldContent: '', newContent: 'x' }))))
    await getGitFileDiff('project-b', 'src/a.ts')
    expect(vi.getTimerCount()).toBe(0)
  })
})
