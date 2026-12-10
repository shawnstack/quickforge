import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import {
  readWorkflowSource,
  runningDetails,
  serialDetails,
  workflowCss as css,
} from './helpers/workflow-renderer-test-helpers'

const toolDisplay = vi.hoisted(() => ({ mode: 'default' as 'default' | 'detailed' }))
vi.mock('@/lib/tool-display-settings', () => ({
  getCachedToolDisplaySettings: () => ({ toolDisplayMode: toolDisplay.mode }),
}))

import { applyAppLanguageFromSnapshot } from '../../src/lib/i18n'
import { buildWorkflowRunView } from '../../src/lib/workflow-run-detail'
import {
  buildWorkflowRunPayload,
  normalizeOpenWorkflowRunRequest,
  shouldPublishWorkflowRunPayload,
  WorkflowRunStore,
} from '../../src/lib/workflow-run-payload'
import { WorkflowToolRenderer } from '../../src/lib/tool-renderers/workflow-tool-renderer'

const source = readWorkflowSource('lib/tool-renderers/workflow-tool-renderer.tsx')
const detailSource = readWorkflowSource('components/workspace/WorkflowRunDetailContent.tsx')

applyAppLanguageFromSnapshot('en')

function render(params: unknown, details: unknown, streaming = false, detailed = false) {
  toolDisplay.mode = detailed ? 'detailed' : 'default'
  const rendered = new WorkflowToolRenderer().render(
    params as Record<string, unknown> | undefined,
    { details } as Parameters<WorkflowToolRenderer['render']>[1],
    streaming,
  )
  return { rendered, markup: renderToStaticMarkup(rendered.content as ReactElement) }
}

describe('workflow run payload store', () => {
  it('de-duplicates by fingerprint and evicts the oldest run', () => {
    const store = new WorkflowRunStore()
    const view = buildWorkflowRunView({ details: serialDetails }, false)!
    const payload = buildWorkflowRunPayload({ runId: view.runId, view })
    expect(store.publish(payload)).toBe(true)
    expect(store.publish(payload)).toBe(false)
    expect(store.size).toBe(1)
    expect(store.get(view.runId)).toBe(payload)

    const advanced = buildWorkflowRunPayload({ runId: view.runId, view: { ...view, durationMs: 9999 } })
    expect(store.publish(advanced)).toBe(true)
    expect(store.get(view.runId)?.view.durationMs).toBe(9999)
  })

  it('never rolls a terminal snapshot back to a running frame', () => {
    const done = buildWorkflowRunPayload({
      runId: 'r1',
      view: buildWorkflowRunView({ details: { ...serialDetails, status: 'done' } }, false)!,
    })
    const running = buildWorkflowRunPayload({
      runId: 'r1',
      view: buildWorkflowRunView({ details: { ...serialDetails, status: 'running' } }, true)!,
    })
    expect(shouldPublishWorkflowRunPayload(done, undefined)).toBe(true)
    expect(shouldPublishWorkflowRunPayload(running, done)).toBe(false)
    expect(shouldPublishWorkflowRunPayload(running, undefined)).toBe(true)
  })

  it('normalizes open requests defensively', () => {
    expect(normalizeOpenWorkflowRunRequest(null)).toBeUndefined()
    expect(normalizeOpenWorkflowRunRequest({})).toBeUndefined()
    expect(normalizeOpenWorkflowRunRequest({ runId: '' })).toBeUndefined()
    expect(normalizeOpenWorkflowRunRequest({ runId: 'r1' })).toEqual({ runId: 'r1' })
    const payload = buildWorkflowRunPayload({ runId: 'r1', view: buildWorkflowRunView({ details: serialDetails }, false)! })
    expect(normalizeOpenWorkflowRunRequest({ runId: 'r1', payload })?.payload).toBe(payload)
  })
})

