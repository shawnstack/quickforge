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
  const choiceHtml = choices.length
    ? `<div class="quickforge-ask-answer-choice">${choices.map((choice) => `<span class="quickforge-ask-answer-chip">${escapeHtml(choice)}</span>`).join('')}</div>`
    : `<span class="quickforge-ask-answer-empty">${escapeHtml(t('askUserNoChoiceLabel'))}</span>`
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
    <span class="quickforge-ask-waiting"><span class="quickforge-ask-dot"></span><span class="quickforge-ask-progress"></span></span>
  `

  const dots = document.createElement('div')
  dots.className = 'quickforge-ask-dots'
  dots.innerHTML = questions.map(() => '<span class="quickforge-ask-step"></span>').join('')

  const body = document.createElement('div')
  body.className = 'quickforge-ask-body'

  const message = document.createElement('div')
  message.className = 'quickforge-ask-message'
  message.hidden = true

  const actions = document.createElement('div')
  actions.className = 'quickforge-ask-actions'
  const backBtn = document.createElement('button')
  backBtn.type = 'button'
  backBtn.className = 'quickforge-ask-button quickforge-ask-button--ghost'
  backBtn.textContent = t('askUserBack')
  const nextBtn = document.createElement('button')
  nextBtn.type = 'button'
  nextBtn.className = 'quickforge-ask-button quickforge-ask-button--ghost'
  nextBtn.textContent = t('askUserNext')
  const submitBtn = document.createElement('button')
  submitBtn.type = 'button'
  submitBtn.className = 'quickforge-ask-button quickforge-ask-button--primary'
  submitBtn.textContent = t('askUserSubmit')
  const skipBtn = document.createElement('button')
  skipBtn.type = 'button'
  skipBtn.className = 'quickforge-ask-button quickforge-ask-button--ghost'
  skipBtn.textContent = t('askUserSkip')
  const note = document.createElement('span')
  note.className = 'quickforge-ask-note'
  actions.append(backBtn, nextBtn, submitBtn, skipBtn, note)
  card.append(head, dots, body, message, actions)

  const renderStep = () => {
    const isReview = step >= questions.length
    const question = questions[step]
    ;(head.querySelector('.quickforge-ask-progress') as HTMLElement).textContent = isReview
      ? t('askUserReviewTitle')
      : t('askUserProgress', { current: String(step + 1), total: String(questions.length) })
    Array.from(dots.children).forEach((dot, index) => {
      dot.className = 'quickforge-ask-step'
        + (index < step || (isReview && index <= questions.length - 1) ? ' quickforge-ask-step--done' : '')
        + (index === step ? ' quickforge-ask-step--current' : '')
    })
    backBtn.style.visibility = step > 0 && !isReview ? 'visible' : (isReview ? 'visible' : 'hidden')
    nextBtn.style.display = (!isReview && (question.multiSelect === true || question.allowCustom !== false)) ? '' : 'none'
    submitBtn.style.display = isReview ? '' : 'none'
    skipBtn.style.display = isReview ? 'none' : ''

    if (isReview) {
      note.textContent = ''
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
          <div class="quickforge-ask-review-row quickforge-ask-review-row--remark">
            <div class="quickforge-ask-review-content">
              <label class="quickforge-ask-remark-field">
                <svg class="quickforge-ask-remark-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                <textarea class="quickforge-ask-remark-input" rows="1" placeholder="${escapeHtml(t('askUserRemarkPlaceholder'))}"></textarea>
                <span class="quickforge-ask-remark-optional">${escapeHtml(t('askUserRemarkOptional'))}</span>
              </label>
            </div>
          </div>
        </div>
      `
      const remarkInput = body.querySelector<HTMLTextAreaElement>('.quickforge-ask-remark-input')
      if (remarkInput) {
        remarkInput.value = remark
        remarkInput.disabled = disabled
        const grow = () => {
          remarkInput.style.height = 'auto'
          remarkInput.style.height = `${Math.min(remarkInput.scrollHeight, 112)}px`
        }
        remarkInput.addEventListener('input', () => {
          remark = remarkInput.value
          grow()
        })
        if (remark) grow()
      }
      body.querySelectorAll<HTMLButtonElement>('.quickforge-ask-review-edit').forEach((editBtn) => {
        editBtn.addEventListener('click', () => {
          const index = Number(editBtn.dataset.reviewIndex)
          if (index < 0 || index >= questions.length) return
          message.hidden = true
          disarmSkip()
          step = index
          renderStep()
        })
      })
      body.classList.remove('quickforge-ask-body--enter')
      return
    }

    const multi = question.multiSelect === true
    const allowCustom = question.allowCustom !== false
    const customFilled = typeof answers[step].custom === 'string' && (answers[step].custom ?? '').trim().length > 0
    note.textContent = multi ? t('askUserMultiHint') : t('askUserAutoAdvanceHint')
    body.innerHTML = `
      <div class="quickforge-ask-question">
        ${escapeHtml(`${step + 1}. ${question.question}`)}
        <span class="quickforge-ask-chip">${escapeHtml(multi ? t('askUserMultiChip') : t('askUserSingleChip'))}</span>
      </div>
      <div class="quickforge-ask-options">
        ${(question.options ?? []).map((option, index) => `
          <button type="button" class="quickforge-ask-option${answers[step].choices?.includes(option.label) ? ' quickforge-ask-option--picked' : ''}" data-option-index="${index}">
            <span class="quickforge-ask-check"></span>
            <span class="quickforge-ask-option-body">
              <span class="quickforge-ask-option-label">${escapeHtml(option.label)}</span>
              ${option.description ? `<span class="quickforge-ask-option-desc">${escapeHtml(option.description)}</span>` : ''}
            </span>
            ${multi ? '' : '<span class="quickforge-ask-option-arrow" aria-hidden="true">→</span>'}
          </button>
        `).join('')}
      </div>
      ${allowCustom ? `<button type="button" class="quickforge-ask-custom-toggle${customFilled ? ' quickforge-ask-custom-toggle--filled' : ''}">${escapeHtml(t('askUserCustomToggle'))}${customFilled ? `<span class="quickforge-ask-custom-filled">${escapeHtml(t('askUserFilledHint'))}</span>` : ''}</button>
      <div class="quickforge-ask-custom"${customFilled ? '' : ' hidden'}>
        <textarea class="quickforge-ask-custom-input" rows="3" placeholder="${escapeHtml(t('askUserCustomPlaceholder'))}"></textarea>
      </div>` : ''}
    `

    body.querySelectorAll<HTMLButtonElement>('.quickforge-ask-option').forEach((optionBtn) => {
      optionBtn.disabled = disabled
      optionBtn.addEventListener('click', () => {
        const index = Number(optionBtn.dataset.optionIndex)
        const label = question.options?.[index]?.label
        if (typeof label !== 'string') return
        const answer = answers[step]
        answer.choices = answer.choices ?? []
        if (multi) {
          const at = answer.choices.indexOf(label)
          if (at >= 0) answer.choices.splice(at, 1)
          else answer.choices.push(label)
        } else {
          answer.choices = [label]
          advance()
          return
        }
        optionBtn.classList.toggle('quickforge-ask-option--picked', answer.choices.includes(label))
      })
    })

    const customToggle = body.querySelector<HTMLButtonElement>('.quickforge-ask-custom-toggle')
    const customBox = body.querySelector<HTMLElement>('.quickforge-ask-custom')
    const customInput = body.querySelector<HTMLTextAreaElement>('.quickforge-ask-custom-input')
    if (customInput && customBox && !customBox.hidden) {
      customInput.value = answers[step].custom ?? ''
      customInput.disabled = disabled
    }
    customToggle?.addEventListener('click', () => {
      if (!customBox || !customInput) return
      const open = customBox.hidden
      customBox.hidden = !open
      if (open) {
        customInput.value = customInput.value || answers[step].custom || ''
        customInput.disabled = disabled
        customInput.focus()
      }
    })
    customInput?.addEventListener('input', () => {
      answers[step].custom = customInput.value
    })
    customInput?.addEventListener('keydown', (e) => {
      if (e.isComposing || (e as KeyboardEvent).keyCode === 229) return
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        if (!isAskAnswered(answers[step])) {
          showMessage(t('askUserNeedAnswer'))
          return
        }
        advance()
      }
    })
  }

  let skipArmed = false
  let skipArmTimer: number | undefined
  const disarmSkip = () => {
    if (skipArmTimer !== undefined) window.clearTimeout(skipArmTimer)
    skipArmTimer = undefined
    skipArmed = false
    skipBtn.textContent = t('askUserSkip')
  }

  let advancing = false
  let advanceTimer: number | undefined
  let enterTimer: number | undefined
  const cancelAdvanceTimer = () => {
    if (advanceTimer !== undefined) {
      window.clearTimeout(advanceTimer)
      advanceTimer = undefined
    }
    advancing = false
    body.classList.remove('quickforge-ask-body--leaving')
  }
  const finishPendingAdvance = () => {
    if (!advancing) return
    cancelAdvanceTimer()
    step = Math.min(step + 1, questions.length)
    renderStep()
  }
  const advance = () => {
    if (advancing) return false
    disarmSkip()
    advancing = true
    body.classList.add('quickforge-ask-body--leaving')
    advanceTimer = window.setTimeout(() => {
      advanceTimer = undefined
      finishPendingAdvance()
      body.classList.add('quickforge-ask-body--enter')
      if (enterTimer !== undefined) window.clearTimeout(enterTimer)
      enterTimer = window.setTimeout(() => {
        enterTimer = undefined
        body.classList.remove('quickforge-ask-body--enter')
      }, 220)
    }, 150)
    return true
  }

  const showMessage = (text: string, disabledNotice = false) => {
    message.textContent = text
    message.hidden = false
    if (disabledNotice) message.dataset.disabledNotice = 'true'
    else delete message.dataset.disabledNotice
  }

  const applyComposerText = (text: string): boolean => {
    const value = text.trim()
    if (!value || disabled) return false
    if (advancing) finishPendingAdvance()
    if (step >= questions.length) {
      remark = remark.trim() ? `${remark.trim()}\n${value}` : value
      renderStep()
      body.querySelector<HTMLTextAreaElement>('.quickforge-ask-remark-input')?.focus()
      return true
    }
    const question = questions[step]
    if (question.allowCustom !== false) {
      answers[step].custom = value
      message.hidden = true
      delete message.dataset.disabledNotice
      return advance()
    }
    const label = (question.options ?? []).find((option) => option.label.trim().toLowerCase() === value.toLowerCase())?.label
    if (typeof label !== 'string') return false
    const answer = answers[step]
    answer.choices = answer.choices ?? []
    if (question.multiSelect === true) {
      if (!answer.choices.includes(label)) answer.choices.push(label)
      message.hidden = true
      delete message.dataset.disabledNotice
      renderStep()
      return true
    }
    answer.choices = [label]
    message.hidden = true
    delete message.dataset.disabledNotice
    return advance()
  }

  nextBtn.addEventListener('click', () => {
    if (!isAskAnswered(answers[step])) {
      showMessage(t('askUserNeedAnswer'))
      return
    }
    advance()
  })

  backBtn.addEventListener('click', () => {
    cancelAdvanceTimer()
    message.hidden = true
    delete message.dataset.disabledNotice
    disarmSkip()
    step = Math.max(0, step - 1)
    renderStep()
  })

  const setSubmitting = (submitting: boolean) => {
    isSubmitting = submitting
    submitBtn.disabled = submitting || disabled
    skipBtn.disabled = submitting || disabled
    nextBtn.disabled = submitting || disabled
    backBtn.disabled = submitting
    body.querySelectorAll<HTMLButtonElement>('.quickforge-ask-option').forEach((optionBtn) => {
      optionBtn.disabled = submitting || disabled
    })
    const customInput = body.querySelector<HTMLTextAreaElement>('.quickforge-ask-custom-input')
    if (customInput) customInput.disabled = submitting || disabled
    const remarkInput = body.querySelector<HTMLTextAreaElement>('.quickforge-ask-remark-input')
    if (remarkInput) remarkInput.disabled = submitting || disabled
    if (submitting) submitBtn.textContent = t('askUserSubmitting')
    else submitBtn.textContent = t('askUserSubmit')
  }

  const updateDisabled = (nextDisabled: boolean, nextDisabledReason?: string) => {
    disabled = nextDisabled
    disabledReason = nextDisabledReason
    setSubmitting(isSubmitting)
    if (nextDisabled) {
      showMessage(disabledReason || t('askUserUnavailable'), true)
    } else if (!isSubmitting && message.dataset.disabledNotice === 'true') {
      message.hidden = true
      delete message.dataset.disabledNotice
    }
  }

  const cleanup = () => {
    if (skipArmTimer !== undefined) window.clearTimeout(skipArmTimer)
    if (advanceTimer !== undefined) window.clearTimeout(advanceTimer)
    if (enterTimer !== undefined) window.clearTimeout(enterTimer)
    skipArmTimer = undefined
    advanceTimer = undefined
    enterTimer = undefined
  }

  submitBtn.addEventListener('click', (event) => {
    event.stopPropagation()
    event.preventDefault()
    message.hidden = true
    delete message.dataset.disabledNotice
    disarmSkip()
    setSubmitting(true)
    const trimmedRemark = remark.trim()
    void Promise.resolve(deps.onSubmit(answers.map((answer) => ({ ...answer })), trimmedRemark || undefined))
      .catch(() => {
        showMessage(t('askUserFailed'))
        setSubmitting(false)
      })
  })

  skipBtn.addEventListener('click', (event) => {
    event.stopPropagation()
    event.preventDefault()
    message.hidden = true
    delete message.dataset.disabledNotice
    if (!skipArmed) {
      skipArmed = true
      skipBtn.textContent = t('askUserSkipConfirm')
      skipArmTimer = window.setTimeout(disarmSkip, 5000)
      return
    }
    disarmSkip()
    setSubmitting(true)
    void Promise.resolve(deps.onSkip()).catch(() => {
      showMessage(t('askUserFailed'))
      setSubmitting(false)
    })
  })

  if (disabled) {
    skipBtn.disabled = true
    if (disabledReason) showMessage(disabledReason, true)
    else if (!disabledReason) showMessage(t('askUserUnavailable'), true)
  }
  setSubmitting(false)
  renderStep()

  const messageList = panel.querySelector('.qf-message-list')
  if (messageList) messageList.append(card)
  else panel.querySelector('.qf-chat-panel')?.append(card)
  cardControllers.set(card, { applyComposerText, updateDisabled, cleanup })
  card.scrollIntoView({ behavior: 'smooth', block: 'end' })
}

/**
 * Route composer text into the mounted ask card instead of the agent's steering
 * queue. Returns false when there is no card (or it cannot take the text), so
 * the caller keeps its normal behaviour.
 */
export function submitAskTextToPendingAsk(panel: HTMLElement, text: string): boolean {
  const card = panel.querySelector<HTMLElement>(ASK_CARD_SELECTOR)
  const controller = card ? cardControllers.get(card) : undefined
  return controller ? controller.applyComposerText(text) : false
}

export function removeAskUserCard(panel: HTMLElement) {
  panel.querySelectorAll<HTMLElement>(ASK_CARD_SELECTOR).forEach((element) => {
    cardControllers.get(element)?.cleanup()
    element.remove()
  })
}
