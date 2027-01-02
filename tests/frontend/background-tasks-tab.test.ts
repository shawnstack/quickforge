import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  normalizePersistedPanelTabs,
  serializePanelTabs,
  type WorkspacePanelTab,
} from '../../src/components/workspace/workspace-inspector-tabs'
import { PANEL_TAB_ITEMS } from '../../src/components/workspace/workspace-panel-tabs'
import { BackgroundTasksTabContent } from '../../src/components/workspace/BackgroundTasksTabContent'
import { appTranslations } from '../../src/lib/i18n'
import type { BackgroundTaskView } from '../../src/lib/background-tasks-model'

function task(overrides: Partial<BackgroundTaskView> & Pick<BackgroundTaskView, 'taskId' | 'command' | 'status'>): BackgroundTaskView {
  return { toolCallId: `call-${overrides.taskId}`, ...overrides }
}

const runningTask = task({
  taskId: 'task-running',
  command: 'npm run dev',
  description: 'Dev server',
  status: 'running',
  startedAt: Date.UTC(2026, 0, 1, 0, 0, 0),
})

const completedTask = task({
  taskId: 'task-completed',
  command: 'npm run build',
  description: 'Build',
  status: 'completed',
  startedAt: Date.UTC(2026, 0, 1, 0, 0, 0),
  finishedAt: Date.UTC(2026, 0, 1, 0, 0, 30),
  durationMs: 30_000,
  exitCode: 0,
})

const renderTab = (tasks: BackgroundTaskView[]) =>
  renderToStaticMarkup(createElement(BackgroundTasksTabContent, { tasks }))

describe('background tasks tab registration', () => {
  it('persists and deduplicates background-tasks tabs', () => {
    const tabs: WorkspacePanelTab[] = [
      { id: 'files-1', kind: 'files' },
      { id: 'background-tasks-2', kind: 'background-tasks' },
    ]
    expect(serializePanelTabs(tabs, 'background-tasks-2').tabs).toEqual([
      { id: 'files-1', kind: 'files' },
      { id: 'background-tasks-2', kind: 'background-tasks' },
    ])
    expect(serializePanelTabs(tabs, 'background-tasks-2').activePanelTabId).toBe('background-tasks-2')
    expect(normalizePersistedPanelTabs([
      { id: 'background-tasks-1', kind: 'background-tasks' },
      { id: 'background-tasks-2', kind: 'background-tasks' },
    ])).toEqual([{ id: 'background-tasks-1', kind: 'background-tasks' }])
  })

  it('registers background-tasks in PANEL_TAB_ITEMS', () => {
    expect(PANEL_TAB_ITEMS.map((item) => item.kind)).toContain('background-tasks')
  })
})

describe('background tasks i18n contract', () => {
  const dictionaries: Record<'en' | 'zh', Record<string, string>> = {
    en: appTranslations.en,
    zh: appTranslations.zh,
  }

  const requiredKeys = [
    'backgroundTaskPanelTitle',
    'backgroundTaskEmpty',
    'backgroundTaskStopAll',
    'backgroundTaskFollow',
    'backgroundTaskLogHint',
    'backgroundTaskStatusRunning',
    'backgroundTaskStatusCompleted',
    'backgroundTaskStatusFailed',
    'backgroundTaskStatusTimedOut',
    'backgroundTaskStatusAborted',
  ] as const

  it('defines every required key with non-empty copy in both languages', () => {
    for (const key of requiredKeys) {
      expect(dictionaries.en[key]?.trim().length ?? 0).toBeGreaterThan(0)
      expect(dictionaries.zh[key]?.trim().length ?? 0).toBeGreaterThan(0)
    }
  })

  it('keeps the en and zh backgroundTask key sets aligned', () => {
    const enKeys = Object.keys(dictionaries.en).filter((key) => key.startsWith('backgroundTask'))
    const zhKeys = Object.keys(dictionaries.zh).filter((key) => key.startsWith('backgroundTask'))
    expect(enKeys.length).toBeGreaterThanOrEqual(requiredKeys.length)
    expect(zhKeys).toEqual(enKeys)
  })
})

describe('background tasks tab rendering', () => {
  it('renders the empty state when there are no tasks', () => {
    const markup = renderTab([])
    expect(markup).toContain('quickforge-background-tasks-empty')
    expect(markup).toContain('quickforge-background-tasks')
    expect(markup).not.toContain('quickforge-background-tasks-filters')
    expect(markup).not.toContain('quickforge-background-tasks-item')
  })

  it('renders header, filters, task rows and status dots for running and completed tasks', () => {
    const markup = renderTab([runningTask, completedTask])
    expect(markup).toContain('quickforge-background-tasks-header')
    expect(markup).toContain('quickforge-background-tasks-filters')
    expect(markup).toContain('quickforge-background-tasks-item')
    expect(markup).toContain('is-running')
    expect(markup).toContain('is-completed')
    expect(markup.match(/quickforge-background-tasks-item"/g)?.length).toBe(1)
    expect(markup).toContain('quickforge-background-tasks-item is-active')
  })

  it('renders both command strings and the selected detail panel', () => {
    const markup = renderTab([runningTask, completedTask])
    expect(markup).toContain('npm run dev')
    expect(markup).toContain('npm run build')
    expect(markup).toContain('quickforge-background-tasks-detail')
    expect(markup).toContain('quickforge-background-tasks-stop')
    expect(markup).toContain('quickforge-background-tasks-follow')
    expect(markup).toContain('quickforge-background-tasks-output')
  })

  it('never renders the selected-only detail panel without tasks', () => {
    const markup = renderTab([])
    expect(markup).not.toContain('quickforge-background-tasks-detail')
    expect(markup).not.toContain('quickforge-background-tasks-output')
  })
})
