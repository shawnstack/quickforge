import { t, type AppTextKey } from '@/lib/i18n'
import type { PersistedBrowserAction } from '@/lib/browser-history-client'

export type BrowserHistoryFilter = 'all' | 'nav' | 'interact' | 'capture' | 'error'

const STEP_LABEL_KEYS: Record<string, AppTextKey> = {
  navigate: 'liveBrowserStepNavigate',
  snapshot: 'liveBrowserStepSnapshot',
  click: 'liveBrowserStepClick',
  type: 'liveBrowserStepType',
  press_key: 'liveBrowserStepPressKey',
  scroll: 'liveBrowserStepScroll',
  wait_for: 'liveBrowserStepWaitFor',
  screenshot: 'liveBrowserStepScreenshot',
  evaluate: 'liveBrowserStepEvaluate',
}

/** 根据工具名返回本地化的操作步骤标题。 */
export function formatBrowserStepLabel(toolName: string): string {
  const key = STEP_LABEL_KEYS[toolName]
  return key ? t(key) : toolName
}

/** 将工具参数提炼为适合单行列表显示的简短摘要。 */
export function formatBrowserStepArgSummary(action: PersistedBrowserAction): string {
  const args = action.args || {}
  switch (action.toolName) {
    case 'navigate':
      return typeof args.url === 'string' ? args.url : action.url
    case 'click':
      return typeof args.ref === 'string' ? args.ref : ''
    case 'type': {
      const text = typeof args.text === 'string' ? args.text : ''
      const ref = typeof args.ref === 'string' ? `${args.ref} · ` : ''
      return text ? `${ref}"${text.length > 40 ? `${text.slice(0, 40)}…` : text}"` : ref
    }
    case 'press_key': {
      const mods = Array.isArray(args.modifiers) && args.modifiers.length > 0 ? `${args.modifiers.join('+')}+` : ''
      return typeof args.key === 'string' ? `${mods}${args.key}` : ''
    }
    case 'scroll':
      return typeof args.deltaY === 'number' ? `${args.deltaY > 0 ? '+' : ''}${args.deltaY}px` : ''
    case 'wait_for':
      return typeof args.text === 'string' ? `"${args.text}"` : ''
    case 'evaluate':
      return typeof args.expression === 'string' ? args.expression : ''
    default:
      return action.url || ''
  }
}

/** 按筛选条件判断操作记录是否应显示。 */
export function matchesBrowserHistoryFilter(action: PersistedBrowserAction, filter: BrowserHistoryFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'error') return action.status === 'error'
  if (filter === 'nav') return action.toolName === 'navigate'
  if (filter === 'capture') return action.toolName === 'screenshot' || Boolean(action.screenshotUrl)
  if (filter === 'interact') {
    return action.toolName === 'click'
      || action.toolName === 'type'
      || action.toolName === 'press_key'
      || action.toolName === 'scroll'
  }
  return true
}
