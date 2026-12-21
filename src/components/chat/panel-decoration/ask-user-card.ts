import { t } from '@/lib/i18n'
import type { ServerAgentAskAnswer, ServerAgentPendingAsk } from '@/lib/server-agent'
import { escapeHtml } from './html'

export type AskUserCardDeps = {
  panel: HTMLElement
  disabled?: boolean
  disabledReason?: string
  onSubmit: (answers: ServerAgentAskAnswer[], remark?: string) => Promise<void> | void
  onSkip: () => Promise<void> | void
}

const ASK_CARD_SELECTOR = '.quickforge-ask-card'

/** Whether a question has an answer the user could submit. */
export function isAskAnswered(answer: ServerAgentAskAnswer | undefined): boolean {
  if (!answer) return false
  if (Array.isArray(answer.choices) && answer.choices.length > 0) return true
  return typeof answer.custom === 'string' && answer.custom.trim().length > 0
}

export type AskAnswerSegments = {
  choices: string[]
  custom: string
}

export function splitAskAnswer(answer: ServerAgentAskAnswer | undefined): AskAnswerSegments {
  const choices = Array.isArray(answer?.choices)
    ? answer.choices.filter((choice) => typeof choice === 'string' && choice.trim().length > 0)
    : []
  const custom = typeof answer?.custom === 'string' ? answer.custom.trim() : ''
  return { choices, custom }
}

/**
 * Receipt markup for one answered question. Choices and the free-form note are
 * rendered as separate segments; only a fully empty answer falls back to the
 * "not answered" wording.
 */
function renderReviewAnswer(answer: ServerAgentAskAnswer | undefined): string {
  const { choices, custom } = splitAskAnswer(answer)
  if (!choices.length && !custom) {
    return `<span class="quickforge-ask-review-answer">${escapeHtml(t('askUserUnanswered'))}</span>`
  }
  if (!choices.length) return `<span class="quickforge-ask-answer-extra-text">${escapeHtml(custom)}</span>`
  const choiceHtml = `<div class="quickforge-ask-answer-choice">${choices.map((choice) => `<span class="quickforge-ask-answer-chip">${escapeHtml(choice)}</span>`).join('')}</div>`
  const extraHtml = custom
    ? `<div class="quickforge-ask-answer-extra"><span class="quickforge-ask-answer-extra-label">${escapeHtml(t('askUserExtraLabel'))}</span><span class="quickforge-ask-answer-extra-text">${escapeHtml(custom)}</span></div>`
    : ''
  return `${choiceHtml}${extraHtml}`
}

export function buildAskDisplaySignature(ask: ServerAgentPendingAsk, disabled: boolean): string {
  return JSON.stringify({ askId: ask.askId, count: ask.questions.length, disabled })
}

type AskCardController = {
  applyComposerText: (text: string) => boolean
  updateDisabled: (nextDisabled: boolean, nextDisabledReason?: string) => void
  cleanup: () => void
}

const cardControllers = new WeakMap<HTMLElement, AskCardController>()
let nextGroupId = 0

