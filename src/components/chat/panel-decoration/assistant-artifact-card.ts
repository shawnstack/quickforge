import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { extractTurnArtifacts, turnRollbackKey, type AiTurnArtifact, type AiTurnArtifactKind } from '@/lib/tool-artifacts'
import { t } from '@/lib/i18n'
import { fileIconUrl } from '../../workspace/file-icon-assets'
import type { WorkspaceExternalOpenTarget } from '../../workspace/workspace-api'
import type { MessageWithUsage } from '../chat-utils'
import { closeActiveOpenMenu, createOpenMenuControl } from './assistant-artifact-open-menu'

const ASSISTANT_ARTIFACT_CARD_CLASS = 'quickforge-assistant-artifact-card'
export const ASSISTANT_FILE_CARD_CLASS = 'quickforge-assistant-file-card'

const INCLUDED_SOURCES = new Set<AiTurnArtifact['source']>(['write_file', 'edit_file', 'present_files'])

const ARTIFACT_KIND_LABELS: Record<AiTurnArtifactKind, string> = {
  html: 'HTML',
  image: 'IMG',
  markdown: 'MD',
  code: 'CODE',
  pdf: 'PDF',
  docx: 'DOCX',
  excel: 'XLSX',
  pptx: 'PPTX',
  unknown: 'FILE',
}

const ARTIFACT_KIND_CATEGORY_KEYS: Record<AiTurnArtifactKind, string> = {
  html: 'assistantArtifactCategoryWeb',
  image: 'assistantArtifactCategoryImage',
  markdown: 'assistantArtifactCategoryDocument',
  code: 'assistantArtifactCategoryCode',
  pdf: 'assistantArtifactCategoryDocument',
  docx: 'assistantArtifactCategoryDocument',
  excel: 'assistantArtifactCategorySpreadsheet',
  pptx: 'assistantArtifactCategoryPresentation',
  unknown: 'assistantArtifactCategoryFile',
}

type ArtifactCardDeps = {
  panel: HTMLElement
  displayEntries: Array<{ message: MessageWithUsage }>
  messageElements: HTMLElement[]
  messages: MessageWithUsage[]
  streaming: boolean
  hideFileChanges?: boolean
  onOpenFilePreview?: (relativePath: string) => void
  onRollbackTurn?: (turnIds: string[]) => void
  rolledBackTurns?: ReadonlySet<string>
  onReviewFileChanges?: (relativePath: string) => void
  onRevealFile?: (relativePath: string, target?: WorkspaceExternalOpenTarget) => void
}

type TurnRollbackControl = {
  turnIds: string[]
  rolledBack: boolean
} | null

/** 轮首口径与 process-folding 一致：user 与 user-with-attachments 都算轮首。 */
function isUserTurnBoundary(message: { role?: string }) {
  return message.role === 'user' || message.role === 'user-with-attachments'
}

function fileName(path: string) {
  return path.replace(/\\/g, '/').split('/').pop() || path
}

function fileDirectory(path: string) {
  const normalized = path.replace(/\\/g, '/')
  const separator = normalized.lastIndexOf('/')
  return separator > 0 ? normalized.slice(0, separator) : '.'
}

function artifactCategory(kind: AiTurnArtifactKind | undefined) {
  return t(ARTIFACT_KIND_CATEGORY_KEYS[kind ?? 'unknown'] as Parameters<typeof t>[0])
}

function diffTotal(artifacts: AiTurnArtifact[]) {
  return artifacts.reduce((total, artifact) => ({
    added: total.added + (typeof artifact.addedLines === 'number' ? artifact.addedLines : 0),
    removed: total.removed + (typeof artifact.removedLines === 'number' ? artifact.removedLines : 0),
  }), { added: 0, removed: 0 })
}

function artifactPathKey(path: string | undefined) {
  return (path ?? '').replace(/\\/g, '/')
}

