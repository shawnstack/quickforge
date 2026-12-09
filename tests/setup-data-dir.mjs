import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll } from 'vitest'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quickforge-vitest-'))
process.env.QUICKFORGE_DATA_DIR = dataDir

afterAll(() => {
  try {
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
  } catch {
    /* 句柄未释放就留着，不影响测试结论。 */
  }
})
