export type InlineCardSubmissionField = {
  name: string
  label: string
  value: string
}

export type InlineCardSubmissionDetails = {
  version: 1
  cardId: string
  cardTitle?: string
  kind: 'choice' | 'button'
  actionLabel: string
  actionName?: string
  itemTitle?: string
  fields: InlineCardSubmissionField[]
  note?: string
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function normalizeFields(raw: unknown): InlineCardSubmissionField[] {
  if (!Array.isArray(raw)) return []
  const fields: InlineCardSubmissionField[] = []
  for (const entry of raw) {
    if (!isPlainRecord(entry)) continue
    const name = typeof entry.name === 'string' ? entry.name.trim() : ''
    const label = typeof entry.label === 'string' ? entry.label.trim() : ''
    const value = typeof entry.value === 'string' ? entry.value.trim() : ''
    if (!label || !value) continue
    fields.push({ name: name || label, label, value })
    if (fields.length >= 24) break
  }
  return fields
}

/** Extracts validated inline-card submission receipt metadata from a user message's `details`. */
export function inlineCardSubmissionFromDetails(details: unknown): InlineCardSubmissionDetails | null {
  if (!isPlainRecord(details)) return null
  const raw = details.inlineCardSubmission
  if (!isPlainRecord(raw)) return null
  const actionLabel = typeof raw.actionLabel === 'string' ? raw.actionLabel.trim() : ''
  if (!actionLabel) return null
  const kind = raw.kind === 'choice' ? 'choice' : 'button'
  const cardId = typeof raw.cardId === 'string' ? raw.cardId.trim() : ''
  const cardTitle = typeof raw.cardTitle === 'string' && raw.cardTitle.trim() ? raw.cardTitle.trim() : undefined
  const actionName = typeof raw.actionName === 'string' && raw.actionName.trim() ? raw.actionName.trim() : undefined
  const itemTitle = typeof raw.itemTitle === 'string' && raw.itemTitle.trim() ? raw.itemTitle.trim() : undefined
  const note = typeof raw.note === 'string' && raw.note.trim() ? raw.note.trim() : undefined
  return {
    version: 1,
    cardId,
    ...(cardTitle ? { cardTitle } : {}),
    kind,
    actionLabel,
    ...(actionName ? { actionName } : {}),
    ...(itemTitle ? { itemTitle } : {}),
    fields: normalizeFields(raw.fields),
    ...(note ? { note } : {}),
  }
}
