import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MAX_RUNTIME_MINUTES,
  MAX_RUNTIME_MINUTES,
  MIN_RUNTIME_MINUTES,
  isMaxRuntimeMinutesValid,
  maxRuntimeMinutesToMs,
  maxRuntimeMsToMinutes,
} from '../../src/components/agent-profiles/agent-runtime'
import {
  defaultAgentForm,
  validateAgentForm,
} from '../../src/components/agent-profiles/agent-profile-helpers'

describe('agent profile max runtime conversion', () => {
  it('keeps the UI input minimum aligned with the one-second runtime limit', async () => {
    const source = await readFile(new URL('../../src/components/agent-profiles/AgentProfileCapabilitiesSection.tsx', import.meta.url), 'utf8')

    expect(source).toContain('min={MIN_RUNTIME_MINUTES}')
    expect(source).toContain("{t('maxRuntimeMinutesHelp')}")
  })

  it('declares capability checkboxes, defaults them off, and saves their payload', async () => {
    const sources = await Promise.all([
      readFile(new URL('../../src/components/agent-profiles/AgentProfilesPage.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../../src/components/agent-profiles/AgentProfileCapabilitiesSection.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../../src/components/agent-profiles/agent-profile-helpers.ts', import.meta.url), 'utf8'),
    ])
    const source = sources.join('\n')
    expect(source).toContain("allowMcpTools: false")
    expect(source).toContain("allowAgentSkills: false")
    expect(source).toContain("checked={agentForm.allowMcpTools}")
    expect(source).toContain("checked={agentForm.allowAgentSkills}")
    expect(source).toContain("allowMcpTools: form.allowMcpTools")
    expect(source).toContain("allowAgentSkills: form.allowAgentSkills")
    expect(source).toContain("disabled={capabilityReadonly}")
  })

  it('defaults missing persisted values to 60 minutes', () => {
    expect(DEFAULT_MAX_RUNTIME_MINUTES).toBe(60)
    expect(maxRuntimeMsToMinutes()).toBe('60')
  })

  it('converts persisted milliseconds to concise editable minutes without losing millisecond precision', () => {
    expect(maxRuntimeMsToMinutes(3_600_000)).toBe('60')
    expect(maxRuntimeMsToMinutes(7_200_000)).toBe('120')
    expect(maxRuntimeMsToMinutes(90_000)).toBe('1.5')
    expect(maxRuntimeMsToMinutes(1_000)).toBe('0.016667')
    expect(maxRuntimeMinutesToMs(maxRuntimeMsToMinutes(1_000))).toBe(1_000)
  })

  it('rounds editable minutes back to persisted milliseconds without dropping below one second', () => {
    expect(maxRuntimeMinutesToMs('1')).toBe(60_000)
    expect(maxRuntimeMinutesToMs('1.5')).toBe(90_000)
    expect(maxRuntimeMinutesToMs(String(MIN_RUNTIME_MINUTES))).toBe(1_000)
    expect(maxRuntimeMinutesToMs('0.00001')).toBe(1_000)
  })

  it('keeps the save button clickable for validation feedback and aligns the 2h runtime cap with the server', async () => {
    const [formSource, pageSource] = await Promise.all([
      readFile(new URL('../../src/components/agent-profiles/AgentProfileForm.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../../src/components/agent-profiles/AgentProfilesPage.tsx', import.meta.url), 'utf8'),
    ])

    expect(formSource).toContain('disabled={agentLoading || aiFillLoading || modelReadonly}')
    expect(pageSource).toContain('const validationError = validateAgentForm(agentForm, { builtin: editingAgent?.builtin })')
    expect(MAX_RUNTIME_MINUTES).toBe(120)
    expect(isMaxRuntimeMinutesValid(maxRuntimeMsToMinutes(2 * 60 * 60 * 1000))).toBe(true)
  })

  it('accepts only values from one second through 120 minutes', () => {
    expect(MIN_RUNTIME_MINUTES).toBe(1000 / 60_000)
    expect(isMaxRuntimeMinutesValid(String(MIN_RUNTIME_MINUTES))).toBe(true)
    expect(isMaxRuntimeMinutesValid('0.016667')).toBe(true)
    expect(isMaxRuntimeMinutesValid('0.5')).toBe(true)
    expect(isMaxRuntimeMinutesValid('60')).toBe(true)
    expect(isMaxRuntimeMinutesValid('120')).toBe(true)
    expect(isMaxRuntimeMinutesValid('')).toBe(false)
    expect(isMaxRuntimeMinutesValid('0')).toBe(false)
    expect(isMaxRuntimeMinutesValid('0.016666')).toBe(false)
    expect(isMaxRuntimeMinutesValid('-1')).toBe(false)
    expect(isMaxRuntimeMinutesValid('120.01')).toBe(false)
    expect(isMaxRuntimeMinutesValid('not-a-number')).toBe(false)
  })

  it('returns explicit validation keys for custom and built-in agent forms', () => {
    const valid = {
      ...defaultAgentForm(),
      name: 'CodeReviewer',
      label: 'Code Reviewer',
      maxRuntimeMinutes: '120',
    }
    expect(validateAgentForm(valid)).toBeNull()
    expect(validateAgentForm({ ...valid, name: '' })).toBe('agentNameRequired')
    expect(validateAgentForm({ ...valid, name: 'a' })).toBe('agentNameInvalid')
    expect(validateAgentForm({ ...valid, name: '1agent' })).toBe('agentNameInvalid')
    expect(validateAgentForm({ ...valid, name: '中文名' })).toBe('agentNameInvalid')
    expect(validateAgentForm({ ...valid, label: '   ' })).toBe('agentLabelRequired')
    expect(validateAgentForm({ ...valid, allowedTools: [] })).toBe('agentToolsRequired')
    expect(validateAgentForm({ ...valid, maxRuntimeMinutes: '121' })).toBe('agentMaxRuntimeInvalid')
    expect(validateAgentForm({ ...valid, maxToolCalls: '0' })).toBe('agentMaxToolCallsInvalid')
    expect(validateAgentForm({ ...valid, maxToolCalls: '301' })).toBe('agentMaxToolCallsInvalid')
    expect(validateAgentForm({ ...valid, modelMode: 'fixed', fixedModelValue: '' })).toBe('agentFixedModelRequired')
    expect(validateAgentForm({ ...defaultAgentForm(), name: '', label: '', allowedTools: [] }, { builtin: true })).toBeNull()
    expect(validateAgentForm({ ...defaultAgentForm(), modelMode: 'fixed', fixedModelValue: '' }, { builtin: true })).toBe('agentFixedModelRequired')
  })
})
