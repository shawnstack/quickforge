import {
  cardElementChildren,
  CUSTOM_OPTION_VALUE,
  isCardField,
} from 'simple-intelligent-ui'

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function walkCardElements(elements, visitor) {
  if (!Array.isArray(elements)) return
  for (const element of elements) {
    if (!element || typeof element !== 'object') continue
    visitor(element)
    const children = cardElementChildren(element)
    if (Array.isArray(children) && children.length > 0) {
      walkCardElements(children, visitor)
    }
  }
}

/** Extracts plain string text from a CardText union value. */
export function extractCardText(value) {
  if (typeof value === 'string') return value.trim()
  if (value && typeof value === 'object') {
    if (typeof value.content === 'string') return value.content.trim()
    if (value.content && typeof value.content === 'object') {
      return extractCardText(value.content)
    }
  }
  return ''
}

function collectCardFieldDescriptors(card) {
  const descriptors = []
  const seen = new Set()
  walkCardElements(card?.body?.elements, (element) => {
    const name = typeof element.name === 'string' ? element.name.trim() : ''
    if (!name || seen.has(name)) return
    const isField = (
      isCardField(element)
      || element.tag === 'time_picker'
      || element.tag === 'datetime_picker'
    )
    if (!isField) return
    seen.add(name)
    const optionLabels = new Map()
    if (Array.isArray(element.options)) {
      for (const option of element.options) {
        if (!option || typeof option !== 'object') continue
        const optionValue = typeof option.value === 'string' ? option.value : ''
        const optionText = extractCardText(option.text)
        if (optionValue && optionText) {
          optionLabels.set(optionValue, optionText)
        }
      }
    }
    descriptors.push({
      name,
      label: extractCardText(element.label) || extractCardText(element.text) || name,
      tag: element.tag,
      unit: extractCardText(element.unit),
      allowCustom: element.allow_custom === true,
      optionLabels,
    })
  })
  return descriptors
}

function resolveCustomFieldText(descriptor, values) {
  if (!descriptor?.name || !isPlainObject(values)) return ''
  return String(values[`${descriptor.name}__custom`] ?? '').trim()
}

function formatFieldDisplayValue(descriptor, rawValue, values = null) {
  if (rawValue === undefined || rawValue === null) return ''
  if (typeof rawValue === 'boolean') return rawValue ? '是' : '否'
  if (Array.isArray(rawValue)) {
    const items = rawValue
      .map((entry) => {
        const text = String(entry ?? '').trim()
        if (!text) return ''
        if (text === CUSTOM_OPTION_VALUE) {
          return resolveCustomFieldText(descriptor, values)
        }
        return descriptor?.optionLabels?.get(text) || text
      })
      .filter(Boolean)
    return items.join('、')
  }
  const text = String(rawValue).trim()
  if (!text) return ''
  if (text === CUSTOM_OPTION_VALUE) {
    return resolveCustomFieldText(descriptor, values)
  }
  if (descriptor?.tag === 'rating') {
    return `${text}/5`
  }
  if (descriptor?.tag === 'slider' && descriptor.unit) {
    return `${text} ${descriptor.unit}`
  }
  return descriptor?.optionLabels?.get(text) || text
}

function normalizeSubmissionNote(note) {
  if (typeof note !== 'string') return ''
  const trimmed = note.trim()
  if (!trimmed) return ''
  return trimmed.length > 4000 ? trimmed.slice(0, 4000) : trimmed
}

function resolveActionDescriptor(record, explicitDescriptor = null) {
  if (explicitDescriptor) return explicitDescriptor
  const descriptors = Array.isArray(record?.actions) ? record.actions : []
  const actionId = record?.result?.actionId
  if (actionId) {
    const matched = descriptors.find((item) => item?.id === actionId)
    if (matched) return matched
  }
  return null
}

