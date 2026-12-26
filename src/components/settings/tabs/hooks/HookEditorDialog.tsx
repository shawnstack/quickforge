import type { RefObject } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { t } from '@/lib/i18n'
import {
  HOOK_EVENTS,
  HOOK_EVENT_LABEL_KEYS,
  HOOK_VARIABLES,
  MAX_HOOK_TIMEOUT_SECONDS,
  MIN_HOOK_TIMEOUT_SECONDS,
  clampHookTimeoutSeconds,
  type HookEvent,
  type HookExecutionRecord,
} from '@/lib/hooks-settings'
import { SettingsNumberInput } from '../SettingsNumberInput'
import { formatDuration, type DraftErrors, type HookDraft } from './hook-helpers'

export type HookEditorDialogProps = {
  open: boolean
  panelRef: RefObject<HTMLDivElement | null>
  modalTitle: string
  modalDescription: string
  draft: HookDraft
  draftErrors: DraftErrors
  advancedOpen: boolean
  webhookExtraOpen: boolean
  savingHook: boolean
  testing: boolean
  testResult: HookExecutionRecord | null
  testError: string
  onClose: () => void
  onSubmit: () => void
  onRunTest: () => void
  onPatchDraft: (patch: Partial<HookDraft>) => void
  onClearDraftError: (key: keyof DraftErrors) => void
  onToggleEvent: (event: HookEvent) => void
  onInsertVariable: (variable: string) => void
  onToggleWebhookExtra: () => void
  onUpdateHeader: (index: number, field: 'name' | 'value', value: string) => void
  onAddHeader: () => void
  onRemoveHeader: (index: number) => void
  onToggleAdvanced: () => void
}

function renderCommandFields(props: HookEditorDialogProps) {
  const { draft, draftErrors, onPatchDraft, onClearDraftError, onInsertVariable } = props
  return (
    <div className="flex flex-col gap-1.5">
      <label className="quickforge-settings-form-label" htmlFor="hooks-editor-command">{t('hooksFieldCommand')}</label>
      <input
        aria-invalid={draftErrors.command ? 'true' : undefined}
        autoComplete="off"
        className="quickforge-settings-input quickforge-settings-mono"
        id="hooks-editor-command"
        placeholder={t('hooksCommandPlaceholder')}
        spellCheck={false}
        type="text"
        value={draft.command}
        onChange={(event) => {
          onPatchDraft({ command: event.currentTarget.value })
          onClearDraftError('command')
        }}
      />
      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <span className="text-[0.6875rem] text-muted-foreground">{t('hooksInsertVariable')}</span>
        {HOOK_VARIABLES.map((variable) => (
          <button
            className="rounded-lg border border-border px-2 py-px font-mono text-[0.6875rem] text-muted-foreground transition-[background-color,border-color,color] duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out) hover:border-[color-mix(in_oklab,var(--foreground)_20%,transparent)] hover:bg-[color-mix(in_oklab,var(--muted)_60%,transparent)] hover:text-foreground active:scale-[0.97]"
            key={variable}
            onClick={() => onInsertVariable(variable)}
            type="button"
          >{variable}</button>
        ))}
      </div>
      {draftErrors.command ? <p role="alert" className="text-xs text-destructive">{t('hooksValidationErrorCommand')}</p> : null}
    </div>
  )
}

