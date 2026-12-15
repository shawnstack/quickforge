import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { GitBranch } from 'lucide-react'
import { t } from '@/lib/i18n'
import type { ContextUsageInfo } from './chat-utils'
import { formatTokens } from './chat-utils'
import { createContextUsageTipController } from './context-usage-popover'

type ServerContextUsageBreakdown = {
  systemPromptTokens?: number
  messagesTokens?: number
  toolsTokens?: number
  skillsTokens?: number
  mcpTokens?: number
  providerUsageTokens?: number
  trailingTokens?: number
}

type ServerContextUsageInfo = {
  contextWindow?: number
  inputTokens?: number
  inputTokenSource?: 'provider' | 'estimated' | 'unavailable'
  isCompacted?: boolean
  compactedUpToIndex?: number
  originalMessageCount?: number
  effectiveMessageCount?: number
  breakdown?: ServerContextUsageBreakdown
}

type ContextUsageOptions = {
  panel: HTMLElement
  getContextWindow: () => number
  getServerContextUsage?: () => ServerContextUsageInfo | null | undefined
  getIsCompacted?: () => boolean
  getGitBranch?: () => string | undefined
  onGitBranchClick?: () => void
  renderInline?: boolean
  renderModelRing?: boolean | (() => boolean)
  onDisplayChange?: (info: ContextUsageDisplayInfo) => void
  getCompactionState?: () => ContextUsageCompactionState
  onCompact?: () => void
}

export type ContextUsageCompactionState = {
  compacting: boolean
  disabled: boolean
}

export type ContextUsageDisplayInfo = {
  gitBranch?: string
  context?: {
    percent: number
    color: string
    label: string
    title: string
  }
}

export function isSameContextUsageDisplayInfo(left?: ContextUsageDisplayInfo, right?: ContextUsageDisplayInfo) {
  if (left === right) return true
  if (!left || !right || left.gitBranch !== right.gitBranch) return false
  if (!left.context || !right.context) return left.context === right.context
  return left.context.percent === right.context.percent
    && left.context.color === right.context.color
    && left.context.label === right.context.label
    && left.context.title === right.context.title
}

function usageColor(percent: number) {
  const colorPercent = Math.min(100, Math.max(0, percent))
  const hue = Math.round(142 - (142 * colorPercent / 100))
  return `hsl(${hue} 72% 45%)`
}

