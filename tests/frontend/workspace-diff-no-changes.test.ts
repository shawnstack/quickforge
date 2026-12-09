import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const inspector = [
  readFileSync(new URL('../../src/components/workspace/WorkspaceInspector.tsx', import.meta.url), 'utf8'),
  readFileSync(new URL('../../src/components/workspace/WorkspaceReaderPanel.tsx', import.meta.url), 'utf8'),
  readFileSync(new URL('../../src/components/workspace/useWorkspaceReader.ts', import.meta.url), 'utf8'),
  readFileSync(new URL('../../src/components/workspace/WorkspaceReviewPanel.tsx', import.meta.url), 'utf8'),
].join('\n')
const gitReview = readFileSync(new URL('../../src/components/workspace/useInspectorGit.ts', import.meta.url), 'utf8')
const changesList = readFileSync(new URL('../../src/components/workspace/WorkspaceChangesList.tsx', import.meta.url), 'utf8')
const diffPreview = readFileSync(new URL('../../src/components/workspace/WorkspaceInlineDiffPreview.tsx', import.meta.url), 'utf8')
const api = readFileSync(new URL('../../src/components/workspace/workspace-api.ts', import.meta.url), 'utf8')
const tabs = readFileSync(new URL('../../src/components/workspace/workspace-inspector-tabs.ts', import.meta.url), 'utf8')
const i18n = readFileSync(new URL('../../src/lib/i18n.ts', import.meta.url), 'utf8')

describe('workspace diff 404 no-working-tree-changes empty state', () => {
  it('attaches the HTTP status to errors thrown by the workspace api', () => {
    expect(api).toContain('export type WorkspaceApiError = Error & { status?: number }')
    expect((api.match(/error\.status = response\.status/g) ?? []).length).toBe(2)
  })

  it('maps the file-diff 404 to a noChanges reader tab instead of an error', () => {
    expect(gitReview).toContain("err.message === 'File has no working tree changes'")
    expect(tabs).toContain('noChanges?: boolean')
    expect(inspector).toContain('{ ...item, loading: false, error: undefined, noChanges: true }')
    expect(inspector).toContain('{ ...item, diff, loading: false, error: undefined, noChanges: undefined }')
    expect(inspector).toContain("error: err instanceof Error ? err.message : t('workspaceOpenDiffFailed'), noChanges: undefined")
  })

  it('renders the localized empty state with a view-current-file fallback in the reader', () => {
    expect(inspector).toContain('noChanges?: boolean')
    expect(inspector).toContain('onOpenCurrentFile?: () => void')
    expect(inspector).toContain("t('workspaceFileNoWorkingTreeChanges')")
    expect(inspector).toContain("t('workspaceOpenCurrentFile')")
    expect(inspector).toMatch(/\{!loading && noChanges \?/)
    expect(inspector).toContain('noChanges={activeReaderTab.noChanges}')
    expect(inspector).toMatch(/onOpenCurrentFile=\{activeReaderTab\.noChanges \? \(\) => \{ void openFileTabRef\.current\?\.\(activeReaderTab\.path\) \} : undefined\}/)
  })

  it('flows the inline review path through toggleReviewDiff and the changes list', () => {
    expect(inspector).toContain('expandedDiffNoChanges')
    expect(gitReview).toMatch(/setExpandedDiffError\(undefined\)[\s\S]*?setExpandedDiffNoChanges\(true\)/)
    expect(inspector).toContain('expandedNoChanges={expandedDiffNoChanges}')
    expect(changesList).toContain('expandedNoChanges?: boolean')
    expect(changesList).toContain('noChanges={expandedNoChanges}')
    expect(diffPreview).toContain('noChanges?: boolean')
    expect(diffPreview).toMatch(/if \(noChanges\) \{/)
    expect(diffPreview).toContain("t('workspaceFileNoWorkingTreeChanges')")
  })

  it('carries the paired i18n keys in both locales', () => {
    for (const key of ['workspaceFileNoWorkingTreeChanges', 'workspaceOpenCurrentFile']) {
      expect((i18n.match(new RegExp(`${key}:`, 'g')) ?? []).length).toBe(2)
    }
    expect(i18n).toContain("workspaceFileNoWorkingTreeChanges: 'This file has no working tree changes. It may have been committed or restored.'")
    expect(i18n).toContain("workspaceFileNoWorkingTreeChanges: '该文件当前没有工作区变更，可能已提交或还原。'")
    expect(i18n).toContain("workspaceOpenCurrentFile: 'View current file'")
    expect(i18n).toContain("workspaceOpenCurrentFile: '查看文件当前内容'")
  })
})