describe('workflow tool renderer', () => {
  it('renders a single-line entry instead of an inline expansion', () => {
    const { markup } = render({ script: 'return 1' }, runningDetails, true)
    expect(markup).toContain('Workflow running · 3 agents · 2 tools')
    expect(markup).toContain('quickforge-workflow-card')
    expect(markup).not.toContain('quickforge-workflow-phase')
    expect(markup).not.toContain('quickforge-workflow-tool-zone')
    expect(markup).not.toContain('quickforge-workflow-log')
    expect(markup).not.toContain('quickforge-subagent-tool')
    expect(markup).not.toContain('scanning files')
    expect(markup).not.toContain('found 2 files')
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).toContain('View details')
  })

  it('drops the visible detail affordance and phase ticks', () => {
    const { markup } = render(undefined, runningDetails, true)
    expect(markup).not.toContain('quickforge-workflow-affordance')
    expect(markup).not.toContain('<span class="quickforge-workflow-affordance">')
    expect(markup).not.toContain('quickforge-workflow-ticks')
    expect(markup).not.toContain('quickforge-workflow-tick"')
  })

  it('gives the running card the same shimmer as thinking text', () => {
    const { markup } = render(undefined, runningDetails, true)
    expect(markup).toContain('quickforge-tool-running-sweep')
    expect(markup).toContain('quickforge-workflow-marquee')

    const done = render(undefined, { ...runningDetails, status: 'done' }, false)
    expect(done.markup).not.toContain('quickforge-tool-running-sweep')
    expect(done.markup).not.toContain('quickforge-workflow-marquee')
  })

  it('folds every workflow failure to an icon-only toggle', () => {
    const rejected = new WorkflowToolRenderer().render(undefined, {
      isError: true,
      content: [{ type: 'text', text: 'User rejected run_workflow' }],
    }, false)
    const rejectedMarkup = renderToStaticMarkup(rejected.content as ReactElement)
    expect(rejectedMarkup).toContain('quickforge-workflow-error')
    expect(rejectedMarkup).toContain('quickforge-workflow-error-toggle')
    expect(rejectedMarkup).toContain('aria-expanded="false"')
    expect(rejectedMarkup).toContain('Show error details')
    expect(rejectedMarkup).not.toContain('User rejected run_workflow')
    expect(rejectedMarkup).not.toContain('quickforge-workflow-error-label')
    expect(rejectedMarkup).not.toContain('data-open="true"')
    expect(rejectedMarkup).not.toContain('Preparing workflow')

    const long = new WorkflowToolRenderer().render(undefined, {
      isError: true,
      content: [{ type: 'text', text: `Workflow failed\n${'at step read_file '.repeat(12)}` }],
    }, false)
    const longMarkup = renderToStaticMarkup(long.content as ReactElement)
    expect(longMarkup).toContain('quickforge-workflow-error-toggle')
    expect(longMarkup).not.toContain('at step read_file')

    expect(source).toContain('quickforge-workflow-error-text')
    expect(source).toContain('workflowErrorExpand')
    expect(css).toContain('.quickforge-workflow-error-text')
    expect(css).toContain('.quickforge-workflow-error[data-open=\'true\']')
    expect(css).toContain('max-height: 40vh')

    const preparing = new WorkflowToolRenderer().render(undefined, undefined, true)
    const preparingMarkup = renderToStaticMarkup(preparing.content as ReactElement)
    expect(preparingMarkup).toContain('Preparing workflow')
    expect(preparingMarkup).not.toContain('quickforge-workflow-card')
  })

  it('carries the script into the opened payload only in detailed mode', () => {
    toolDisplay.mode = 'default'
    const compact = new WorkflowToolRenderer().render({ script: 'return 1' }, { details: runningDetails } as Parameters<WorkflowToolRenderer['render']>[1], true)
    expect(renderToStaticMarkup(compact.content as ReactElement)).not.toContain('Script')
    expect(detailSource).toContain('payload.script')
    expect(detailSource).not.toContain('payload.detailed')
  })
})