export function normalizeServerContextUsage(usage: ServerContextUsageInfo, contextWindow: number): ContextUsageInfo {
  const reportedInputTokens = Math.max(0, Number(usage.inputTokens) || 0)
  const displayWindow = Math.max(0, Number(contextWindow) || Number(usage.contextWindow) || 0)
  const isUnknown = usage.inputTokenSource === 'unavailable' || reportedInputTokens <= 0
  const inputTokens = isUnknown ? 0 : reportedInputTokens
  const percent = !isUnknown && displayWindow > 0 ? Math.round((inputTokens / displayWindow) * 1000) / 10 : 0
  const inputTokenSource: ContextUsageInfo['inputTokenSource'] = isUnknown
    ? 'unavailable'
    : (usage.inputTokenSource === 'estimated' ? 'estimated' : 'provider')
  return {
    contextWindow: displayWindow,
    inputTokens,
    inputTokenSource,
    percent,
    color: usageColor(percent),
    isCompacted: usage.isCompacted,
    compactedUpToIndex: usage.compactedUpToIndex,
    originalMessageCount: usage.originalMessageCount,
    effectiveMessageCount: usage.effectiveMessageCount,
    breakdown: usage.breakdown,
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatOptionalTokens(value: unknown): string | null {
  const tokens = Math.max(0, Number(value) || 0)
  return tokens > 0 ? formatTokens(tokens) : null
}

export function contextUsageBreakdownRows(breakdown?: ServerContextUsageBreakdown): Array<[string, string]> {
  return [
    [t('contextUsageSystemPromptLabel'), formatOptionalTokens(breakdown?.systemPromptTokens)],
    [t('contextUsageToolsSchemaLabel'), formatOptionalTokens(breakdown?.toolsTokens)],
    [t('contextUsageMessagesLabel'), formatOptionalTokens(breakdown?.messagesTokens)],
    [t('contextUsageSkillsLabel'), formatOptionalTokens(breakdown?.skillsTokens)],
    [t('contextUsageMcpLabel'), formatOptionalTokens(breakdown?.mcpTokens)],
  ].filter((row): row is [string, string] => Boolean(row[1]))
}

function buildContextUsageTitle({ usage, compacted, stale = false }: {
  usage: ContextUsageInfo
  compacted: boolean
  stale?: boolean
}) {
  const contextWindow = usage.contextWindow
  const estimated = usage.inputTokenSource === 'estimated'
  const lines = [
    t('contextUsageUsed', {
      percent: usage.percent,
      used: formatTokens(usage.inputTokens),
      limit: formatTokens(contextWindow),
    }),
    t('contextUsageInput', {
      tokens: formatTokens(usage.inputTokens),
      source: t(estimated ? 'contextUsageSourceEstimated' : 'contextUsageSourceProvider'),
    }),
  ]
  if (estimated) lines.push(t('contextUsageEstimatedNote'))
  if (stale) lines.push(t('contextUsageStaleNote'))
  const breakdown = usage.breakdown
  if (breakdown) {
    lines.push(
      t('contextUsageLocalBreakdownTitle'),
      t('contextUsageSystemPrompt', { tokens: formatOptionalTokens(breakdown.systemPromptTokens) ?? '0' }),
      t('contextUsageToolsSchema', { tokens: formatOptionalTokens(breakdown.toolsTokens) ?? '0' }),
      t('contextUsageMessages', { tokens: formatOptionalTokens(breakdown.messagesTokens) ?? '0' }),
    )
  }
  lines.push(compacted ? t('contextUsageScopeCompacted') : t('contextUsageScopeFull'))
  if (compacted && usage.originalMessageCount !== undefined && usage.effectiveMessageCount !== undefined) {
    lines.push(t('contextUsageEffectiveMessages', {
      effective: usage.effectiveMessageCount,
      visible: usage.originalMessageCount,
    }))
  }
  return lines.join('\n')
}

function bindGitBranchClick(branchBadge: HTMLElement, onGitBranchClick: (() => void) | undefined) {
  if (!onGitBranchClick) {
    branchBadge.removeAttribute('role')
    branchBadge.removeAttribute('tabindex')
    branchBadge.style.cursor = ''
    return
  }
  branchBadge.setAttribute('role', 'button')
  branchBadge.tabIndex = 0
  branchBadge.style.cursor = 'pointer'
  if (branchBadge.dataset.quickforgeGitBranchBound) return
  branchBadge.dataset.quickforgeGitBranchBound = 'true'
  branchBadge.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    onGitBranchClick()
  })
  branchBadge.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    event.stopPropagation()
    onGitBranchClick()
  })
}

const gitBranchIcon = renderToStaticMarkup(createElement(GitBranch, {
  size: 13,
  strokeWidth: 2,
  'aria-hidden': true,
  style: { flex: '0 0 auto' },
}))

