import { readFileSync } from 'node:fs'
import { readAppSource } from './helpers/app-source'
import { describe, expect, it } from 'vitest'
import { appCss } from '../helpers/app-css'

const source = [
  readFileSync(new URL('../../src/components/chat/panel-decoration/assistant-artifact-card.ts', import.meta.url), 'utf8'),
  readFileSync(new URL('../../src/components/chat/panel-decoration/assistant-artifact-open-menu.ts', import.meta.url), 'utf8'),
].join('\n')
const css = appCss
const actions = readFileSync(new URL('../../src/components/chat/panel-decoration/message-actions.ts', import.meta.url), 'utf8')
const host = readFileSync(new URL('../../src/components/chat/ChatPanelHost.tsx', import.meta.url), 'utf8')
const app = readAppSource()
const previewActions = readFileSync(new URL('../../src/hooks/useArtifactPreviewActions.ts', import.meta.url), 'utf8')
const i18n = readFileSync(new URL('../../src/lib/i18n.ts', import.meta.url), 'utf8')
const serverAgent = readFileSync(new URL('../../src/lib/server-agent/agent.ts', import.meta.url), 'utf8')
const rollbackActions = readFileSync(new URL('../../src/lib/server-agent/rollback-actions.ts', import.meta.url), 'utf8')
const inspector = readFileSync(new URL('../../src/components/workspace/WorkspaceInspector.tsx', import.meta.url), 'utf8')
const workspaceTypes = readFileSync(new URL('../../src/components/workspace/workspace-types.ts', import.meta.url), 'utf8')
const panelDecoration = readFileSync(new URL('../../src/components/chat/panel-decoration.ts', import.meta.url), 'utf8')
const popoverSource = readFileSync(new URL('../../src/components/chat/panel-decoration/rollback-confirm-popover.ts', import.meta.url), 'utf8')
const floatingPosition = readFileSync(new URL('../../src/components/chat/panel-decoration/floating-position.ts', import.meta.url), 'utf8')

