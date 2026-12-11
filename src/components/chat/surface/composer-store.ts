import { useSyncExternalStore } from 'react'

import type { PastedPathRange } from '@/lib/pasted-path-ranges'
import type { Attachment } from './ChatTypes'

export type ComposerStore = {
  getText(): string
  getHasText(): boolean
  /** Replace the text. No-op when unchanged (keeps the snapshot identity). */
  setText(text: string, pastedPaths?: PastedPathRange[]): void
  getPastedFilePaths(): PastedPathRange[]
  subscribeText(listener: () => void): () => void
  subscribeHasText(listener: () => void): () => void
  getAttachments(): Attachment[]
  /** Replace the attachment list. No-op when the same array is passed back. */
  setAttachments(attachments: Attachment[]): void
  subscribeAttachments(listener: () => void): () => void
}

export type ComposerStoreInit = {
  text?: string
  attachments?: Attachment[]
}

export function createComposerStore(init: ComposerStoreInit = {}): ComposerStore {
  let text = String(init.text ?? '')
  let hasText = text.trim().length > 0
  let pastedPaths: PastedPathRange[] = []
  let attachments: Attachment[] = init.attachments ? [...init.attachments] : []
  const textListeners = new Set<() => void>()
  const hasTextListeners = new Set<() => void>()
  const attachmentListeners = new Set<() => void>()

  const notify = (listeners: Set<() => void>) => {
    for (const listener of [...listeners]) listener()
  }

  return {
    getText: () => text,
    getHasText: () => hasText,
    getPastedFilePaths: () => pastedPaths,
    setText(next: string, ranges?: PastedPathRange[]) {
      const value = String(next ?? '')
      if (ranges || value !== text) pastedPaths = ranges ?? []
      if (value === text) return
      text = value
      const nextHasText = value.trim().length > 0
      notify(textListeners)
      if (nextHasText !== hasText) {
        hasText = nextHasText
        notify(hasTextListeners)
      }
    },
    subscribeText(listener) {
      textListeners.add(listener)
      return () => { textListeners.delete(listener) }
    },
    subscribeHasText(listener) {
      hasTextListeners.add(listener)
      return () => { hasTextListeners.delete(listener) }
    },
    getAttachments: () => attachments,
    setAttachments(next: Attachment[]) {
      if (next === attachments) return
      attachments = next
      notify(attachmentListeners)
    },
    subscribeAttachments(listener) {
      attachmentListeners.add(listener)
      return () => { attachmentListeners.delete(listener) }
    },
  }
}

/** Subscribe to the text slice only (re-renders on every keystroke by design). */
export function useComposerText(store: ComposerStore): string {
  return useSyncExternalStore(store.subscribeText, store.getText, store.getText)
}

/** Subscribe to whether trimmed text is non-empty (re-renders only on empty/non-empty transitions). */
export function useComposerHasText(store: ComposerStore): boolean {
  return useSyncExternalStore(store.subscribeHasText, store.getHasText, store.getHasText)
}

/** Subscribe to the attachment slice only (never re-renders on typing). */
export function useComposerAttachments(store: ComposerStore): Attachment[] {
  return useSyncExternalStore(store.subscribeAttachments, store.getAttachments, store.getAttachments)
}
