import { describe, expect, it } from 'vitest'
import { localDateKey, serverLogFileName, serverLogFilePath } from '../../server/log-file-name.mjs'

describe('serverLogFileName', () => {
  it('本地 00:30 的文件名是本地当天，不跟着 UTC 回退一天', () => {
    const justAfterLocalMidnight = new Date(2026, 10, 17, 0, 30, 0)
    expect(localDateKey(justAfterLocalMidnight)).toBe('2026-11-17')
    expect(serverLogFileName(justAfterLocalMidnight)).toBe('server-2026-11-17.log')
  })

  it('本地 23:59 仍归当天（不因为 UTC 已跨日而提前翻页）', () => {
    const beforeLocalMidnight = new Date(2026, 10, 17, 23, 59, 0)
    expect(serverLogFileName(beforeLocalMidnight)).toBe('server-2026-11-17.log')
  })

  it('月日补零，路径 = logsDir 下的该文件名', () => {
    const firstOfMonth = new Date(2026, 0, 5, 9, 0, 0)
    expect(serverLogFileName(firstOfMonth)).toBe('server-2026-01-05.log')
    expect(serverLogFilePath('C:/logs', firstOfMonth).replace(/\\/g, '/')).toBe('C:/logs/server-2026-01-05.log')
  })
})