describe('assistant artifact card contract', () => {
  it('exports an idempotent per-turn sync entry point and filters supported sources', () => {
    expect(source).toContain('export function syncAssistantArtifactCard')
    expect(source).toContain('extractTurnArtifacts(messages')
    expect(source).toContain("['write_file', 'edit_file', 'present_files']")
    expect(source).toContain("card.dataset.quickforgeArtifactCard = 'file'")
    expect(source).toContain("card.dataset.quickforgeArtifactCard = 'changed'")
  })

  it('mounts one card group per turn and keeps cards while streaming', () => {
    expect(source).toMatch(/if \(streaming\) return/)
    expect(source).toContain('extractTurnArtifacts(messages')
    expect(source).toContain('function isUserTurnBoundary')
    expect(source).toMatch(/turnByBoundary\.set\(messages\[turn\.userIndex\]/)
    expect(source).toContain("hostElement.dataset[EXPANDED_FLAG] === 'true'")
    expect(source).not.toContain("panel.querySelector<HTMLElement>('[data-quickforge-artifact-card=\"changed\"]')")
    expect(source).toContain('removeOrphanArtifactCards(panel, validHosts)')
    expect(source).not.toContain('function removeArtifactCards')
    expect(source).toMatch(/messages: MessageWithUsage\[\]/)
    expect(actions).toMatch(/messages: getArtifactMessages\?\.\(\) \?\? getMessages\(\),/)
  })

  it('splits presented files into single-file cards and keeps a changed-files aggregate card', () => {
    expect(source).toContain("export const ASSISTANT_FILE_CARD_CLASS = 'quickforge-assistant-file-card'")
    expect(source).toContain("artifact.source === 'present_files'")
    expect(source).toContain('createPresentedFileCard(artifact, deps)')
    expect(source).toContain('createChangedFilesCard(inputs.changed, deps')
    expect(source).toContain("t('assistantArtifactsChangedTitle', { count: artifacts.length })")
    expect(source).toContain('quickforge-assistant-file-card-icon')
    expect(source).toContain('quickforge-assistant-file-card-name')
    expect(source).toContain('quickforge-assistant-file-card-sub')
    expect(source).toContain('ARTIFACT_KIND_LABELS[artifact.kind')
    expect(source).toContain('function mergeChangedArtifactsByPath')
    expect(source).toContain('function dedupePresentedArtifacts')
    expect(source).toMatch(/presented = dedupePresentedArtifacts\(/)
    expect(source).toMatch(/changed = mergeChangedArtifactsByPath\(/)
    expect(source).toMatch(/Math\.max\(net, 0\)/)
    expect(source).toMatch(/Math\.max\(-net, 0\)/)
  })

  it('uses the workspace file-manager Material icons resolved by path', () => {
    expect(source).toContain("import { fileIconUrl } from '../../workspace/file-icon-assets'")
    expect(source).toContain('function createFileIcon(')
    expect(source).toMatch(/createFileIcon\('quickforge-assistant-file-card-icon', artifact\.path \?\? '', artifact\.kind\)/)
    expect(source).toMatch(/createFileIcon\('quickforge-assistant-artifact-card-type', path, artifact\.kind\)/)
    expect(source).not.toContain('ARTIFACT_KIND_ICONS')
    expect(source).not.toContain('createIconSpan')
    const iconRules = css.match(/\.quickforge-assistant-file-card-icon\s*\{[^}]*\}/)?.[0] ?? ''
    expect(iconRules).toMatch(/width:\s*1\.25rem/)
    const typeRules = css.match(/\.quickforge-assistant-artifact-card-type\s*\{[^}]*\}/)?.[0] ?? ''
    expect(typeRules).toMatch(/width:\s*1rem/)
    expect(css).not.toMatch(/-file-card-icon svg|-card-type svg/)
    expect(css).not.toMatch(/-file-card-icon,\s*\n\.quickforge-assistant-artifact-card-type/)
  })

  it('collapses the changed-files card by default and preserves expansion per host', () => {
    expect(source).toMatch(/createChangedFilesCard\(inputs\.changed, deps, \{[\s\S]*?expandedByDefault: options\.changedExpanded,/)
    expect(source).toContain("hostElement.dataset[EXPANDED_FLAG] === 'true'")
    expect(source).toContain("hostElement.dataset[EXPANDED_FLAG] = String(expanded)")
    expect(source).toContain("header.setAttribute('aria-expanded', String(expanded))")
    expect(source).toContain("header.addEventListener('click', toggleExpanded)")
    expect(source).toContain('key !== \'Enter\'')
  })

  it('skips rebuilding when signatures match so transient interactions survive decorate cycles', () => {
    expect(source).toContain('resolveArtifactCardInputs(turn.artifacts, deps, rollback)')
    expect(source).toContain('const signatures = artifactCardSignatures(inputs, deps)')
    const signatureAt = source.indexOf('artifactCardSignatures(inputs, deps)')
    const buildAt = source.indexOf('buildCardPlans(inputs, deps')
    expect(signatureAt).toBeGreaterThan(0)
    expect(buildAt).toBeGreaterThan(signatureAt)
    expect(source).toContain('card.dataset.quickforgeArtifactSignature === signatures[index]')
    expect(source).toContain('plan.element.dataset.quickforgeArtifactSignature = plan.signature')
    expect(source).toContain('hostElement.insertBefore(card, anchor)')
    expect(source).toContain('closeActiveOpenMenu()')
  })

  it('renders per-row review (diff) and open menu actions on changed files', () => {
    expect(source).toContain('quickforge-assistant-artifact-card-review')
    expect(source).toContain("t('assistantArtifactReview')")
    expect(source).toContain('createOpenMenuControl(artifact, deps, true)')
    expect(source).toContain('quickforge-assistant-open-menu')
    expect(source).toContain("t('assistantArtifactPreview')")
    expect(source).toContain("t('assistantArtifactReveal')")
    expect(source).toContain('onReviewFileChanges?.(artifact.path ?? \'\')')
    expect(source).toMatch(/onRevealFile\?\.\(artifact\.path \?\? '', target\)/)
    expect(source).toContain('onOpenFilePreview(artifact.path ?? \'\')')
    expect(source).toContain('quickforge-assistant-artifact-card-file-path')
  })

  it('mounts turn cards before message actions and routes per-turn rollback to the dedicated dialog', () => {
    expect(source).toContain("find((candidate) => candidate.parentElement === hostElement)")
    expect(source).toContain('hostElement.insertBefore(plan.element, anchor)')
    expect(source).not.toContain('showRollbackConfirmPopover')
    expect(source).toContain("'quickforge-rollback-action'")
    expect(source).toContain('deps.onRollbackTurn?.(turnIds)')
    expect(source).toContain("rollbackButton.className = 'quickforge-assistant-artifact-card-rollback'")
    expect(source).toContain("rollbackButton.textContent = rolledBack ? t('assistantArtifactRollbackDone') : t('assistantArtifactRollbackTurn')")
    expect(source).toContain('rollbackButton.disabled = rolledBack')
    expect(source).toContain("rollbackButton.addEventListener('keydown', (event) => event.stopPropagation())")
    expect(source).toMatch(/turn\.turnIds\.length > 0 && deps\.onRollbackTurn/)
    expect(source).toContain('rolledBack: deps.rolledBackTurns?.has(turnRollbackKey(turn.turnIds)) === true')
    expect(source).toContain('rollback ? `${rollback.rolledBack ? 2 : 1}:${rollback.turnIds.join(\',\')}` : 0')
    expect(source).not.toContain('onRollbackFromMessage')

    expect(actions).toContain("from './rollback-confirm-popover'")
    expect(actions).toContain('onRollbackTurn?: (turnIds: string[]) => void')
    expect(actions).toContain('onReviewFileChanges?: (relativePath: string) => void')
    expect(actions).toContain('onRevealFile?: (relativePath: string) => void')

    expect(panelDecoration).toContain("export { decorateAssistantArtifactCard, syncAssistantArtifactCard } from './panel-decoration/assistant-artifact-card'")
  })

  it('wires review/reveal/turn-rollback through ChatPanelHost, App, and the server client', () => {
    expect(host).toContain('onRollbackTurn: props.readOnly ? undefined : props.onRollbackTurn')
    expect(host).toContain('rolledBackTurns: props.rolledBackTurns')
    expect(host).toContain('getArtifactMessages: () => agent.state.messages as MessageWithUsage[]')
    expect(host).toContain('onRevealFile: props.readOnly ? undefined : props.onRevealFile')
    expect(host).toContain('onReviewFileChanges: props.onReviewFileChanges')

    expect(app).toContain('onReviewFileChanges={reviewFileChangesFromArtifactCard}')
    expect(previewActions).toContain('reviewFileChangesFromArtifactCard')
    expect(previewActions).toContain("kind: 'review', view: 'changes', path: relativePath")
    expect(app).toContain('onRevealFile={revealFileFromArtifactCard}')
    expect(previewActions).toContain('revealFileFromArtifactCard')
    expect(previewActions).toContain('await openWorkspaceExternal(projectId, relativePath, target)')
    expect(app).toContain('<TurnRollbackDialog client={fileRollbackTarget.agent} turnIds={fileRollbackTarget.turnIds}')
    expect(app).toContain('fileRollbackTarget.sessionId === agentManager.currentSessionId')
    expect(app).toContain('fileRollbackTarget.projectId === agentManager.currentToolProject?.id')
    expect(readFileSync(new URL('../../src/hooks/useTurnFileRollback.ts', import.meta.url), 'utf8')).toContain('setRolledBackTurns')
    expect(app).toContain('rollbackTurnFromArtifactCard')
    expect(readFileSync(new URL('../../src/hooks/useTurnFileRollback.ts', import.meta.url), 'utf8')).toContain('new Set(previous).add(turnRollbackKey(target.turnIds))')

    expect(rollbackActions).toContain('/rollback-turn/preview?turnIds=')
    expect(serverAgent).toContain('async rollbackTurn(turnIds: string[], revision: string, signal?: AbortSignal): Promise<ServerTurnRollbackResult>')
    expect(serverAgent).toContain('async getTurnRollbackPreview(turnIds: string[], signal?: AbortSignal)')
    expect(rollbackActions).not.toContain('/rollback-files')
    expect(rollbackActions).not.toContain('async rollbackFiles(')
    expect(rollbackActions).not.toContain('async getFileRollbackPreview(')

    expect(workspaceTypes).toMatch(/kind: 'review'; view: 'review' \| 'changes';[^}]*path\?: string/)
    expect(inspector).toContain('openDiffTabRef')
    expect(inspector).toMatch(/if \(request\.path\) \{[\s\S]*?openDiffTabRef\.current\?\.\(request\.path, false\)[\s\S]*?setReaderNavigationVisible\(false\)[\s\S]*?\}/)
  })

  it('removes the session-level undo-all entry and threads the per-turn turnIds collection end to end', () => {
    expect(source).not.toContain('onRollbackFiles')
    expect(source).not.toContain('fileChangesRolledBack')
    expect(source).not.toContain('rollbackAll')
    expect(source).not.toContain('SessionRollbackControl')
    expect(source).not.toContain("'rollback-all'")
    expect(source).not.toContain('turnIndex === hosts.length - 1')
    expect(actions).not.toContain('onRollbackFiles')
    expect(actions).not.toContain('fileChangesRolledBack')
    expect(host).not.toContain('onRollbackFiles')
    expect(host).not.toContain('fileChangesRolledBack')
    expect(host).toMatch(/revision, rolledBackTurns\]/)
    expect(host).not.toMatch(/revision, rolledBackTurns, fileChangesRolledBack\]/)

    expect(app).not.toContain('rollbackFilesFromArtifactCard')
    expect(app).not.toContain('rolledBackFilesSessionId')
    expect(app).not.toContain("mode: 'session'")
    expect(app).not.toContain('<FileRollbackDialog')
    expect(readFileSync(new URL('../../src/hooks/useTurnFileRollback.ts', import.meta.url), 'utf8')).toContain('rollbackTurnFromArtifactCard = useCallback((turnIds: string[]) => {')
    expect(readFileSync(new URL('../../src/hooks/useTurnFileRollback.ts', import.meta.url), 'utf8')).toContain('turnIds.length === 0) return')
    expect(i18n).not.toContain('assistantArtifactRollbackAll')
    expect(i18n).toContain('assistantArtifactRollbackTurn:')
    expect(i18n).toContain('assistantArtifactRollbackDone:')

    expect(source).toContain('turnIds: string[]')
    expect(host).toContain('onRollbackTurn?: (turnIds: string[]) => void')
  })

  it('keeps card surfaces explicit and motion tokenized', () => {
    const shared = css.match(/\.quickforge-assistant-artifact-card,\s*\.quickforge-assistant-file-card\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(shared).toMatch(/border:\s*1px\s+solid/)
    expect(shared).toMatch(/background:\s*var\(--card\)/)
    expect(shared).toMatch(/box-shadow:/)
    expect(shared).toMatch(/border-radius:/)
    expect(shared).toMatch(/width:\s*100%/)
    expect(shared).not.toContain('620px')
    expect(css).toContain('var(--quickforge-dur-fast) var(--quickforge-ease-out)')
    expect(css).toMatch(/\.quickforge-assistant-artifact-card-open:hover,\s*\.quickforge-assistant-artifact-card-review:hover\s*\{[^}]*background:/)
    expect(css).toMatch(/\.quickforge-assistant-artifact-card-rollback:hover:not\(:disabled\)\s*\{[^}]*rgb\(185 28 28\)/)
    expect(css).toMatch(/\.quickforge-assistant-artifact-card-rollback:disabled\s*\{[^}]*opacity:/)
    expect(css).toContain('.quickforge-assistant-open-menu {')
    expect(css).toContain('.quickforge-assistant-artifact-card[data-quickforge-artifact-expanded="true"] .quickforge-assistant-artifact-card-chevron')
    expect(css).toContain('.quickforge-assistant-artifact-card[data-quickforge-artifact-expanded="true"] .quickforge-assistant-artifact-card-details')
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
  })

  it('colors ± stats with the app diff tokens and renders GitHub-style diff bars', () => {
    expect(css).toMatch(/\.quickforge-assistant-artifact-card-added\s*\{[^}]*rgb\(21 128 61\)/)
    expect(css).toMatch(/\.quickforge-assistant-artifact-card-removed\s*\{[^}]*rgb\(185 28 28\)/)
    expect(css).toMatch(/html\.dark \.quickforge-assistant-artifact-card-added\s*\{[^}]*rgb\(134 239 172\)/)
    expect(css).toMatch(/html\.dark \.quickforge-assistant-artifact-card-removed\s*\{[^}]*rgb\(252 165 165\)/)
    expect(css).toContain('.quickforge-assistant-artifact-card-diffbar {')
    expect(css).toMatch(/\.quickforge-assistant-artifact-card-diffbar-add\s*\{[^}]*background:/)
    expect(css).toMatch(/\.quickforge-assistant-artifact-card-diffbar-del\s*\{[^}]*background:/)
    expect(source).toContain('function createDiffBar')
    expect(source).toMatch(/element\.style\.flex = `\$\{segment\.value\} 0 0px`/)
    expect(source).toMatch(/if \(segment\.value <= 0\) return/)
  })

  it('hides the header ± stats when the net change is zero', () => {
    expect(source).toContain('if (hasDiff && (total.added > 0 || total.removed > 0)) {')
    expect(source).toContain('header.append(chevron, heading, headerStats)')
  })

  it('pushes header stats to the right and animates expansion with grid rows', () => {
    expect(source).toContain('quickforge-assistant-artifact-card-header-stats')
    expect(css).toMatch(/\.quickforge-assistant-artifact-card-header-stats\s*\{[^}]*margin-left:\s*auto/)
    expect(css).toMatch(/\.quickforge-assistant-artifact-card-heading\s*\{[^}]*flex:\s*0 1 auto/)
    expect(source).toContain('quickforge-assistant-artifact-card-details-body')
    expect(source).toContain('quickforge-assistant-artifact-card-details-list')
    expect(css).toMatch(/\.quickforge-assistant-artifact-card-details\s*\{[^}]*grid-template-rows:\s*0fr/)
    expect(css).toMatch(/\[data-quickforge-artifact-expanded="true"\] \.quickforge-assistant-artifact-card-details\s*\{[^}]*grid-template-rows:\s*1fr/)
    expect(css).toMatch(/\.quickforge-assistant-artifact-card-details\s*\{[^}]*visibility:\s*hidden/)
    expect(css).toMatch(/\.quickforge-assistant-artifact-card-details-body\s*\{[^}]*overflow:\s*hidden/)
    expect(css).toMatch(/\.quickforge-assistant-artifact-card-details-list\s*\{[^}]*padding:/)
  })

  it('escapes clipping with fixed-positioned menus and popovers', () => {
    expect(floatingPosition).toContain('export function positionFixedDropdown')
    expect(source).toContain("import { positionFixedDropdown } from './floating-position'")
    expect(source).toContain('positionFixedDropdown(trigger, menu)')
    expect(source).toMatch(/document\.addEventListener\('scroll', handleScrollOrResize, true\)/)
    expect(popoverSource).toContain("import { positionFixedDropdown } from './floating-position'")
    expect(popoverSource).toContain('positionFixedDropdown(button, popover, 8)')
    expect(popoverSource).toContain("popover.classList.add('quickforge-rollback-popover-up')")
    expect(popoverSource).toMatch(/document\.addEventListener\('scroll', handleScrollOrResize, true\)/)

    const menuBlock = css.match(/\.quickforge-assistant-open-menu\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(menuBlock).toMatch(/position:\s*fixed/)
    expect(menuBlock).not.toMatch(/top:|right:/)
    const popoverBlock = css.match(/\.quickforge-rollback-popover\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(popoverBlock).toMatch(/position:\s*fixed/)
    expect(css).toContain('.quickforge-rollback-popover-up .quickforge-rollback-popover-arrow')
  })

  it('renders the open control as a split button with direct-preview main zone', () => {
    expect(source).toContain('quickforge-assistant-open-main')
    expect(source).toContain('quickforge-assistant-open-menu-zone')
    expect(source).toMatch(/main\.addEventListener\('click',[^]*?onOpenFilePreview\?\.\(artifact\.path \?\? ''\)/)
    expect(source).toContain("wrapper.classList.add('quickforge-assistant-open-single')")
    expect(source).toContain("trigger.setAttribute('aria-label', t('assistantArtifactOpenMenu'))")
    expect(source).toMatch(/if \(!canPreview\) \{[\s\S]*?label\.textContent = t\('assistantArtifactOpen'\)[\s\S]*?trigger\.append\(label\)/)
    const zoneBlock = css.match(/\.quickforge-assistant-open-menu-zone\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(zoneBlock).toMatch(/border-left:\s*1px solid var\(--border\)/)
    expect(zoneBlock).toMatch(/border-radius:\s*0 0\.4rem 0\.4rem 0/)
    expect(css).toMatch(/\.quickforge-assistant-open-main\s*\{[^}]*border-right:\s*0[^}]*border-radius:\s*0\.4rem 0 0 0\.4rem/)
    const singleBlock = css.match(/\.quickforge-assistant-open-single \.quickforge-assistant-open-menu-zone\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(singleBlock).toMatch(/border-radius:\s*0\.4rem/)
    expect(singleBlock).not.toMatch(/border-left:\s*0/)
  })

  it('upgrades open/review buttons to the outline tier while rollback stays ghost', () => {
    const outlineBlock = css.match(
      /\.quickforge-assistant-artifact-card-open,\s*\.quickforge-assistant-artifact-card-review\s*\{([^}]*)\}/,
    )?.[1] ?? ''
    expect(outlineBlock).toMatch(/border:\s*1px solid var\(--border\)/)
    expect(outlineBlock).toMatch(/background:\s*var\(--background\)/)
    expect(outlineBlock).toMatch(/color:\s*var\(--foreground\)/)
    expect(outlineBlock).not.toContain('rollback')
    const baseBlock = css.match(
      /\.quickforge-assistant-artifact-card-open,\s*\.quickforge-assistant-artifact-card-rollback,\s*\.quickforge-assistant-artifact-card-review\s*\{([^}]*)\}/,
    )?.[1] ?? ''
    expect(baseBlock).toMatch(/border:\s*0/)
    expect(css).toMatch(/\.quickforge-assistant-artifact-card-rollback:hover:not\(:disabled\)/)
  })

  it('offers explorer/vscode/idea open targets with icons in the dropdown', () => {
    expect(source).toContain("import fileManagerIconUrl from '@/assets/icons/file-manager.svg'")
    expect(source).toContain("import vscodeIconUrl from '@/assets/icons/vscode.svg'")
    expect(source).toContain("import ideaIconUrl from '@/assets/icons/idea.svg'")
    expect(source).toMatch(/target: 'explorer', label: t\('assistantArtifactReveal'\), iconUrl: fileManagerIconUrl/)
    expect(source).toMatch(/target: 'vscode', label: t\('openInVSCode'\), iconUrl: vscodeIconUrl/)
    expect(source).toMatch(/target: 'idea', label: t\('openInIDEA'\), iconUrl: ideaIconUrl/)
    expect(source).toMatch(/onRevealFile\?\.\(artifact\.path \?\? '', target\)/)
    expect(source).toContain('menuItem.append(item.icon, label)')
    expect(previewActions).toMatch(/revealFileFromArtifactCard = useCallback\(async \(relativePath: string, target: WorkspaceExternalOpenTarget = 'explorer'\)/)
    expect(previewActions).toMatch(/await openWorkspaceExternal\(projectId, relativePath, target\)/)
    expect(previewActions).toMatch(/'openInVSCodeFailed' : target === 'idea' \? 'openInIDEAFailed' : 'assistantArtifactRevealFailed'/)
    const itemBlock = css.match(/\.quickforge-assistant-open-menu-item\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(itemBlock).toMatch(/display:\s*flex/)
    const iconBlock = css.match(/\.quickforge-assistant-open-menu-icon\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(iconBlock).toMatch(/width:\s*0\.875rem/)
    expect(css).toMatch(/svg\.quickforge-assistant-open-menu-icon\s*\{[^}]*stroke:\s*currentColor/)
  })

  it('unifies stat and button font sizes with the card type scale', () => {
    expect(css).toMatch(/\.quickforge-assistant-artifact-card-file-stats\s*\{[^}]*font-size:\s*0\.75rem/)
    const buttonBlock = css.match(/\.quickforge-assistant-artifact-card-open,\s*\.quickforge-assistant-artifact-card-rollback,\s*\.quickforge-assistant-artifact-card-review\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(buttonBlock).toMatch(/font-size:\s*0\.75rem/)
    expect(buttonBlock).not.toMatch(/font:\s*inherit/)
  })

  it('uses the current i18n keys and removes the retired surfaces', () => {
    for (const key of [
      'assistantArtifactsChangedTitle',
      'assistantArtifactPreview',
      'assistantArtifactReveal',
      'assistantArtifactReview',
    ]) expect(i18n).toContain(`${key}:`)
    for (const legacy of [
      'assistantArtifactsTitle',
      'assistantArtifactsCount',
      'assistantArtifactsDescription',
      'assistantArtifactScope',
      'assistantArtifactDetailsExpand',
      'assistantArtifactDetailsCollapse',
      'quickforge-assistant-artifact-card-footer',
      'quickforge-assistant-artifact-card-detail-body',
      'quickforge-assistant-artifact-card-meta',
      'quickforge-assistant-artifact-card-toggle',
    ]) {
      expect(source).not.toContain(legacy)
      expect(css).not.toContain(legacy)
    }
  })
})