function renderWebhookFields(props: HookEditorDialogProps) {
  const {
    draft,
    draftErrors,
    webhookExtraOpen,
    onPatchDraft,
    onClearDraftError,
    onToggleWebhookExtra,
    onUpdateHeader,
    onAddHeader,
    onRemoveHeader,
  } = props
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label className="quickforge-settings-form-label" htmlFor="hooks-editor-url">{t('hooksFieldUrl')}</label>
        <input
          aria-invalid={draftErrors.url ? 'true' : undefined}
          autoComplete="off"
          className="quickforge-settings-input quickforge-settings-mono"
          id="hooks-editor-url"
          placeholder={t('hooksUrlPlaceholder')}
          spellCheck={false}
          type="text"
          value={draft.url}
          onChange={(event) => {
            onPatchDraft({ url: event.currentTarget.value })
            onClearDraftError('url')
          }}
        />
        {draftErrors.url ? <p role="alert" className="text-xs text-destructive">{t('hooksValidationErrorUrl')}</p> : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="quickforge-settings-form-label">{t('hooksFieldMethod')}</span>
        <div aria-label={t('hooksFieldMethod')} className="quickforge-settings-segmented" role="group">
          <button
            aria-pressed={draft.method === 'POST' ? 'true' : 'false'}
            className={`quickforge-settings-segmented-option${draft.method === 'POST' ? ' quickforge-settings-segmented-option-active' : ''}`}
            onClick={() => onPatchDraft({ method: 'POST' })}
            type="button"
          >POST</button>
          <button
            aria-pressed={draft.method === 'GET' ? 'true' : 'false'}
            className={`quickforge-settings-segmented-option${draft.method === 'GET' ? ' quickforge-settings-segmented-option-active' : ''}`}
            onClick={() => onPatchDraft({ method: 'GET' })}
            type="button"
          >GET</button>
        </div>
      </div>

      <div>
        <button
          aria-expanded={webhookExtraOpen ? 'true' : 'false'}
          className="-mx-1 inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 text-[0.8125rem] font-medium text-muted-foreground transition-colors duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out) hover:bg-[color-mix(in_oklab,var(--muted)_55%,transparent)] hover:text-foreground"
          onClick={onToggleWebhookExtra}
          type="button"
        >
          {t('hooksCustomHeaderBody')}
          <ChevronDown className={`size-3.5 transition-transform duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out)${webhookExtraOpen ? ' rotate-180' : ''}`} aria-hidden="true" />
        </button>
        {webhookExtraOpen ? (
          <div className="mt-3 flex flex-col gap-3.5 pl-1">
            <div className="flex flex-col gap-1.5">
              <span className="quickforge-settings-form-label">{t('hooksHeaders')}</span>
              {draft.headers.length === 0 ? <p className="text-xs text-muted-foreground">{t('hooksHeadersEmpty')}</p> : null}
              {draft.headers.map((header, index) => (
                <div className="flex items-center gap-2" key={index}>
                  <input
                    aria-label={t('hooksHeaderName')}
                    autoComplete="off"
                    className="quickforge-settings-input min-w-0 flex-1"
                    placeholder={t('hooksHeaderName')}
                    type="text"
                    value={header.name}
                    onChange={(event) => onUpdateHeader(index, 'name', event.currentTarget.value)}
                  />
                  <input
                    aria-label={t('hooksHeaderValue')}
                    autoComplete="off"
                    className="quickforge-settings-input min-w-0 flex-1"
                    placeholder={t('hooksHeaderValue')}
                    type="text"
                    value={header.value}
                    onChange={(event) => onUpdateHeader(index, 'value', event.currentTarget.value)}
                  />
                  <button
                    aria-label={t('hooksRemoveHeader')}
                    className="quickforge-settings-icon-action quickforge-settings-icon-action-danger"
                    onClick={() => onRemoveHeader(index)}
                    type="button"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
              <button
                className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact self-start"
                onClick={onAddHeader}
                type="button"
              >{t('hooksAddHeader')}</button>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="quickforge-settings-form-label" htmlFor="hooks-editor-body">{t('hooksFieldBody')}</label>
              <textarea
                className="quickforge-settings-textarea quickforge-settings-mono"
                id="hooks-editor-body"
                placeholder={t('hooksBodyPlaceholder')}
                rows={3}
                spellCheck={false}
                value={draft.bodyTemplate}
                onChange={(event) => onPatchDraft({ bodyTemplate: event.currentTarget.value })}
              ></textarea>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}

/** 渲染 Hook 新增/编辑弹窗表单，由父组件持有焦点陷阱与模态隔离接线。 */
export function renderHookEditorDialog(props: HookEditorDialogProps) {
  if (!props.open) return null
  const {
    panelRef,
    modalTitle,
    modalDescription,
    draft,
    draftErrors,
    advancedOpen,
    savingHook,
    testing,
    testResult,
    testError,
    onClose,
    onSubmit,
    onRunTest,
    onPatchDraft,
    onClearDraftError,
    onToggleEvent,
    onToggleAdvanced,
  } = props

  return (
    <div
      className="quickforge-dialog-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-5"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
    >
      <div
        ref={panelRef}
        className="quickforge-dialog-panel-in flex max-h-[calc(100dvh-2.5rem)] w-full min-w-0 max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-quickforge"
        role="dialog"
        aria-modal="true"
        aria-labelledby="hooks-editor-title"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="text-[0.9375rem] font-[520]" id="hooks-editor-title">{modalTitle}</h2>
            <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">{modalDescription}</p>
          </div>
          <button
            type="button"
            className="quickforge-settings-icon-action"
            aria-label={t('close')}
            onClick={onClose}
            disabled={savingHook}
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        <form
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            onSubmit()
          }}
        >
          <div className="flex flex-col gap-1.5">
            <label className="quickforge-settings-form-label" htmlFor="hooks-editor-name">{t('hooksFieldName')}</label>
            <input
              id="hooks-editor-name"
              className="quickforge-settings-input"
              type="text"
              autoComplete="off"
              autoFocus
              placeholder={t('hooksNamePlaceholder')}
              value={draft.name}
              aria-invalid={draftErrors.name ? 'true' : undefined}
              onChange={(event) => {
                onPatchDraft({ name: event.currentTarget.value })
                onClearDraftError('name')
              }}
            />
            {draftErrors.name ? <p role="alert" className="text-xs text-destructive">{t('hooksValidationErrorName')}</p> : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="quickforge-settings-form-label" id="hooks-editor-events-label">{t('hooksFieldEvents')}</span>
            <div
              aria-invalid={draftErrors.events ? 'true' : undefined}
              aria-labelledby="hooks-editor-events-label"
              className={`flex flex-wrap gap-2 rounded-[0.625rem] border p-1 transition-colors duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out)${draftErrors.events ? ' border-destructive/50' : ' border-transparent'}`}
              role="group"
            >
              {HOOK_EVENTS.map((event) => {
                const selected = draft.events.includes(event)
                return (
                  <button
                    aria-pressed={selected ? 'true' : 'false'}
                    className={`rounded-lg border px-2.5 py-1 text-[0.8125rem] transition-[background-color,border-color,color] duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out) active:scale-[0.97]${selected
                      ? ' border-[color-mix(in_oklab,var(--foreground)_25%,transparent)] bg-[color-mix(in_oklab,var(--muted)_70%,transparent)] font-medium text-foreground'
                      : ' border-border text-muted-foreground hover:border-[color-mix(in_oklab,var(--foreground)_20%,transparent)] hover:text-foreground'}`}
                    key={event}
                    onClick={() => onToggleEvent(event)}
                    type="button"
                  >{t(HOOK_EVENT_LABEL_KEYS[event])}</button>
                )
              })}
            </div>
            {draftErrors.events ? <p role="alert" className="text-xs text-destructive">{t('hooksValidationErrorEvents')}</p> : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="quickforge-settings-form-label">{t('hooksFieldActionType')}</span>
            <div aria-label={t('hooksFieldActionType')} className="quickforge-settings-segmented" role="group">
              <button
                aria-pressed={draft.actionType === 'command' ? 'true' : 'false'}
                className={`quickforge-settings-segmented-option${draft.actionType === 'command' ? ' quickforge-settings-segmented-option-active' : ''}`}
                onClick={() => onPatchDraft({ actionType: 'command' })}
                type="button"
              >{t('hooksActionRunCommand')}</button>
              <button
                aria-pressed={draft.actionType === 'webhook' ? 'true' : 'false'}
                className={`quickforge-settings-segmented-option${draft.actionType === 'webhook' ? ' quickforge-settings-segmented-option-active' : ''}`}
                onClick={() => onPatchDraft({ actionType: 'webhook' })}
                type="button"
              >{t('hooksActionSendWebhook')}</button>
            </div>
          </div>

          {draft.actionType === 'command' ? renderCommandFields(props) : renderWebhookFields(props)}

          <div>
            <button
              aria-expanded={advancedOpen ? 'true' : 'false'}
              className="-mx-1 inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 text-[0.8125rem] font-medium text-muted-foreground transition-colors duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out) hover:bg-[color-mix(in_oklab,var(--muted)_55%,transparent)] hover:text-foreground"
              onClick={onToggleAdvanced}
              type="button"
            >
              {t('hooksAdvanced')}
              <ChevronDown className={`size-3.5 transition-transform duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out)${advancedOpen ? ' rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {advancedOpen ? (
              <div className="mt-3 flex flex-col gap-3.5 pl-1">
                <div className="flex items-center gap-3">
                  <label className="quickforge-settings-form-label" htmlFor="hooks-editor-timeout">{t('hooksTimeoutSeconds')}</label>
                  <SettingsNumberInput
                    className="quickforge-settings-input quickforge-settings-number-input w-20"
                    id="hooks-editor-timeout"
                    max={MAX_HOOK_TIMEOUT_SECONDS}
                    min={MIN_HOOK_TIMEOUT_SECONDS}
                    value={draft.timeoutInput}
                    onCommit={(value) => onPatchDraft({ timeoutInput: String(clampHookTimeoutSeconds(value)) })}
                    onInput={(value) => onPatchDraft({ timeoutInput: value })}
                  />
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-[0.8125rem]">
                  <input
                    checked={draft.silentOnFailure}
                    className="size-4"
                    onChange={(event) => onPatchDraft({ silentOnFailure: event.currentTarget.checked })}
                    type="checkbox"
                  />
                  {t('hooksSilentOnFailure')}
                </label>
              </div>
            ) : null}
          </div>

          {testError ? (
            <div className="quickforge-list-item-in rounded-lg bg-destructive/10 px-3 py-2 font-mono text-xs text-destructive" role="alert">{testError}</div>
          ) : null}
          {testResult ? (
            <div
              className={`quickforge-list-item-in rounded-lg px-3 py-2 font-mono text-xs${testResult.status === 'success' ? ' bg-[color-mix(in_oklab,#10b981_12%,transparent)] text-[color-mix(in_oklab,#047857_86%,var(--foreground))]' : ' bg-destructive/10 text-destructive'}`}
              role="status"
            >
              {testResult.status === 'success' ? t('hooksTestSuccess') : testResult.status === 'error' ? t('hooksTestFailed') : t('hooksStatusTimeout')}
              {formatDuration(testResult.durationMs) ? ` · ${formatDuration(testResult.durationMs)}` : ''}
              {typeof testResult.exitCode === 'number' ? ` · exit ${testResult.exitCode}` : ''}
              {typeof testResult.httpStatus === 'number' ? ` · HTTP ${testResult.httpStatus}` : ''}
              {testResult.output ? <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap">{testResult.output}</pre> : null}
            </div>
          ) : null}
        </form>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-5 py-3">
          <button
            className="quickforge-settings-button quickforge-settings-button-secondary"
            disabled={testing || savingHook}
            onClick={onRunTest}
            type="button"
          >{testing ? t('hooksTesting') : t('hooksTestRun')}</button>
          <div className="flex items-center gap-2">
            <button
              className="quickforge-settings-button quickforge-settings-button-secondary"
              disabled={savingHook}
              onClick={onClose}
              type="button"
            >{t('cancel')}</button>
            <button
              className="quickforge-settings-button quickforge-settings-button-primary"
              disabled={savingHook || testing}
              onClick={onSubmit}
              type="button"
            >{savingHook ? t('saving') : t('save')}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
