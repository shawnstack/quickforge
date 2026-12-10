import {
  encodeMessagesChunked,
  MESSAGES_PAGE_LIMIT_MAX,
  MESSAGES_SPLIT_VALUE,
  messageDigest,
} from '../sqlite/session-state-repository.mjs'
import {
  assertPlanWritable,
  previewFromMessages,
  synchronize,
  withoutMessages,
} from './normalize.mjs'

// 与仓储行级 message_digest 对齐的尾消息摘要，用于重连与冲突校验
export function sessionMessagesTailDigest(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return ''
  return messageDigest(messages[messages.length - 1])
}

export function createSessionMessageOps({ repository, heavyOp }) {
  async function allMessages(record) {
    if (!record) return []
    const messages = []
    let offset = 0
    for (;;) {
      const page = await heavyOp('readMessagesPage', {
        scope: record.scope,
        projectId: record.projectId,
        sessionId: record.sessionId,
        limit: MESSAGES_PAGE_LIMIT_MAX,
        offset,
      })
      messages.push(...page.messages.map((row) => row.message))
      if (!page.hasMore || page.messages.length === 0) break
      offset = page.nextOffset
    }
    return messages
  }

  async function assembleState(record) {
    if (!record) return null
    if (record.state?.messageStorage !== MESSAGES_SPLIT_VALUE) return record.state
    const messages = Array.isArray(record.messages) ? record.messages : await allMessages(record)
    return { ...record.state, messages }
  }

  // 根据存储现状判定本次保存走 body-only、replace、append 还是尾部态 needs-materialize
  function messageStoragePlan(state, existing, { forceMessagesReplace = false, messagesBaseSeq = 0 } = {}) {
    const incoming = state?.messages
    if (incoming === undefined) return { mode: 'body-only' }
    if (!Array.isArray(incoming)) throw new TypeError('state.messages must be an array')
    if (forceMessagesReplace) return { mode: 'replace', messages: incoming }
    if (!existing) return { mode: 'replace', messages: incoming }
    if (incoming.length === 0) return { mode: 'replace', messages: incoming }
    const storedCount = repository().messageCount({ scope: existing.scope, projectId: existing.projectId, sessionId: existing.sessionId })
    const baseSeq = Number.isInteger(messagesBaseSeq) && messagesBaseSeq > 0 ? messagesBaseSeq : 0
    if (baseSeq > 0) {
      const memoryEnd = baseSeq + incoming.length
      if (memoryEnd < storedCount) return { mode: 'needs-materialize' }
      const newCount = memoryEnd - storedCount
      if (newCount === 0) {
        const last = repository().readLastMessage({ scope: existing.scope, projectId: existing.projectId, sessionId: existing.sessionId })
        if (last && last.digest !== messageDigest(incoming[incoming.length - 1])) {
          return { mode: 'needs-materialize' }
        }
        return { mode: 'body-only' }
      }
      return { mode: 'append', messages: incoming.slice(incoming.length - newCount) }
    }
    if (incoming.length < storedCount) return { mode: 'replace', messages: incoming }
    const tail = incoming.slice(storedCount)
    if (tail.length === 0) {
      if (storedCount > 0) {
        const last = repository().readLastMessage({ scope: existing.scope, projectId: existing.projectId, sessionId: existing.sessionId })
        if (last && last.digest !== messageDigest(incoming[storedCount - 1])) {
          return { mode: 'replace', messages: incoming }
        }
        const midSeq = Math.floor(storedCount / 2)
        if (midSeq !== storedCount - 1
          && repository().readMessageDigestAt({ scope: existing.scope, projectId: existing.projectId, sessionId: existing.sessionId, seq: midSeq }) !== messageDigest(incoming[midSeq])) {
          return { mode: 'replace', messages: incoming }
        }
      }
      return { mode: 'body-only' }
    }
    return { mode: 'append', messages: tail }
  }

  async function savePairWithPlan(state, metadata, options, plan, existing) {
    if (options.canPersist && !options.canPersist()) return null
    const sessionId = options.sessionId ?? state?.id ?? metadata?.id
    const record = synchronize(state, metadata, sessionId, existing)
    const finalMetadata = { ...record.metadata }
    if (plan.mode === 'replace' || plan.mode === 'append') {
      const fullMessages = Array.isArray(state.messages) ? state.messages : plan.messages
      finalMetadata.messageCount = plan.mode === 'append' ? fullMessages.length : plan.messages.length
      if (finalMetadata.preview === undefined) finalMetadata.preview = previewFromMessages(fullMessages)
    }
    const carriesEncoded = options.messagesEncoded !== undefined && (plan.mode === 'replace' || plan.mode === 'append')
    const finalRecord = carriesEncoded
      ? { ...record, metadata: finalMetadata, messagesEncoded: options.messagesEncoded }
      : { ...record, metadata: finalMetadata }
    let saved
    if (plan.mode === 'replace') {
      saved = await heavyOp('replaceMessages', finalRecord, plan.messages, {
        expectedRevision: options.expectedRevision,
        expectedStateVersion: options.expectedStateVersion,
      })
    } else if (plan.mode === 'append') {
      saved = await heavyOp('appendMessages', finalRecord, plan.messages, {
        expectedRevision: options.expectedRevision,
        expectedStateVersion: options.expectedStateVersion,
      })
    } else {
      saved = await heavyOp('save', withoutMessages(finalRecord), {
        expectedRevision: options.expectedRevision,
        expectedStateVersion: options.expectedStateVersion,
      })
    }
    const totalMessageCount = repository().messageCount({ scope: saved.scope, projectId: saved.projectId, sessionId: saved.sessionId })
    return {
      ...saved,
      messageStoragePlan: plan.mode,
      messagePlanRows: plan.mode === 'body-only' ? 0 : plan.messages.length,
      messageCount: totalMessageCount,
    }
  }

  async function savePair(state, metadata, options = {}) {
    const sessionId = options.sessionId ?? state?.id ?? metadata?.id
    const existing = options.fallback ?? (sessionId ? repository().findBySessionId(sessionId) : null)
    const plan = messageStoragePlan(state, existing, options)
    assertPlanWritable(plan, sessionId)
    return savePairWithPlan(state, metadata, options, plan, existing)
  }

  // 带 CAS expectedRevision 时在主线程分片编码消息，避免大 replace 阻塞事件循环
  async function savePairChunked(state, metadata, options = {}) {
    const sessionId = options.sessionId ?? state?.id ?? metadata?.id
    const existing = options.fallback ?? (sessionId ? repository().findBySessionId(sessionId) : null)
    const messages = Array.isArray(state?.messages) ? state.messages.slice() : state?.messages
    const snapshotState = messages === state?.messages ? state : { ...state, messages }
    const plan = messageStoragePlan(snapshotState, existing, options)
    assertPlanWritable(plan, sessionId)
    if (plan.mode !== 'replace' && plan.mode !== 'append') {
      return savePairWithPlan(state, metadata, options, plan, existing)
    }
    const messagesEncoded = await encodeMessagesChunked(plan.messages)
    return savePairWithPlan(snapshotState, metadata, { ...options, messagesEncoded }, plan, existing)
  }

  // 返回已存储会话的分表消息计数与尾消息摘要，辅助冲突检测
  function storedMessagesState(sessionId) {
    const record = repository().findBySessionId(sessionId)
    if (!record) return { split: false, count: 0, tailDigest: '' }
    const count = repository().messageCount({ scope: record.scope, projectId: record.projectId, sessionId })
    let tailDigest = ''
    if (count > 0) {
      tailDigest = repository().readLastMessage({ scope: record.scope, projectId: record.projectId, sessionId })?.digest ?? ''
    }
    return { split: true, count, tailDigest }
  }

  // 按绝对 seq 读取一条消息，仅查存储不触发会话恢复
  function readSessionMessageAt(sessionId, seq) {
    const record = repository().findBySessionId(sessionId)
    if (!record || !Number.isInteger(seq) || seq < 0) return null
    if (record.state?.messageStorage !== MESSAGES_SPLIT_VALUE) {
      const message = Array.isArray(record.state?.messages) ? record.state.messages[seq] : undefined
      return message ? { seq, message } : null
    }
    return repository().readMessageAt({
      scope: record.scope,
      projectId: record.projectId,
      sessionId: record.sessionId,
      seq,
    })
  }

  // 仅读取会话尾部窗口消息以降低首屏物化成本，返回正文状态、尾部消息和总数
  async function readSessionStateTail(sessionId, tailMessages) {
    const record = repository().findBySessionId(sessionId)
    if (!record) return null
    if (record.state?.messageStorage !== MESSAGES_SPLIT_VALUE) {
      return { state: record.state, messages: Array.isArray(record.state?.messages) ? record.state.messages : [], total: null }
    }
    const limit = Math.max(1, Math.min(Math.floor(tailMessages) || 1, MESSAGES_PAGE_LIMIT_MAX))
    const total = repository().messageCount({ scope: record.scope, projectId: record.projectId, sessionId: record.sessionId })
    const offset = Math.max(0, total - limit)
    const page = await heavyOp('readMessagesPage', {
      scope: record.scope,
      projectId: record.projectId,
      sessionId: record.sessionId,
      limit,
      offset,
    })
    return {
      state: record.state,
      messages: page.messages.map((row) => row.message),
      total: total > page.messages.length ? total : null,
    }
  }

  // 按客户端生成的 attachmentId 从存储消息中精确查找附件记录
  async function findSessionAttachmentRecord(sessionId, attachmentId) {
    if (typeof sessionId !== 'string' || !sessionId || typeof attachmentId !== 'string' || !attachmentId) return null
    const record = repository().findBySessionId(sessionId)
    if (!record) return null
    const scope = record.scope === 'project' ? 'project' : 'global'
    const projectId = scope === 'project' ? record.projectId : ''
    const needle = JSON.stringify(attachmentId)
    for (const row of repository().findMessageContaining({ scope, projectId, sessionId, needle })) {
      if (!Array.isArray(row.message?.attachments)) continue
      const attachment = row.message.attachments.find((candidate) => candidate && candidate.id === attachmentId)
      if (attachment) return attachment
    }
    return null
  }

  return {
    allMessages,
    assembleState,
    messageStoragePlan,
    savePairWithPlan,
    savePair,
    savePairChunked,
    storedMessagesState,
    readSessionMessageAt,
    readSessionStateTail,
    findSessionAttachmentRecord,
  }
}
