import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export const BOT_META_DIR = '.bot'
export const BOT_INBOX_FILE = path.join(BOT_META_DIR, 'inbox.md')
export const BOT_INBOX_ARCHIVE_FILE = path.join(BOT_META_DIR, 'inbox-processed.md')

const inboxQueues = new Map()

function withInboxLock(workspacePath, operation) {
  const key = path.resolve(workspacePath)
  const tail = inboxQueues.get(key) ?? Promise.resolve()
  const next = tail.then(operation, operation)
  const settled = next.catch(() => undefined).finally(() => {
    if (inboxQueues.get(key) === settled) inboxQueues.delete(key)
  })
  inboxQueues.set(key, settled)
  return next
}

/** 投喂：把一段话按时间戳追加进 .bot/inbox.md（同目录操作串行化）。 */
export async function appendBotInbox(bot, text) {
  const file = path.join(bot.workspacePath, BOT_INBOX_FILE)
  return withInboxLock(bot.workspacePath, async () => {
    await fs.mkdir(path.dirname(file), { recursive: true })
    const stamped = `\n## ${new Date().toISOString()}\n\n${String(text ?? '').trim()}\n`
    await fs.appendFile(file, stamped, 'utf8')
    return file
  })
}

/** 读取当前尚未消费的投喂正文。 */
export async function readBotInbox(bot) {
  const file = path.join(bot.workspacePath, BOT_INBOX_FILE)
  try {
    return await fs.readFile(file, 'utf8')
  } catch {
    return ''
  }
}

/** 原子认领当前收件箱正文，期间新到投喂写入全新的 inbox.md 不会被吞掉。 */
export async function claimBotInbox(bot) {
  const file = path.join(bot.workspacePath, BOT_INBOX_FILE)
  const claimFile = path.join(bot.workspacePath, BOT_META_DIR, `inbox.claiming-${randomUUID()}.md`)
  return withInboxLock(bot.workspacePath, async () => {
    try {
      await fs.rename(file, claimFile)
    } catch (error) {
      if (error?.code === 'ENOENT') return null
      throw error
    }
    const raw = await fs.readFile(claimFile, 'utf8').catch(() => '')
    const content = raw.trim()
    if (!content) {
      await fs.unlink(claimFile).catch(() => {})
      return null
    }
    return { claimFile, raw, content }
  })
}

/** 心跳成功发出后，将已认领的投喂归档到 .bot/inbox-processed.md 并清理临时文件。 */
export async function archiveClaimedInbox(bot, claimed) {
  if (!claimed?.claimFile) return
  const archiveFile = path.join(bot.workspacePath, BOT_INBOX_ARCHIVE_FILE)
  await fs.mkdir(path.dirname(archiveFile), { recursive: true })
  const record = `\n<!-- processed:${new Date().toISOString()} -->\n${claimed.raw.trim()}\n`
  await fs.appendFile(archiveFile, record, 'utf8')
  await fs.unlink(claimed.claimFile).catch(() => {})
}

/** 心跳启动失败时，将已认领的投喂归还到 .bot/inbox.md 头部，保留期间新到达的内容。 */
export async function releaseClaimedInbox(bot, claimed) {
  if (!claimed?.claimFile) return
  const file = path.join(bot.workspacePath, BOT_INBOX_FILE)
  await withInboxLock(bot.workspacePath, async () => {
    const newer = await fs.readFile(file, 'utf8').catch(() => '')
    const combined = newer.trim() ? `${claimed.raw.trimEnd()}\n\n${newer.trimStart()}` : claimed.raw
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, combined, 'utf8')
    await fs.unlink(claimed.claimFile).catch(() => {})
  })
}
