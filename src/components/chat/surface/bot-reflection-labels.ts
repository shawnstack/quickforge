import { getAppLanguage } from '@/lib/i18n'
import type { ReflectionEvent } from './bot-reflection-events'

export const reflectionStages = ['collect', 'compare', 'analyze', 'organize', 'save'] as const

const labels = {
  zh: {
    title: { running: '它正在自省', done: '它完成了自省', unchanged: '自省已跳过', interrupted: '自省已让路', failed: '自省未完成', conflict: '自省遇到记忆冲突' },
    stage: { collect: '收集资料', compare: '核对工作记录', analyze: '复盘心跳和脚本', organize: '整理私有记忆', save: '核验并保存' },
    activity: {
      collect: '正在读取近期对话和私有记忆…', compare: '正在对照以往的工作记录…', analyze: '正在分析心跳记录和脚本清单…',
      organize: '正在检查相邻的重复记忆…', save: '正在核对记忆版本，保存本次记录…',
    },
    result: {
      unchanged: '没有新资料，未调用模型。', interrupted: '自省已停止，优先处理对话。',
      failed: '自省失败，未完成本次整理。', conflict: '记忆已有新版本，已跳过合并，保留最新内容。',
    },
    merged: (n: number) => `合并了 ${n} 条重复记忆。`, noMerge: '未改动记忆。', restored: '已恢复合并前的记忆。',
    saved: '自省记录已保存。', messages: (n: number) => `${n} 条对话节选`, scripts: (n: number) => `${n} 个脚本`,
    duplicates: (n: number) => `重复脚本：${n}`, readOnly: '脚本和心跳设置均未改动。',
    evidence: '查看整理明细', removed: '合并的重复行', limited: '部分资料不完整', waiting: '等待中', skipped: '未执行', stopped: '已停止',
    details: '本次自省过程', expand: '查看过程', elapsed: '耗时', scope: '仅分析本 Bot 的资料，不执行脚本。',
  },
  en: {
    title: { running: 'Reflecting', done: 'Reflection complete', unchanged: 'Reflection skipped', interrupted: 'Reflection interrupted', failed: 'Reflection failed', conflict: 'Memory conflict' },
    stage: { collect: 'Collect sources', compare: 'Compare work logs', analyze: 'Review heartbeats and scripts', organize: 'Organize private memory', save: 'Verify and save' },
    activity: {
      collect: 'Reading recent messages and private memory…', compare: 'Comparing previous work logs…', analyze: 'Reviewing heartbeat records and the script inventory…',
      organize: 'Checking for identical adjacent memory entries…', save: 'Checking the memory version and saving the report…',
    },
    result: {
      unchanged: 'No new material. The model was not called.', interrupted: 'Stopped to give the conversation priority.',
      failed: 'The review could not be completed.', conflict: 'Memory changed during the review. The merge was skipped to keep the latest version.',
    },
    merged: (n: number) => `Merged ${n} duplicate memory ${n === 1 ? 'entry' : 'entries'}.`, noMerge: 'Memory was not changed.', restored: 'Memory was restored to its pre-merge state.',
    saved: 'Reflection saved.', messages: (n: number) => `${n} message ${n === 1 ? 'excerpt' : 'excerpts'}`, scripts: (n: number) => `${n} ${n === 1 ? 'script' : 'scripts'}`,
    duplicates: (n: number) => `Duplicate scripts: ${n}`, readOnly: 'Scripts and heartbeat settings were not changed.',
    evidence: 'View cleanup details', removed: 'Duplicate lines merged', limited: 'Some sources were incomplete', waiting: 'Waiting', skipped: 'Not run', stopped: 'Stopped',
    details: 'Reflection steps', expand: 'View steps', elapsed: 'Elapsed', scope: 'Only this bot’s data is reviewed. Scripts are not run.',
  },
}

export function reflectionLabels(event: ReflectionEvent) {
  const l = labels[getAppLanguage()]
  const { status, stage, mergedCount, duplicateCount, messageCount, scriptCount } = event
  const memory = event.restored ? l.restored : mergedCount == null ? '' : mergedCount > 0 ? l.merged(mergedCount) : l.noMerge
  const duplicates = duplicateCount == null ? '' : l.duplicates(duplicateCount)
  const result = status === 'running' ? l.activity[stage] : status === 'done'
    ? [memory || l.saved, duplicateCount ? duplicates : '', l.readOnly].filter(Boolean).join(' ')
    : l.result[status]
  const facts = {
    collect: [messageCount != null && l.messages(messageCount), event.limited?.length && l.limited].filter(Boolean).join(' · '),
    compare: '',
    analyze: [scriptCount != null && l.scripts(scriptCount), duplicates].filter(Boolean).join(' · '),
    organize: status === 'done' ? memory : '',
    save: status === 'done' ? l.saved : '',
  }
  return { ...l, result, facts }
}