/** Builds structured submission metadata shared between the chat receipt UI and model reply text. */
export function buildCardSubmissionPayload(record, options = {}) {
  const descriptor = resolveActionDescriptor(record, options.descriptor || null)
  const kind = descriptor?.kind === 'choice' ? 'choice' : 'button'
  const cardTitle = extractCardText(record?.card?.header?.title)
  const values = isPlainObject(record?.result?.values)
    ? record.result.values
    : (isPlainObject(record?.values) ? record.values : {})

  const fieldDescriptors = collectCardFieldDescriptors(record?.card)
  const descriptorByName = new Map(fieldDescriptors.map((item) => [item.name, item]))

  let actionLabel = String(
    record?.result?.buttonText
    || descriptor?.label
    || record?.result?.actionName
    || '',
  ).trim()

  if (kind === 'choice' && descriptor?.fieldName) {
    const rawChoiceValue = values[descriptor.fieldName]
    const formattedChoice = formatFieldDisplayValue(descriptorByName.get(descriptor.fieldName), rawChoiceValue, values)
    if (descriptor.optionValue === CUSTOM_OPTION_VALUE && formattedChoice) {
      actionLabel = formattedChoice
    } else if (!actionLabel && formattedChoice) {
      actionLabel = formattedChoice
    }
  }

  const fields = []
  const visited = new Set()
  for (const fieldDescriptor of fieldDescriptors) {
    visited.add(fieldDescriptor.name)
    if (fieldDescriptor.allowCustom || values[fieldDescriptor.name] === CUSTOM_OPTION_VALUE) {
      visited.add(`${fieldDescriptor.name}__custom`)
    }
    if (!Object.prototype.hasOwnProperty.call(values, fieldDescriptor.name)) continue
    const displayValue = formatFieldDisplayValue(fieldDescriptor, values[fieldDescriptor.name], values)
    if (!displayValue) continue
    fields.push({
      name: fieldDescriptor.name,
      label: fieldDescriptor.label,
      value: displayValue,
    })
  }
  for (const [key, rawValue] of Object.entries(values)) {
    if (visited.has(key) || key.startsWith('__')) continue
    const displayValue = formatFieldDisplayValue(null, rawValue)
    if (!displayValue) continue
    fields.push({
      name: key,
      label: key,
      value: displayValue,
    })
  }

  const dedupedFields = kind === 'choice'
    && fields.length === 1
    && descriptor?.fieldName
    && fields[0].name === descriptor.fieldName
    ? []
    : fields

  const actionName = record?.result?.actionName || descriptor?.actionName || undefined
  const itemTitle = record?.result?.itemTitle || descriptor?.itemTitle || undefined
  const note = normalizeSubmissionNote(options.note)

  return {
    version: 1,
    cardId: String(record?.id || ''),
    ...(cardTitle ? { cardTitle } : {}),
    kind,
    actionLabel: actionLabel || '已提交',
    ...(actionName ? { actionName } : {}),
    ...(itemTitle ? { itemTitle } : {}),
    fields: dedupedFields,
    ...(note ? { note } : {}),
  }
}

/** Formats a submitted card record into a clean, compact user message that advances the conversation. */
export function formatCardSubmissionReply(record, options = {}) {
  const submission = options.submission || buildCardSubmissionPayload(record, options)
  const lines = []
  const headerPrefix = submission.kind === 'choice' ? '[卡片回答]' : '[卡片提交]'
  lines.push(submission.cardTitle ? `${headerPrefix} ${submission.cardTitle}` : headerPrefix)

  for (const field of submission.fields) {
    lines.push(`- ${field.label}：${field.value}`)
  }

  if (submission.kind === 'choice') {
    lines.push(`已选择：${submission.actionLabel}`)
  } else {
    const itemPrefix = submission.itemTitle ? `${submission.itemTitle} → ` : ''
    const actionSuffix = submission.actionName && submission.actionLabel !== submission.actionName
      ? ` (${submission.actionName})`
      : ''
    lines.push(`已点击操作：${itemPrefix}${submission.actionLabel}${actionSuffix}`)
  }

  if (submission.note) {
    lines.push(`补充说明：${submission.note}`)
  }

  return lines.join('\n')
}

/** Builds a persisted user message with structured inline-card receipt details attached. */
export function buildCardSubmissionUserMessage(record, options = {}) {
  const submission = buildCardSubmissionPayload(record, options)
  const content = formatCardSubmissionReply(record, { ...options, submission })
  return {
    submission,
    replyText: content,
    userMessage: {
      role: 'user',
      content,
      timestamp: Date.now(),
      details: {
        inlineCardSubmission: submission,
      },
    },
  }
}