/**
 * 同一文件一轮内多次 write/edit（不同 toolCallId）按路径合并为一行：
 * 行序取首次写入位置，kind/preview 取最新一次。多次写入的 ± 显示净变化
 * （Σ加 − Σ减，只落在加或减一侧）——与 git diff / 新增文件的观感一致，
 * 累计 churn 会让「先建后改」的纯新增文件凭空多出 -N；单次调用不进合并
 * 分支，保留真实 hunk 计数（+a −r，与 diff 视图逐段一致）。
 * 提取器按工具调用产出产物（产物面板语义），合并只发生在卡片层。
 */
function mergeChangedArtifactsByPath(artifacts: AiTurnArtifact[]): AiTurnArtifact[] {
  const merged = new Map<string, AiTurnArtifact>()
  for (const artifact of artifacts) {
    const key = artifactPathKey(artifact.path)
    const existing = merged.get(key)
    if (!existing) {
      merged.set(key, artifact)
      continue
    }
    const hasStats = [existing.addedLines, existing.removedLines, artifact.addedLines, artifact.removedLines]
      .some((value) => typeof value === 'number')
    const net = (existing.addedLines ?? 0) + (artifact.addedLines ?? 0)
      - (existing.removedLines ?? 0) - (artifact.removedLines ?? 0)
    merged.set(key, {
      ...artifact,
      addedLines: hasStats ? Math.max(net, 0) : undefined,
      removedLines: hasStats ? Math.max(-net, 0) : undefined,
    })
  }
  return [...merged.values()]
}

/** present_files 重复呈现同一文件：保留首现顺序、字段取最新一次。 */
function dedupePresentedArtifacts(artifacts: AiTurnArtifact[]): AiTurnArtifact[] {
  const merged = new Map<string, AiTurnArtifact>()
  for (const artifact of artifacts) {
    merged.set(artifactPathKey(artifact.path), artifact)
  }
  return [...merged.values()]
}

function createDiffStat(className: string, text: string) {
  const element = document.createElement('span')
  element.className = className
  element.textContent = text
  return element
}

/** GitHub 风格 ± 比例条：段宽按 +N/−N 占比 flex 分配，纯新增只有绿段、纯删除只有红段。 */
function createDiffBar(added: number, removed: number) {
  const bar = document.createElement('span')
  bar.className = 'quickforge-assistant-artifact-card-diffbar'
  bar.setAttribute('aria-hidden', 'true')
  const segments = [
    { className: 'quickforge-assistant-artifact-card-diffbar-add', value: added },
    { className: 'quickforge-assistant-artifact-card-diffbar-del', value: removed },
  ]
  segments.forEach((segment) => {
    if (segment.value <= 0) return
    const element = document.createElement('i')
    element.className = segment.className
    element.style.flex = `${segment.value} 0 0px`
    bar.append(element)
  })
  return bar
}

/** 与工作区文件管理同源的 Material 文件图标：按路径解析（扩展名/特例名），彩色原样呈现。 */
function createFileIcon(className: string, path: string, kind: AiTurnArtifactKind | undefined) {
  const icon = document.createElement('img')
  icon.className = className
  icon.src = fileIconUrl(path)
  icon.alt = ''
  icon.draggable = false
  icon.setAttribute('aria-hidden', 'true')
  icon.title = kind ?? 'unknown'
  return icon
}

function createReviewButton(artifact: AiTurnArtifact, deps: ArtifactCardDeps) {
  if (!deps.onReviewFileChanges || !artifact.path) return null
  const review = document.createElement('button')
  review.type = 'button'
  review.className = 'quickforge-assistant-artifact-card-review'
  review.textContent = t('assistantArtifactReview')
  review.title = t('assistantArtifactReview')
  review.setAttribute('aria-label', t('assistantArtifactReview'))
  review.addEventListener('click', (event) => {
    event.stopPropagation()
    deps.onReviewFileChanges?.(artifact.path ?? '')
  })
  return review
}

