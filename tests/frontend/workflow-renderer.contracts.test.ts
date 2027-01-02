import { describe, expect, it } from 'vitest'
import { applyAppLanguageFromSnapshot, t } from '../../src/lib/i18n'

applyAppLanguageFromSnapshot('en')

describe('workflow renderer localization', () => {
  it('localizes the workflow summary across en and zh', () => {
    expect(t('workflowAgentCountMany', { count: 2 })).toBe('2 agents')
    expect(t('workflowDetailParallelGroup', { count: 3 })).toBe('Parallel · 3')
    applyAppLanguageFromSnapshot('zh')
    expect(t('workflowAgentCountMany', { count: 3 })).toBe('3 个智能体')
    expect(t('workflowToolCountMany', { count: 2 })).toBe('2 个工具')
    expect(t('workflowAgentToolCalls', { count: 4 })).toBe('4 次工具调用')
    expect(t('workflowTabTitle', { count: 5 })).toBe('工作流 · 5 阶段')
    expect(t('workflowDetailParallelGroup', { count: 3 })).toBe('并行执行 · 3 项')
    expect(t('workflowDetailBudgetButton')).toBe('配额')
    applyAppLanguageFromSnapshot('en')
  })
})
