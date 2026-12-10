import type { SubagentRunI18n, SubagentRunPayload, SubagentRunStatus } from '../../../src/lib/subagent-run-detail'
import { subagentRunFingerprint } from '../../../src/lib/subagent-run-detail'

/** 测试环境用的 i18n stub，避免加载真实 i18n 到 pdfjs 的链路。 */
export const subagentRunTestI18n: SubagentRunI18n = (key, params) => {
  if (key === 'subagentRunning') return `${params?.name ?? ''} running`
  if (key === 'subagentCompleted') return `${params?.name ?? ''} completed`
  if (key === 'subagentFailed') return `${params?.name ?? ''} failed`
  if (key === 'subagentGeneral') return 'General'
  if (key === 'subagentExplore') return 'Explore'
  return 'Run subagent'
}

/** 构造带正确 fingerprint 的通用测试 SubagentRunPayload。 */
export function createTestSubagentRunPayload(
  runId: string,
  status: SubagentRunStatus,
  overrides: Partial<SubagentRunPayload> = {},
): SubagentRunPayload {
  const payload: Omit<SubagentRunPayload, 'fingerprint'> = {
    runId,
    name: 'explore',
    label: 'Explore',
    task: 'Find',
    context: '',
    expectedOutput: '',
    status,
    statusLabel: `Explore ${status}`,
    allowedTools: [],
    traceMessages: [],
    tools: [],
    pendingToolCalls: [],
    input: '',
    details: '',
    output: '',
    errorMessage: '',
    detailed: false,
    ...overrides,
  }
  return { ...payload, fingerprint: subagentRunFingerprint(payload) }
}