/** present_files 单文件卡：类型图标 + 文件名 + 「类别 · KIND」 + 「打开 ▾」。 */
function createPresentedFileCard(artifact: AiTurnArtifact, deps: ArtifactCardDeps) {
  const card = document.createElement('section')
  card.className = ASSISTANT_FILE_CARD_CLASS
  card.dataset.quickforgeArtifactCard = 'file'
  card.setAttribute('aria-label', artifact.path ?? '')

  card.append(createFileIcon('quickforge-assistant-file-card-icon', artifact.path ?? '', artifact.kind))

  const heading = document.createElement('div')
  heading.className = 'quickforge-assistant-file-card-heading'
  const name = document.createElement('div')
  name.className = 'quickforge-assistant-file-card-name'
  name.textContent = fileName(artifact.path ?? '')
  name.title = artifact.path ?? ''
  const sub = document.createElement('div')
  sub.className = 'quickforge-assistant-file-card-sub'
  sub.textContent = `${artifactCategory(artifact.kind)} · ${ARTIFACT_KIND_LABELS[artifact.kind ?? 'unknown']}`
  heading.append(name, sub)
  card.append(heading)

  const actions = document.createElement('div')
  actions.className = 'quickforge-assistant-file-card-actions'
  const open = createOpenMenuControl(artifact, deps, false)
  if (open) actions.append(open)
  card.append(actions)
  return card
}

