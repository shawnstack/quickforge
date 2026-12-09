import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { requestErrorLogLevel } from '../../server/utils/response.mjs'

function withStatus(statusCode) {
  const error = new Error('boom')
  if (statusCode !== undefined) error.statusCode = statusCode
  return error
}

describe('requestErrorLogLevel：4xx 记 WARN、5xx 记 ERROR', () => {
  it('客户端错（4xx）不该冒充服务端出错', () => {
    for (const status of [400, 401, 403, 404, 409, 413, 423, 429]) {
      expect(requestErrorLogLevel(withStatus(status))).toBe('warn')
    }
  })

  it('服务端错（5xx）仍是 ERROR', () => {
    for (const status of [500, 502, 503]) {
      expect(requestErrorLogLevel(withStatus(status))).toBe('error')
    }
  })

  it('没有 statusCode 的异常按 ERROR（sendError 也会把它当 500 写出）', () => {
    expect(requestErrorLogLevel(withStatus(undefined))).toBe('error')
    expect(requestErrorLogLevel(undefined)).toBe('error')
    expect(requestErrorLogLevel(null)).toBe('error')
  })

  it('非数字 / 非 4xx 的 statusCode 一律 ERROR——宁可吵，不可漏', () => {
    expect(requestErrorLogLevel({ statusCode: '400' })).toBe('error')
    expect(requestErrorLogLevel({ statusCode: 0 })).toBe('error')
    expect(requestErrorLogLevel({ statusCode: 200 })).toBe('error')
    expect(requestErrorLogLevel({ statusCode: Number.NaN })).toBe('error')
  })

  it('接线：index.mjs 的请求级 catch 必须走这个函数', async () => {
    const source = await readFile(new URL('../../server/index.mjs', import.meta.url), 'utf8')
    expect(source).toContain('requestErrorLogLevel(error)')
  })
})
