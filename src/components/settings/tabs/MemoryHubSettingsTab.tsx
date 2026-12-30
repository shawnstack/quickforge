import { useState } from 'react'
import { DreamingSettingsTab } from '@/components/dreaming/DreamingSettingsTab'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { MemorySettingsTab } from './MemorySettingsTab'
import { WorkingMemorySettingsTab } from './WorkingMemorySettingsTab'

type MemorySubTab = 'profile' | 'notes' | 'curation'

const MEMORY_SUB_TABS = [
  { key: 'profile', label: 'memoryTabProfile' },
  { key: 'notes', label: 'memoryTabNotes' },
  { key: 'curation', label: 'memoryTabCuration' },
] as const

/** 统一记忆设置页：以分段切换聚合偏好记忆、工作笔记与自动整理，并保留已访问子页状态。 */
export function MemoryHubSettingsTab() {
  const [selected, setSelected] = useState<MemorySubTab>('profile')
  const [visited, setVisited] = useState<ReadonlySet<MemorySubTab>>(() => new Set<MemorySubTab>(['profile']))

  const selectTab = (next: MemorySubTab) => {
    setSelected(next)
    if (!visited.has(next)) {
      setVisited((prev) => new Set<MemorySubTab>([...prev, next]))
    }
  }

  return (
    <div className="quickforge-settings-stack">
      <div className="quickforge-settings-segmented self-start" role="tablist" aria-label={t('memory')}>
        {MEMORY_SUB_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={selected === tab.key}
            className={cn(
              'quickforge-settings-segmented-option',
              selected === tab.key && 'quickforge-settings-segmented-option-active',
            )}
            onClick={() => selectTab(tab.key)}
          >
            {t(tab.label)}
          </button>
        ))}
      </div>

      <div hidden={selected !== 'profile'} role="tabpanel">
        <MemorySettingsTab />
      </div>

      {visited.has('notes') ? (
        <div hidden={selected !== 'notes'} role="tabpanel">
          <WorkingMemorySettingsTab />
        </div>
      ) : null}

      {visited.has('curation') ? (
        <div hidden={selected !== 'curation'} role="tabpanel">
          <DreamingSettingsTab />
        </div>
      ) : null}
    </div>
  )
}