export function injectAskUserCard(deps: AskUserCardDeps, ask: ServerAgentPendingAsk) {
  const { panel } = deps
  let disabled = deps.disabled === true
  let disabledReason = deps.disabledReason
  const signature = buildAskDisplaySignature(ask, disabled)

  const existing = panel.querySelector<HTMLElement>(`${ASK_CARD_SELECTOR}[data-ask-id="${CSS.escape(ask.askId)}"]`)
  if (existing) {
    if (existing.dataset.displaySignature === signature) return
    const controller = cardControllers.get(existing)
    if (controller && Number(existing.dataset.questionCount) === ask.questions.length) {
      existing.dataset.displaySignature = signature
      controller.updateDisabled(disabled, disabledReason)
      return
    }
  }

  removeAskUserCard(panel)

  const questions = ask.questions
  const answers: ServerAgentAskAnswer[] = questions.map(() => ({}))
  let step = 0
  let remark = ''
  let isSubmitting = false
  const single = questions.length === 1
  let editing = false
  let skipArmed = false
  let skipArmTimer: number | undefined
  const groupName = 'quickforge-ask-' + ++nextGroupId

  const card = document.createElement('section')
  card.className = 'quickforge-ask-card'
  card.dataset.askId = ask.askId
  card.dataset.questionCount = String(questions.length)
  card.dataset.displaySignature = signature

  const head = document.createElement('div')
  head.className = 'quickforge-ask-head'
  head.innerHTML = `
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
    <span class="quickforge-ask-who">${escapeHtml(t('askUserTitle'))}</span>
    <span class="quickforge-ask-waiting"><span class="quickforge-ask-dot"></span><span class="quickforge-ask-progress" aria-live="polite"></span></span>
  `

  const body = document.createElement('div')
  body.className = 'quickforge-ask-body quickforge-ask-body--enter'

  const message = document.createElement('div')
  message.className = 'quickforge-ask-message'
  message.hidden = true

  message.setAttribute('role', 'alert')
  const progress = head.querySelector<HTMLElement>('.quickforge-ask-progress')!
  const actions = document.createElement('div')
  actions.className = 'quickforge-ask-actions'
  const button = (kind: string, text: string) => {
    const element = document.createElement('button')
    element.type = 'button'
    element.className = 'quickforge-ask-button quickforge-ask-button--' + kind
    element.textContent = text
    actions.append(element)
    return element
  }
  const skipLabel = single ? t('askUserSkipSingle') : t('askUserSkip')
  const skipBtn = button('ghost', skipLabel)
  skipBtn.classList.add('quickforge-ask-skip')
  const backBtn = button('ghost', t('askUserBack'))
  const primary = button('primary', '')
  card.append(head, body, message, actions)

  const disarmSkip = () => {
    if (skipArmTimer !== undefined) window.clearTimeout(skipArmTimer)
    skipArmTimer = undefined
    skipArmed = false
    skipBtn.textContent = skipLabel
  }

  const showMessage = (text: string) => {
    message.textContent = text
    message.hidden = false
  }

  const clearFeedback = () => {
    disarmSkip()
    message.hidden = true
  }

  const updateControls = () => {
    const review = step === questions.length
    const locked = disabled || isSubmitting
    card.setAttribute('aria-busy', String(isSubmitting))
    card.querySelectorAll<HTMLButtonElement | HTMLTextAreaElement | HTMLInputElement>('button, textarea, input').forEach((control) => {
      control.disabled = locked
    })
    skipBtn.hidden = review
    backBtn.hidden = step === 0 || editing
    primary.textContent = isSubmitting ? t('askUserSubmitting')
      : single || review ? t('askUserSubmit')
      : editing ? t('askUserSaveEdit')
      : step === questions.length - 1 ? t('askUserReviewTitle') : t('askUserNext')
    if (disabled) showMessage(disabledReason || t('askUserUnavailable'))
  }

  const validateLength = (text: string) => {
    if (text.length <= 4000) return true
    showMessage(t('askUserTooLong'))
    return false
  }

  const renderRemark = (container: HTMLElement) => {
    container.insertAdjacentHTML('beforeend', `
      <div class="quickforge-ask-review-row quickforge-ask-review-row--remark">
        <div class="quickforge-ask-review-content">
          <label class="quickforge-ask-remark-field">
            <svg class="quickforge-ask-remark-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
            <textarea class="quickforge-ask-remark-input" rows="1" aria-label="${escapeHtml(t('askUserRemarkLabel'))}" placeholder="${escapeHtml(t('askUserRemarkPlaceholder'))}"></textarea>
            <span class="quickforge-ask-remark-optional">${escapeHtml(t('askUserRemarkOptional'))}</span>
          </label>
        </div>
      </div>
    `)
    const input = container.querySelector<HTMLTextAreaElement>('.quickforge-ask-remark-input')!
    input.value = remark
    const grow = () => {
      input.style.height = 'auto'
      input.style.height = Math.min(input.scrollHeight, 112) + 'px'
    }
    input.addEventListener('input', () => {
      clearFeedback()
      remark = input.value
      validateLength(remark)
      grow()
    })
    if (remark) grow()
  }

  const renderReview = () => {
    body.innerHTML = `
      <div class="quickforge-ask-review">
        ${questions.map((q, index) => `
          <div class="quickforge-ask-review-row${isAskAnswered(answers[index]) ? '' : ' quickforge-ask-review-row--skipped'}">
            <div class="quickforge-ask-review-content">
              <span class="quickforge-ask-review-question">${escapeHtml(`${index + 1}. ${q.question}`)}</span>
              ${renderReviewAnswer(answers[index])}
            </div>
            <button type="button" class="quickforge-ask-review-edit" data-review-index="${index}">${escapeHtml(t('askUserEdit'))}</button>
          </div>
        `).join('')}
      </div>
    `
    renderRemark(body.querySelector<HTMLElement>('.quickforge-ask-review')!)
    body.querySelectorAll<HTMLButtonElement>('.quickforge-ask-review-edit').forEach((editBtn, index) => {
      editBtn.addEventListener('click', () => {
        editing = true
        goTo(index)
      })
    })
  }

  const refreshChoices = () => {
    body.querySelectorAll<HTMLInputElement>('.quickforge-ask-check').forEach((input, index) => {
      const choice = questions[step].options?.[index]
      input.checked = !!choice && !!answers[step].choices?.includes(choice.label)
      input.closest('.quickforge-ask-option')?.classList.toggle('quickforge-ask-option--picked', input.checked)
    })
  }

  const renderQuestion = () => {
    const question = questions[step]
    const options = question.options ?? []
    const textOnly = !options.length
    const multi = question.multiSelect === true
    const answer = answers[step]
    const allowCustom = textOnly || question.allowCustom !== false
    const prompt = escapeHtml(question.question)
    body.innerHTML = `
      <div class="quickforge-ask-question">
        ${prompt}
        ${textOnly ? '' : `<span class="quickforge-ask-chip">${escapeHtml(multi ? t('askUserMultiChip') : t('askUserSingleChip'))}</span>`}
      </div>
      ${textOnly ? '' : `<div class="quickforge-ask-options" role="group" aria-label="${prompt}">
        ${options.map((option) => `
          <label class="quickforge-ask-option">
            <input class="quickforge-ask-check" type="${multi ? 'checkbox' : 'radio'}" name="${groupName}" />
            <span class="quickforge-ask-option-body">
              <span class="quickforge-ask-option-label">${escapeHtml(option.label)}</span>
              ${option.description ? `<span class="quickforge-ask-option-desc">${escapeHtml(option.description)}</span>` : ''}
            </span>
          </label>
        `).join('')}
      </div>`}
      ${allowCustom && !textOnly ? `<div class="quickforge-ask-custom-actions">
        <button type="button" class="quickforge-ask-custom-toggle"></button>
        ${multi ? '' : `<button type="button" class="quickforge-ask-clear">${escapeHtml(t('askUserClearChoice'))}</button>`}
      </div>` : ''}
      ${allowCustom ? `<div class="quickforge-ask-custom">
        <textarea class="quickforge-ask-custom-input" rows="3" aria-label="${prompt}" placeholder="${escapeHtml(textOnly ? t('askUserTextPlaceholder') : t('askUserCustomPlaceholder'))}"></textarea>
      </div>` : ''}
    `
    if (single && !allowCustom) renderRemark(body)
    const clearChoice = body.querySelector<HTMLButtonElement>('.quickforge-ask-clear')
    const toggle = body.querySelector<HTMLButtonElement>('.quickforge-ask-custom-toggle')
    const box = body.querySelector<HTMLElement>('.quickforge-ask-custom')
    const input = body.querySelector<HTMLTextAreaElement>('.quickforge-ask-custom-input')
    const updateToggle = () => {
      if (!toggle || !box || !input) return
      if (clearChoice) clearChoice.hidden = !answer.choices?.length
      const filled = !!answer.custom?.trim()
      input.placeholder = answer.choices?.length ? t('askUserCustomPlaceholder') : t('askUserTextPlaceholder')
      toggle.setAttribute('aria-expanded', String(!box.hidden))
      toggle.classList.toggle('quickforge-ask-custom-toggle--filled', filled)
      toggle.textContent = answer.choices?.length ? t('askUserCustomToggle') : t('askUserOther')
      if (filled && box.hidden) {
        const badge = document.createElement('span')
        badge.className = 'quickforge-ask-custom-filled'
        badge.textContent = t('askUserFilledHint')
        toggle.append(badge)
      }
    }
    refreshChoices()
    body.querySelectorAll<HTMLInputElement>('.quickforge-ask-check').forEach((control, index) => {
      control.addEventListener('change', () => {
        clearFeedback()
        const label = options[index].label
        const choices = new Set(multi ? answer.choices : [])
        if (control.checked) choices.add(label)
        else choices.delete(label)
        answer.choices = [...choices]
        refreshChoices()
        updateToggle()
      })
    })
    if (!input || !box) return
    input.value = answer.custom ?? ''
    box.hidden = !textOnly && !input.value
    updateToggle()
    clearChoice?.addEventListener('click', () => {
      clearFeedback()
      delete answer.choices
      refreshChoices()
      box.hidden = false
      updateToggle()
      input.focus()
    })
    toggle?.addEventListener('click', () => {
      disarmSkip()
      box.hidden = !box.hidden
      updateToggle()
      if (!box.hidden) input.focus()
    })
    input.addEventListener('input', () => {
      clearFeedback()
      answer.custom = input.value
      validateLength(input.value)
      updateToggle()
    })
  }

  function goTo(index: number) {
    clearFeedback()
    step = index
    const review = step === questions.length
    progress.hidden = single
    progress.textContent = single ? '' : review ? t('askUserReviewTitle')
      : t('askUserProgress', { current: String(step + 1), total: String(questions.length) })
    if (review) renderReview()
    else renderQuestion()
    updateControls()
    if (card.isConnected) card.scrollIntoView({ block: 'nearest' })
  }

  const applyComposerText = (text: string): boolean => {
    const value = text.trim()
    if (!value || disabled || isSubmitting) return false
    clearFeedback()
    const review = step === questions.length
    if (!review) {
      const index = questions[step].options?.findIndex((option) => option.label.trim().toLowerCase() === value.toLowerCase()) ?? -1
      if (index >= 0) {
        const control = body.querySelectorAll<HTMLInputElement>('.quickforge-ask-check')[index]
        if (!control.checked) control.click()
        return true
      }
    }
    const input = body.querySelector<HTMLTextAreaElement>(review ? '.quickforge-ask-remark-input' : '.quickforge-ask-custom-input')
    if (!input) {
      showMessage(t('askUserOptionRequired'))
      return false
    }
    const next = input.value ? input.value + '\n' + value : value
    if (!validateLength(next)) return false
    if (!review) body.querySelector<HTMLElement>('.quickforge-ask-custom')!.hidden = false
    input.value = next
    input.dispatchEvent(new Event('input'))
    return true
  }

  const settle = async (skip: boolean) => {
    clearFeedback()
    isSubmitting = true
    updateControls()
    try {
      if (skip) await deps.onSkip()
      else {
        const trimmedRemark = remark.trim()
        await deps.onSubmit(answers.map((answer) => ({ ...answer })), trimmedRemark || undefined)
      }
    } catch {
      isSubmitting = false
      showMessage(t('askUserFailed'))
      updateControls()
    }
  }

  primary.addEventListener('click', (event) => {
    if (disabled || isSubmitting || event.detail > 1) return
    clearFeedback()
    if (step < questions.length) {
      if (!isAskAnswered(answers[step])) {
        showMessage(t('askUserNeedAnswer'))
        return
      }
      if (!validateLength(answers[step].custom ?? '')) return
      if (!single) {
        const target = editing ? questions.length : step + 1
        editing = false
        goTo(target)
        return
      }
    }
    if (validateLength(remark)) void settle(false)
  })

  backBtn.addEventListener('click', () => goTo(Math.max(0, step - 1)))
  skipBtn.addEventListener('click', () => {
    if (disabled || isSubmitting) return
    if (!skipArmed) {
      skipArmed = true
      skipBtn.textContent = t('askUserSkipConfirm')
      skipArmTimer = window.setTimeout(disarmSkip, 5000)
      return
    }
    void settle(true)
  })

  const updateDisabled = (nextDisabled: boolean, nextDisabledReason?: string) => {
    disabled = nextDisabled
    disabledReason = nextDisabledReason
    clearFeedback()
    updateControls()
  }

  goTo(0)
  const messageList = panel.querySelector('.qf-message-list')
  if (messageList) messageList.append(card)
  else panel.querySelector('.qf-chat-panel')?.append(card)
  cardControllers.set(card, { applyComposerText, updateDisabled, cleanup: disarmSkip })
  card.scrollIntoView({ behavior: 'smooth', block: 'end' })
}

export function submitAskTextToPendingAsk(panel: HTMLElement, text: string, askId?: string): boolean {
  const card = panel.querySelector<HTMLElement>(ASK_CARD_SELECTOR)
  if (askId !== undefined && card?.dataset.askId !== askId) return false
  const controller = card ? cardControllers.get(card) : undefined
  return controller ? controller.applyComposerText(text) : false
}

export function removeAskUserCard(panel: HTMLElement, askId?: string) {
  panel.querySelectorAll<HTMLElement>(ASK_CARD_SELECTOR).forEach((element) => {
    if (askId !== undefined && element.dataset.askId !== askId) return
    cardControllers.get(element)?.cleanup()
    element.remove()
  })
}