/** write/edit 聚合卡：单行折叠头（chevron + N 个文件已更改 + 总 ±行数 + 撤销），展开后是文件行。 */
function createChangedFilesCard(
  artifacts: AiTurnArtifact[],
  deps: ArtifactCardDeps,
  options: { expandedByDefault: boolean; onExpandedChange?: (expanded: boolean) => void; rollback: TurnRollbackControl },
) {
  const { expandedByDefault, onExpandedChange, rollback } = options
  const card = document.createElement('section')
  card.className = ASSISTANT_ARTIFACT_CARD_CLASS
  card.dataset.quickforgeArtifactCard = 'changed'
  card.setAttribute('aria-label', t('assistantArtifactsChangedTitle', { count: artifacts.length }))

  const header = document.createElement('div')
  header.className = 'quickforge-assistant-artifact-card-header'
  header.setAttribute('role', 'button')
  header.tabIndex = 0
  header.setAttribute('aria-expanded', String(expandedByDefault))

  const chevron = document.createElement('span')
  chevron.className = 'quickforge-assistant-artifact-card-chevron'
  chevron.setAttribute('aria-hidden', 'true')
  chevron.innerHTML = '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>'

  const heading = document.createElement('div')
  heading.className = 'quickforge-assistant-artifact-card-heading'
  const title = document.createElement('h3')
  title.className = 'quickforge-assistant-artifact-card-title'
  title.textContent = t('assistantArtifactsChangedTitle', { count: artifacts.length })
  heading.append(title)

  const total = diffTotal(artifacts)
  const hasDiff = artifacts.some((artifact) => artifact.source !== 'present_files' && (
    typeof artifact.addedLines === 'number' || typeof artifact.removedLines === 'number'
  ))
  const headerStats = document.createElement('div')
  headerStats.className = 'quickforge-assistant-artifact-card-header-stats'
  if (hasDiff && (total.added > 0 || total.removed > 0)) {
    headerStats.append(
      createDiffBar(total.added, total.removed),
      createDiffStat('quickforge-assistant-artifact-card-added', `+${total.added}`),
      createDiffStat('quickforge-assistant-artifact-card-removed', `-${total.removed}`),
    )
  }

  header.append(chevron, heading, headerStats)
  if (rollback && deps.onRollbackTurn) {
    const { turnIds, rolledBack } = rollback
    const action = document.createElement('span')
    action.className = 'quickforge-rollback-action'
    const rollbackButton = document.createElement('button')
    rollbackButton.type = 'button'
    rollbackButton.className = 'quickforge-assistant-artifact-card-rollback'
    rollbackButton.dataset.quickforgeAction = 'rollback'
    rollbackButton.textContent = rolledBack ? t('assistantArtifactRollbackDone') : t('assistantArtifactRollbackTurn')
    rollbackButton.title = rollbackButton.textContent
    rollbackButton.setAttribute('aria-label', rollbackButton.textContent)
    rollbackButton.setAttribute('aria-haspopup', 'dialog')
    rollbackButton.disabled = rolledBack
    rollbackButton.addEventListener('keydown', (event) => event.stopPropagation())
    rollbackButton.addEventListener('click', (event) => {
      event.stopPropagation()
      deps.onRollbackTurn?.(turnIds)
    })
    action.append(rollbackButton)
    header.append(action)
  }

  const applyExpanded = (expanded: boolean) => {
    card.dataset.quickforgeArtifactExpanded = String(expanded)
    header.setAttribute('aria-expanded', String(expanded))
  }
  const toggleExpanded = () => {
    const expanded = card.dataset.quickforgeArtifactExpanded !== 'true'
    applyExpanded(expanded)
    onExpandedChange?.(expanded)
  }
  header.addEventListener('click', toggleExpanded)
  header.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    toggleExpanded()
  })

  const details = document.createElement('div')
  details.className = 'quickforge-assistant-artifact-card-details'
  const detailsBody = document.createElement('div')
  detailsBody.className = 'quickforge-assistant-artifact-card-details-body'
  const detailsList = document.createElement('div')
  detailsList.className = 'quickforge-assistant-artifact-card-details-list'
  artifacts.forEach((artifact) => {
    const path = artifact.path ?? ''
    const row = document.createElement('div')
    row.className = 'quickforge-assistant-artifact-card-file'

    row.append(createFileIcon('quickforge-assistant-artifact-card-type', path, artifact.kind))

    const info = document.createElement('div')
    info.className = 'quickforge-assistant-artifact-card-file-info'
    const name = document.createElement('span')
    name.className = 'quickforge-assistant-artifact-card-file-name'
    name.textContent = fileName(path)
    const directory = document.createElement('span')
    directory.className = 'quickforge-assistant-artifact-card-file-path'
    directory.textContent = fileDirectory(path)
    info.append(name, directory)
    info.title = path
    row.append(info)

    const stats = document.createElement('div')
    stats.className = 'quickforge-assistant-artifact-card-file-stats'
    const added = typeof artifact.addedLines === 'number' ? artifact.addedLines : 0
    const removed = typeof artifact.removedLines === 'number' ? artifact.removedLines : 0
    if (added > 0 || removed > 0) {
      stats.append(createDiffBar(added, removed))
    }
    if (added > 0) {
      stats.append(createDiffStat('quickforge-assistant-artifact-card-added', `+${added}`))
    }
    if (removed > 0) {
      stats.append(createDiffStat('quickforge-assistant-artifact-card-removed', `-${removed}`))
    }
    const review = createReviewButton(artifact, deps)
    if (review) stats.append(review)
    const open = createOpenMenuControl(artifact, deps, true)
    if (open) stats.append(open)
    row.append(stats)

    detailsList.append(row)
  })
  detailsBody.append(detailsList)
  details.append(detailsBody)

  applyExpanded(expandedByDefault)
  card.append(header, details)
  return card
}

type CardPlan = {
  signature: string
  element: HTMLElement
}

type ArtifactCardInputs = {
  presented: AiTurnArtifact[]
  changed: AiTurnArtifact[]
  total: { added: number; removed: number }
  rollback: TurnRollbackControl | null
}

