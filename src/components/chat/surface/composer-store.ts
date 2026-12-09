import { useSyncExternalStore } from 'react'

import type { PastedPathRange } from '@/lib/pasted-path-ranges'
import type { Attachment } from './ChatTypes'

export type ComposerStore = {
  getText(): string
  /** Replace the text. No-op when unchanged (keeps the snapshot identity). */
  setText(text: string, pastedPaths?: PastedPathRange[]): void
  getPastedFilePaths(): PastedPathRange[]
  subscribeText(listener: () => void): () => void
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
  let pastedPaths: PastedPathRange[] = []
  let attachments: Attachment[] = init.attachments ? [...init.attachments] : []
  const textListeners = new Set<() => void>()
  const attachmentListeners = new Set<() => void>()

  const notify = (listeners: Set<() => void>) => {
    for (const listener of [...listeners]) listener()
  }

  return {
    getText: () => text,
    getPastedFilePaths: () => pastedPaths,
    setText(next: string, ranges?: PastedPathRange[]) {
      const value = String(next ?? '')
      if (ranges || value !== text) pastedPaths = ranges ?? []
      if (value === text) return
      text = value
      notify(textListeners)
    },
    subscribeText(listener) {
      textListeners.add(listener)
      return () => { textListeners.delete(listener) }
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

/** Subscribe to the attachment slice only (never re-renders on typing). */
export function useComposerAttachments(store: ComposerStore): Attachment[] {
  return useSyncExternalStore(store.subscribeAttachments, store.getAttachments, store.getAttachments)
}
