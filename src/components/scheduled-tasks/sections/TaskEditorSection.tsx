import type { ThinkingLevel } from '@earendil-works/pi-agent-core'
import { ArrowLeft, CheckCircle2, Loader2, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import { modelDisplayLabel as modelLabel } from '@/lib/model-display-label'
import { modelIdentityKey } from '@/lib/model-identity'
import { defaultThinkingLevelForModel } from '@/lib/pi-chat'
import { scheduleValidationError, type IntervalUnit, type ScheduleType } from '@/lib/scheduled-task-form'
import { t } from '@/lib/i18n'
import { InfoTip } from '@/components/ui/info-tip'
import { formIsValid } from '../scheduled-tasks-form'
import type { ExecutionMode } from '../scheduled-tasks-types'
import { THINKING_OPTIONS, formatDateTime, modelsEqual, type TaskEditorViewContext } from './shared'

export function renderTaskEditorView(ctx: TaskEditorViewContext) {
  const {
    editingTask,
    form,
    question,
    parsedTask,
    loading,
    error,
    selectedModel,
    modelOptions,
    thinkingLevel,
    projects,
    selectedProjectId,
    agentProfiles,
    updateForm,
    setSelectedModel,
    setThinkingLevel,
    setSelectedProjectId,
    handleParse,
    handleSave,
    closeDialog,
  } = ctx
  const scheduleError = scheduleValidationError(form)
  const frequencyOptions: { value: ScheduleType; label: string }[] = [
    { value: 'once', label: t('taskFrequencyOnce') },
    { value: 'interval', label: t('taskFrequencyInterval') },
    { value: 'daily', label: t('taskFrequencyDaily') },
    { value: 'weekly', label: t('taskFrequencyWeekly') },
    { value: 'monthly', label: t('taskFrequencyMonthly') },
    { value: 'cron', label: t('taskFrequencyCron') },
  ]
  const weekLabels = [t('taskSunday'), t('taskMonday'), t('taskTuesday'), t('taskWednesday'), t('taskThursday'), t('taskFriday'), t('taskSaturday')]
  const scheduleSummary = form.scheduleType === 'cron' ? form.cronExpression
    : form.scheduleType === 'once' ? `${t('taskFrequencyOnce')} · ${formatDateTime(form.executeAt)}`
    : form.scheduleType === 'interval' ? `${t('taskIntervalValue')} ${form.intervalValue} ${{ minute: t('taskUnitMinute'), hour: t('taskUnitHour'), day: t('taskUnitDay') }[form.intervalUnit]} · ${t('taskFirstExecution')} ${formatDateTime(form.executeAt)}`
    : form.scheduleType === 'weekly' ? `${[...form.weekDays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((day) => weekLabels[day]).join(' / ')} · ${form.executeTime}`
    : form.scheduleType === 'monthly' ? `${t('taskFrequencyMonthly')} · ${form.monthDay} · ${form.executeTime}`
    : `${t('taskFrequencyDaily')} · ${form.executeTime}`

  return (
    <section className="quickforge-settings-section" aria-label={editingTask ? t('editTask') : t('createTask')}>
      <div className="quickforge-settings-toolbar">
        <button
          className="quickforge-settings-button quickforge-settings-button-secondary"
          type="button"
          disabled={loading}
          onClick={closeDialog}
        >
          <ArrowLeft className="mr-2 size-4" />{t('back')}
        </button>
        <div className="quickforge-settings-row-main">
          <div className="quickforge-settings-row-title">
            {editingTask ? t('editTask') : t('createTask')}
            <InfoTip label={t('scheduledTasksDescription')} />
          </div>
        </div>
      </div>

      <fieldset disabled={loading} aria-busy={loading} className="quickforge-settings-form-grid sm:grid-cols-2 disabled:opacity-60">
        <label className="quickforge-settings-form-row sm:col-span-2">
          <span className="quickforge-settings-form-label">
            <Sparkles className="size-4 text-primary" />
            {t('taskScheduleDescriptionLabel')}
            <InfoTip label={t('quickAiParseTask')} />
          </span>
          <textarea
            className="quickforge-settings-textarea"
            value={form.scheduleText}
            onChange={(event) => updateForm('scheduleText', event.target.value)}
            placeholder={t('taskScheduleDescriptionPlaceholder')}
          />
        </label>
        {question ? <div className="quickforge-settings-warning sm:col-span-2">{question}</div> : null}
        <div className="flex justify-end sm:col-span-2">
          <button
            className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
            type="button"
            onClick={handleParse}
            disabled={loading || !selectedModel || !form.scheduleText.trim()}
          >
            {loading ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Sparkles className="mr-2 size-4" />}{t('aiParseTask')}
          </button>
        </div>

        {parsedTask ? (
          <div className="quickforge-settings-message sm:col-span-2">
            <div className="mb-2 flex items-center gap-2 font-medium">
              <CheckCircle2 className="size-4" />
              {t('aiParsed')}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div>{t('taskName')}<span className="text-foreground">{parsedTask.title}</span></div>
              <div>{t('executionRule')}<span className="text-foreground">{parsedTask.scheduleRule}</span></div>
              <div>{t('taskCronExpression')}<span className="quickforge-settings-mono text-foreground">{parsedTask.cronExpression ?? '-'}</span></div>
              <div>{t('nextExecutionTime')}<span className="text-foreground">{formatDateTime(parsedTask.nextRunAt)}</span></div>
              <div className="sm:col-span-2">{t('aiInstruction')}<span className="text-foreground">{parsedTask.instruction}</span></div>
            </div>
          </div>
        ) : null}

        <label className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">{t('taskTitleLabel')}</span>
          <input
            className="quickforge-settings-input"
            value={form.title}
            onChange={(event) => updateForm('title', event.target.value)}
            placeholder={t('taskTitlePlaceholder')}
          />
        </label>

        <fieldset className="quickforge-settings-form-row sm:col-span-2" disabled={loading}>
          <label className="quickforge-settings-form-row">
            <span className="quickforge-settings-form-label">{t('taskFrequency')}</span>
            <select
              className="quickforge-settings-select"
              value={form.scheduleType}
              onChange={(event) => updateForm('scheduleType', event.target.value as ScheduleType)}
              aria-label={t('taskFrequency')}
            >
              {frequencyOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            {form.scheduleType === 'interval' ? <>
              <label className="quickforge-settings-form-row"><span className="quickforge-settings-form-label">{t('taskIntervalValue')}</span><input type="number" min="1" step="1" className="quickforge-settings-input" value={form.intervalValue} onChange={(event) => updateForm('intervalValue', event.target.value)} /></label>
              <label className="quickforge-settings-form-row"><span className="quickforge-settings-form-label">{t('taskIntervalUnit')}</span><select className="quickforge-settings-select" value={form.intervalUnit} onChange={(event) => updateForm('intervalUnit', event.target.value as IntervalUnit)}>
                <option value="minute">{t('taskUnitMinute')}</option><option value="hour">{t('taskUnitHour')}</option><option value="day">{t('taskUnitDay')}</option>
              </select></label>
            </> : null}
            {form.scheduleType === 'once' || form.scheduleType === 'interval' ? <label className="quickforge-settings-form-row sm:col-span-2"><span className="quickforge-settings-form-label">{form.scheduleType === 'interval' ? t('taskFirstExecution') : t('taskExecutionDate')}</span>
              <input type="datetime-local" className="quickforge-settings-input" value={form.executeAt} onChange={(event) => updateForm('executeAt', event.target.value)} />
            </label> : null}
            {['daily', 'weekly', 'monthly'].includes(form.scheduleType) ? <label className="quickforge-settings-form-row"><span className="quickforge-settings-form-label">{t('taskExecutionTime')}</span><input type="time" className="quickforge-settings-input" value={form.executeTime} onChange={(event) => updateForm('executeTime', event.target.value)} /></label> : null}
            {form.scheduleType === 'weekly' ? <fieldset className="sm:col-span-2">
              <legend className="quickforge-settings-form-label mb-2">{t('taskRepeatDays')}</legend>
              <div className="quickforge-settings-segmented flex-wrap">{[1, 2, 3, 4, 5, 6, 0].map((day) => <button key={day} type="button" aria-pressed={form.weekDays.includes(day)} className={cn('quickforge-settings-segmented-option', form.weekDays.includes(day) && 'quickforge-settings-segmented-option-active')} onClick={() => updateForm('weekDays', form.weekDays.includes(day) ? form.weekDays.filter((value) => value !== day) : [...form.weekDays, day])}>{weekLabels[day]}</button>)}</div>
            </fieldset> : null}
            {form.scheduleType === 'monthly' ? <label className="quickforge-settings-form-row"><span className="quickforge-settings-form-label">{t('taskMonthDay')}</span><input type="number" min="1" max="31" step="1" className="quickforge-settings-input" value={form.monthDay} onChange={(event) => updateForm('monthDay', event.target.value)} /><span className="text-xs text-muted-foreground">{t('taskMonthDayHelp')}</span></label> : null}
            {form.scheduleType === 'cron' ? <label className="quickforge-settings-form-row sm:col-span-2"><span className="quickforge-settings-form-label">{t('taskCronExpression')}</span><input className="quickforge-settings-input quickforge-settings-mono" value={form.cronExpression} onChange={(event) => updateForm('cronExpression', event.target.value)} placeholder="0 9 * * 1-5" /><span className="text-xs text-muted-foreground">{t('taskCronHelp')}</span></label> : null}
          </div>
          <p className="text-xs text-muted-foreground">{t('taskScheduleTimezoneHelp')}</p>
          {form.scheduleType === 'interval' ? <p className="text-xs text-muted-foreground">{t('taskIntervalHelp')}</p> : null}
          {scheduleError ? <p role="alert" className="quickforge-settings-alert">{t(scheduleError)}</p> : <div aria-live="polite" className="quickforge-settings-note">
            <div className="text-xs text-muted-foreground">{t('executionRule')}</div>
            <p className="mt-1 text-sm text-foreground">{scheduleSummary}</p>
          </div>}
        </fieldset>

        <label className="quickforge-settings-form-row sm:col-span-2">
          <span className="quickforge-settings-form-label">
            {t('taskExecutionMode')}
            <InfoTip label={t('taskExecutionModeHelp')} />
          </span>
          <select
            className="quickforge-settings-select"
            value={form.executionMode}
            onChange={(event) => updateForm('executionMode', event.target.value as ExecutionMode)}
            aria-label={t('taskExecutionMode')}
          >
            <option value="serial">{t('taskExecutionModeSerial')}</option>
            <option value="parallel">{t('taskExecutionModeParallel')}</option>
          </select>
        </label>

        <label className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">{t('taskModel')}</span>
          <select
            className="quickforge-settings-select"
            value={selectedModel ? modelIdentityKey(selectedModel) : ''}
            onChange={(event) => {
              const nextModel = modelOptions.find((model) => modelIdentityKey(model) === event.target.value)
              setSelectedModel(nextModel)
              setThinkingLevel(defaultThinkingLevelForModel(nextModel))
            }}
          >
            {modelOptions.length === 0 ? <option value="">{t('noModelAvailable')}</option> : null}
            {modelOptions.map((model) => (
              <option key={modelIdentityKey(model)} value={modelIdentityKey(model)}>
                {modelLabel(model)}{modelsEqual(model, selectedModel) ? ' ✓' : ''}
              </option>
            ))}
          </select>
        </label>

        <label className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">{t('taskThinking')}</span>
          <select
            className="quickforge-settings-select"
            value={thinkingLevel}
            onChange={(event) => setThinkingLevel(event.target.value as ThinkingLevel)}
          >
            {THINKING_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label()}</option>
            ))}
          </select>
        </label>

        <label className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">{t('taskProjectLabel')}</span>
          <select
            className="quickforge-settings-select"
            value={selectedProjectId}
            onChange={(event) => setSelectedProjectId(event.target.value)}
          >
            <option value="">{t('noProjectBound')}</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>{project.name}</option>
            ))}
          </select>
        </label>

        <label className="quickforge-settings-form-row">
          <span className="quickforge-settings-form-label">{t('executionAgentLabel')}</span>
          <select
            className="quickforge-settings-select"
            value={form.agentId}
            onChange={(event) => updateForm('agentId', event.target.value)}
          >
            <option value="">{t('defaultAgent')}</option>
            {agentProfiles.map((agent) => (
              <option key={agent.id} value={agent.id}>{agent.label}</option>
            ))}
          </select>
        </label>

        <label className="quickforge-settings-form-row sm:col-span-2">
          <span className="quickforge-settings-form-label">{t('promptContentLabel')}</span>
          <textarea
            className="quickforge-settings-textarea"
            value={form.instruction}
            onChange={(event) => updateForm('instruction', event.target.value)}
            placeholder={t('promptContentPlaceholder')}
          />
        </label>

        <div className="flex items-center gap-3 sm:col-span-2">
          <label className="quickforge-settings-switch" aria-disabled={loading ? 'true' : 'false'}>
            <input
              type="checkbox"
              checked={form.enabled}
              aria-label={t('taskEnabledSwitch')}
              onChange={(event) => updateForm('enabled', event.currentTarget.checked)}
            />
            <span aria-hidden="true" />
          </label>
          <span className="quickforge-settings-form-label">{t('taskEnabledSwitch')}</span>
        </div>

        {error ? <div className="quickforge-settings-alert sm:col-span-2">{error}</div> : null}
      </fieldset>

      <div className="quickforge-settings-row">
        <div className="quickforge-settings-row-main" />
        <div className="quickforge-settings-row-control">
          <button className="quickforge-settings-button quickforge-settings-button-secondary" type="button" onClick={closeDialog}>{t('cancel')}</button>
          <button className="quickforge-settings-button quickforge-settings-button-primary" type="button" onClick={handleSave} disabled={loading || !selectedModel || !formIsValid(form)}>
            {loading ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
            {editingTask ? t('saveTask') : t('confirmCreate')}
          </button>
        </div>
      </div>
    </section>
  )
}