function resolveArtifactCardInputs(
  artifacts: AiTurnArtifact[],
  deps: ArtifactCardDeps,
  rollbackControl: TurnRollbackControl,
): ArtifactCardInputs {
  const presented = dedupePresentedArtifacts(artifacts.filter((artifact) => artifact.source === 'present_files'))
  const changed = mergeChangedArtifactsByPath(deps.hideFileChanges ? [] : artifacts.filter((artifact) => artifact.source !== 'present_files'))
  return {
    presented,
    changed,
    total: diffTotal(changed),
    rollback: rollbackControl && deps.onRollbackTurn && changed.length > 0 ? rollbackControl : null,
  }
}

/** 与 {@link buildCardPlans} 一一对应的签名序列（顺序 = 卡片顺序）。 */
function artifactCardSignatures(inputs: ArtifactCardInputs, deps: ArtifactCardDeps): string[] {
  const signatures = inputs.presented.map((artifact) =>
    `file:${artifact.source}:${artifact.path}:${artifact.kind}:${artifact.preview ? 1 : 0}:${artifact.command ?? ''}`)
  if (inputs.changed.length > 0) {
    const { changed, total, rollback } = inputs
    signatures.push(
      `changed:${changed.map((artifact) => `${artifact.source}:${artifact.path}:${artifact.kind}:${artifact.addedLines ?? ''}:${artifact.removedLines ?? ''}:${artifact.preview ? 1 : 0}`).join('|')}:${total.added}:${total.removed}:${rollback ? `${rollback.rolledBack ? 2 : 1}:${rollback.turnIds.join(',')}` : 0}:${deps.onReviewFileChanges ? 1 : 0}:${deps.onRevealFile ? 1 : 0}`,
    )
  }
  return signatures
}

function buildCardPlans(
  inputs: ArtifactCardInputs,
  deps: ArtifactCardDeps,
  options: { changedExpanded: boolean; onExpandedChange?: (expanded: boolean) => void },
): CardPlan[] {
  const signatures = artifactCardSignatures(inputs, deps)
  const plans: CardPlan[] = inputs.presented.map((artifact, index) => ({
    signature: signatures[index],
    element: createPresentedFileCard(artifact, deps),
  }))
  if (inputs.changed.length > 0) {
    plans.push({
      signature: signatures[signatures.length - 1],
      element: createChangedFilesCard(inputs.changed, deps, {
        expandedByDefault: options.changedExpanded,
        onExpandedChange: options.onExpandedChange,
        rollback: inputs.rollback,
      }),
    })
  }
  return plans
}

/**
 * 孤儿卡清理：只删不在任何有效轮宿主内的卡（宿主被 重新渲染摘除、轮产物随
 * 压缩/回滚消失、或没有任何轮再有产物）；宿主内的卡由各宿主的签名幂等更新负责。
 */
function removeOrphanArtifactCards(panel: HTMLElement, validHosts: ReadonlySet<HTMLElement>) {
  const orphans = Array.from(panel.querySelectorAll<HTMLElement>('[data-quickforge-artifact-card]'))
    .filter((card) => !card.parentElement || !validHosts.has(card.parentElement))
  if (orphans.length === 0) return
  closeActiveOpenMenu()
  orphans.forEach((card) => card.remove())
}

const EXPANDED_FLAG = 'quickforgeArtifactCardExpanded'

function syncAnchor(hostElement: HTMLElement) {
  const actions = Array.from(hostElement.querySelectorAll<HTMLElement>('.quickforge-message-actions'))
    .find((candidate) => candidate.parentElement === hostElement)
  return actions ?? hostElement.querySelector<HTMLElement>(':scope > .quickforge-goal-iteration-divider') ?? null
}

type TurnCardTarget = {
  artifacts: AiTurnArtifact[]
  turnIds: string[]
}

/**
 * Sync the per-turn artifact cards: one card group below each turn's last
 * assistant message (streaming keeps the previous cards mounted).
 */
