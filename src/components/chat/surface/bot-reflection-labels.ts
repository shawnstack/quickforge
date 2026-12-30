import { getAppLanguage } from '@/lib/i18n'
import type { ReflectionEvent } from './bot-reflection-events'

export const reflectionStages = ['collect', 'compare', 'analyze', 'organize', 'save'] as const

const labels = {
  zh: {
    title: { running: '它正在自省', done: '它完成了自省', unchanged: '自省已跳过', interrupted: '自省已让路', failed: '自省未完成', conflict: '自省遇到工作区冲突' },
    stage: { collect: '收集资料', compare: '核对工作记录', analyze: '复盘心跳和脚本', organize: '整理工作区与记忆', save: '核验并保存' },
    activity: {
      collect: '正在读取近期对话和工作区概况…', compare: '正在对照以往的工作记录与快照…', analyze: '自省代理正在排查心跳、日志与脚本…',
      organize: '自省代理正在整理工作区文件与记忆…', save: '正在核对改动并保存快照与报告…',
    },
    result: {
      unchanged: '没有新资料，未启动自省代理。', interrupted: '自省已停止并还原未完成改动，优先处理对话。',
      failed: '自省失败，已保持工作区原状。', conflict: '文件在别处有更新，已跳过改动并保留最新内容。',
    },
    changedFiles: (n: number) => `整理并修改了 ${n} 个文件。`,
    noFileChanges: '未改动工作区文件。',
    toolCalls: (n: number) => `${n} 次工具调用`,
    merged: (n: number) => `合并了 ${n} 条重复记忆。`, noMerge: '未改动记忆。', restored: '已恢复自省前的快照。',
    saved: '自省记录与快照已保存。', messages: (n: number) => `${n} 条对话节选`, scripts: (n: number) => `${n} 个脚本`,
    duplicates: (n: number) => `重复脚本：${n}`, readOnly: '改动前已留存完整工作区快照，可在设置页一键恢复。',
    evidence: '查看整理明细', removed: '合并的重复行', limited: '部分资料不完整', waiting: '等待中', skipped: '未执行', stopped: '已停止',
    details: '本次自省过程', expand: '查看过程', elapsed: '耗时', scope: '独立自省代理仅在当前 Bot 工作区内读写，不污染对话上下文。',
    action: { created: '新增', modified: '修改', deleted: '删除' },
  },
  en: {
    title: { running: 'Reflecting', done: 'Reflection complete', unchanged: 'Reflection skipped', interrupted: 'Reflection interrupted', failed: 'Reflection failed', conflict: 'Workspace conflict' },
    stage: { collect: 'Collect sources', compare: 'Compare work logs', analyze: 'Review heartbeats and scripts', organize: 'Organize workspace & memory', save: 'Verify and save' },
    activity: {
      collect: 'Reading recent messages and workspace overview…', compare: 'Comparing previous work logs and snapshots…', analyze: 'Reflection subagent is inspecting heartbeats, logs, and scripts…',
      organize: 'Reflection subagent is organizing workspace files and memory…', save: 'Verifying changes and saving snapshot and report…',
    },
    result: {
      unchanged: 'No new material. The reflection subagent did not run.', interrupted: 'Stopped and reverted partial edits to prioritize the conversation.',
      failed: 'The review could not be completed. Workspace files remain unchanged.', conflict: 'Files changed elsewhere during review. Kept the latest version.',
    },
    changedFiles: (n: number) => `Updated ${n} workspace ${n === 1 ? 'file' : 'files'}.`,
    noFileChanges: 'No workspace files were modified.',
    toolCalls: (n: number) => `${n} tool ${n === 1 ? 'call' : 'calls'}`,
    merged: (n: number) => `Merged ${n} duplicate memory ${n === 1 ? 'entry' : 'entries'}.`, noMerge: 'Memory was not changed.', restored: 'Workspace was restored to its pre-reflection snapshot.',
    saved: 'Reflection report and snapshot saved.', messages: (n: number) => `${n} message ${n === 1 ? 'excerpt' : 'excerpts'}`, scripts: (n: number) => `${n} ${n === 1 ? 'script' : 'scripts'}`,
    duplicates: (n: number) => `Duplicate scripts: ${n}`, readOnly: 'A pre-run snapshot is saved for one-click restore in settings.',
    evidence: 'View cleanup details', removed: 'Duplicate lines merged', limited: 'Some sources were incomplete', waiting: 'Waiting', skipped: 'Not run', stopped: 'Stopped',
    details: 'Reflection steps', expand: 'View steps', elapsed: 'Elapsed', scope: 'The reflection subagent works only inside this bot’s workspace without altering chat history.',
    action: { created: 'Created', modified: 'Modified', deleted: 'Deleted' },
  },
}

export function reflectionLabels(event: ReflectionEvent) {
  const l = labels[getAppLanguage()]
  const { status, stage, mergedCount, changedFileCount, toolCallCount, duplicateCount, messageCount, scriptCount } = event
  const changeSummary = event.restored
    ? l.restored
    : changedFileCount != null
      ? (changedFileCount > 0 ? l.changedFiles(changedFileCount) : l.noFileChanges)
      : mergedCount == null ? '' : mergedCount > 0 ? l.merged(mergedCount) : l.noMerge
  const duplicates = duplicateCount == null ? '' : l.duplicates(duplicateCount)
  const result = status === 'running' ? l.activity[stage] : status === 'done'
    ? [changeSummary || l.saved, duplicateCount ? duplicates : '', l.readOnly].filter(Boolean).join(' ')
    : l.result[status]
  const facts = {
    collect: [messageCount != null && l.messages(messageCount), event.limited?.length && l.limited].filter(Boolean).join(' · '),
    compare: '',
    analyze: [
      scriptCount != null && l.scripts(scriptCount),
      duplicates,
      toolCallCount != null && toolCallCount > 0 && l.toolCalls(toolCallCount),
    ].filter(Boolean).join(' · '),
    organize: status === 'done' ? changeSummary : '',
    save: status === 'done' ? l.saved : '',
  }
  return { ...l, result, facts }
}