export function createContextUsageIndicator({ panel, getContextWindow, getServerContextUsage, getIsCompacted, getGitBranch, onGitBranchClick, renderInline = true, renderModelRing = false, onDisplayChange, getCompactionState, onCompact }: ContextUsageOptions) {
  const tipController = createContextUsageTipController(contextUsageBreakdownRows)
  let previousDisplayInfo: ContextUsageDisplayInfo | undefined
  const compaction = () => getCompactionState?.() ?? { compacting: false, disabled: false }
  const shouldRenderModelRing = () => (typeof renderModelRing === 'function' ? renderModelRing() : renderModelRing)

  let lastKnownServerUsage: ServerContextUsageInfo | null = null

  const notifyDisplayChange = (displayInfo: ContextUsageDisplayInfo) => {
    if (isSameContextUsageDisplayInfo(previousDisplayInfo, displayInfo)) return
    previousDisplayInfo = displayInfo
    onDisplayChange?.(displayInfo)
  }

  const update = () => {
    const contextWindow = getContextWindow()
    const serverUsage = getServerContextUsage?.()
    const modelRingEnabled = shouldRenderModelRing()
    const existing = panel.querySelector<HTMLElement>('.quickforge-context-usage')
    const existingSlot = panel.querySelector<HTMLElement>('.quickforge-context-usage-slot')
    const existingLabel = panel.querySelector<HTMLElement>('.quickforge-context-usage-label')
    const removeContextUsageVisual = () => {
      existingSlot?.remove()
      if (!existingSlot) existing?.remove()
    }
    const existingGitBranch = panel.querySelector<HTMLElement>('.quickforge-git-branch-inline')
    const statsRight = renderInline
      ? panel.querySelector('.qf-message-editor')?.parentElement?.querySelector<HTMLElement>('.ml-auto.items-center')
      : null
    const modelButton = modelRingEnabled
      ? panel.querySelector<HTMLElement>('.quickforge-model-trigger')
      : null
    const modelControls = modelButton?.parentElement ?? null
    const gitBranch = getGitBranch?.()?.trim() || undefined
    const displayInfo: ContextUsageDisplayInfo = { gitBranch }

    if (!renderInline) {
      existingGitBranch?.remove()
      existingLabel?.remove()
      if (!modelRingEnabled) {
        tipController.close()
        removeContextUsageVisual()
      }
    } else if (gitBranch && statsRight) {
      const gitBranchLabel = `${gitBranchIcon}<span style="max-width: 8rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(gitBranch)}</span>`
      const gitBranchTitle = t('gitBranchLabel', { branch: gitBranch })
      if (existingGitBranch) {
        if (existingGitBranch.dataset.quickforgeGitBranch !== gitBranch) {
          existingGitBranch.innerHTML = gitBranchLabel
          existingGitBranch.dataset.quickforgeGitBranch = gitBranch
        }
        existingGitBranch.title = gitBranchTitle
        existingGitBranch.setAttribute('aria-label', gitBranchTitle)
        bindGitBranchClick(existingGitBranch, onGitBranchClick)
      } else {
        const branchBadge = document.createElement('span')
        branchBadge.className = 'quickforge-git-branch-inline'
        branchBadge.dataset.quickforgeGitBranch = gitBranch
        branchBadge.title = gitBranchTitle
        branchBadge.setAttribute('aria-label', gitBranchTitle)
        branchBadge.innerHTML = gitBranchLabel
        branchBadge.style.cssText = [
          'display: inline-flex',
          'align-items: center',
          'gap: 0.25rem',
          'max-width: 10rem',
          'color: hsl(var(--muted-foreground))',
          'font-size: 12px',
          'line-height: 1',
          'font-weight: 500',
        ].join(';')
        bindGitBranchClick(branchBadge, onGitBranchClick)
        statsRight.prepend(branchBadge)
      }
    } else {
      existingGitBranch?.remove()
    }

    if (!contextWindow) {
      tipController.close()
      removeContextUsageVisual()
      existingLabel?.remove()
      notifyDisplayChange(displayInfo)
      return displayInfo
    }

    const freshUsage = serverUsage ? normalizeServerContextUsage(serverUsage, contextWindow) : null
    const hasServerUsage = freshUsage?.inputTokenSource === 'provider' || freshUsage?.inputTokenSource === 'estimated'
    if (hasServerUsage) lastKnownServerUsage = serverUsage ?? null
    const usage = hasServerUsage
      ? freshUsage
      : lastKnownServerUsage
        ? normalizeServerContextUsage(lastKnownServerUsage, contextWindow)
        : null

    if (!usage) {
      tipController.close()
      removeContextUsageVisual()
      existingLabel?.remove()
      notifyDisplayChange(displayInfo)
      return displayInfo
    }

    const displayContextWindow = usage.contextWindow
    const isCompacted = Boolean(usage.isCompacted) || Boolean(getIsCompacted?.())
    const title = buildContextUsageTitle({
      usage,
      compacted: isCompacted,
      stale: !hasServerUsage,
    })
    displayInfo.context = {
      percent: usage.percent,
      color: usage.color,
      label: `${usage.percent}% · ${formatTokens(usage.inputTokens)} / ${formatTokens(displayContextWindow)} tokens`,
      title,
    }
    notifyDisplayChange(displayInfo)

    if (!renderInline && !modelRingEnabled) {
      tipController.close()
      removeContextUsageVisual()
      existingLabel?.remove()
      return displayInfo
    }

    if (modelRingEnabled && (!modelButton || !modelControls)) {
      tipController.close()
      removeContextUsageVisual()
      existingLabel?.remove()
      return displayInfo
    }

    if (!modelRingEnabled && !statsRight) {
      tipController.close()
      removeContextUsageVisual()
      existingLabel?.remove()
      return displayInfo
    }

    if (!modelRingEnabled) {
      tipController.close()
      existingSlot?.remove()
    }

    const ringPercent = Math.min(100, Math.max(0, usage.percent))
    const ring = `conic-gradient(${usage.color} ${ringPercent * 3.6}deg, color-mix(in oklab, var(--muted-foreground) 20%, transparent) 0deg)`
    const icon = existing ?? document.createElement('span')
    icon.className = 'quickforge-context-usage'
    icon.removeAttribute('title')
    icon.setAttribute('aria-label', t('contextUsageAriaLabel', { percent: usage.percent }))
    icon.style.cssText = [
      'display: inline-flex',
      'width: 14px',
      'height: 14px',
      'flex: 0 0 auto',
      'border-radius: 9999px',
      `background: ${ring}`,
      'vertical-align: middle',
      'mask: radial-gradient(farthest-side, transparent calc(100% - 2px), #000 0)',
      '-webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 2px), #000 0)',
    ].join(';')
    icon.replaceChildren()

    if (modelRingEnabled && modelButton && modelControls) {
      existingLabel?.remove()
      const slot = existingSlot ?? document.createElement('span')
      slot.className = 'quickforge-context-usage-slot'
      if (slot.parentElement !== modelControls || slot.nextElementSibling !== modelButton) {
        modelControls.insertBefore(slot, modelButton)
      }
      if (icon.parentElement !== slot) slot.append(icon)
      const compactionState = compaction()
      tipController.bind(icon, {
        usage,
        contextWindow: displayContextWindow,
        stale: !hasServerUsage,
        compacted: isCompacted,
        compacting: compactionState.compacting,
        canCompact: !compactionState.disabled,
      }, onCompact)
      return displayInfo
    }

    if (!statsRight) return displayInfo

    let label = icon.nextElementSibling as HTMLElement | null
    if (!label?.classList.contains('quickforge-context-usage-label')) {
      label = document.createElement('span')
      label.className = 'quickforge-context-usage-label'
      label.style.cssText = 'color: hsl(var(--muted-foreground)); font-size: 12px; line-height: 1;'
    }
    label.textContent = `${usage.percent}%`
    label.title = title
    label.setAttribute('aria-label', title)
    if (!existing || icon.parentElement !== statsRight) {
      statsRight.prepend(label)
      statsRight.prepend(icon)
    } else if (icon.nextElementSibling !== label) {
      icon.after(label)
    }

    return displayInfo
  }

  return { update, cleanup: tipController.cleanup }
}