export function syncAssistantArtifactCard(deps: ArtifactCardDeps) {
  const { panel, displayEntries, messageElements, messages, streaming } = deps
  if (streaming) return
  if (panel.querySelector?.('.qf-message-list[data-qf-react-artifact-cards="true"]')) return

  const turnByBoundary = new Map<MessageWithUsage, TurnCardTarget>()
  let leadingTurn: TurnCardTarget | undefined
  for (const turn of extractTurnArtifacts(messages as unknown as AgentMessage[])) {
    const artifacts = turn.artifacts.filter((artifact) => Boolean(artifact.path) && INCLUDED_SOURCES.has(artifact.source))
    if (artifacts.length === 0) continue
    const target: TurnCardTarget = { artifacts, turnIds: turn.turnIds }
    if (turn.userIndex < 0) leadingTurn = target
    else turnByBoundary.set(messages[turn.userIndex] as MessageWithUsage, target)
  }

  const validHosts = new Set<HTMLElement>()
  const hosts: Array<{ element: HTMLElement; turn: TurnCardTarget }> = []
  let segmentStart = 0
  while (segmentStart < displayEntries.length) {
    const leading = segmentStart === 0 && !isUserTurnBoundary(displayEntries[0].message)
    let segmentEnd = segmentStart + (leading ? 0 : 1)
    while (segmentEnd < displayEntries.length && !isUserTurnBoundary(displayEntries[segmentEnd].message)) segmentEnd += 1
    const turn = leading ? leadingTurn : turnByBoundary.get(displayEntries[segmentStart].message)
    if (turn) {
      let lastAssistantIndex = -1
      for (let index = segmentEnd - 1; index >= segmentStart; index -= 1) {
        if (displayEntries[index].message.role === 'assistant') {
          lastAssistantIndex = index
          break
        }
      }
      const hostElement = lastAssistantIndex >= 0 ? messageElements[lastAssistantIndex] : undefined
      if (hostElement) {
        validHosts.add(hostElement)
        hosts.push({ element: hostElement, turn })
      }
    }
    segmentStart = segmentEnd
  }

  removeOrphanArtifactCards(panel, validHosts)

  for (const { element: hostElement, turn } of hosts) {
    const changedExpanded = hostElement.dataset[EXPANDED_FLAG] === 'true'
    const anchor = syncAnchor(hostElement)
    const existingCards = Array.from(
      hostElement.querySelectorAll<HTMLElement>('[data-quickforge-artifact-card]'),
    ).filter((card) => card.parentElement === hostElement)

    const rollback: TurnRollbackControl = turn.turnIds.length > 0 && deps.onRollbackTurn
      ? { turnIds: turn.turnIds, rolledBack: deps.rolledBackTurns?.has(turnRollbackKey(turn.turnIds)) === true }
      : null
    const inputs = resolveArtifactCardInputs(turn.artifacts, deps, rollback)

    const signatures = artifactCardSignatures(inputs, deps)
    const unchanged = existingCards.length === signatures.length
      && existingCards.every((card, index) => card.dataset.quickforgeArtifactSignature === signatures[index])
    if (unchanged) {
      existingCards.forEach((card) => {
        if (card !== (anchor?.previousElementSibling ?? hostElement.lastElementChild)) {
          hostElement.insertBefore(card, anchor)
        }
      })
      continue
    }

    const plans = buildCardPlans(inputs, deps, {
      changedExpanded,
      onExpandedChange: (expanded) => {
        hostElement.dataset[EXPANDED_FLAG] = String(expanded)
      },
    })

    if (existingCards.length > 0) closeActiveOpenMenu()
    existingCards.forEach((card) => card.remove())
    plans.forEach((plan) => {
      plan.element.dataset.quickforgeArtifactSignature = plan.signature
      hostElement.insertBefore(plan.element, anchor)
    })
  }
}

export function decorateAssistantArtifactCard(deps: ArtifactCardDeps) {
  syncAssistantArtifactCard(deps)
}
