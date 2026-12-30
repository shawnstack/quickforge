export type ProjectedExportPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; data: string; name?: string; preview?: boolean }
  | { type: 'missing' | 'tool' | 'error'; name?: string }

export type ProjectedExportRow = {
  seq: number
  timestamp?: number | null
  role: 'skip' | 'compaction' | 'background' | 'user' | 'assistant' | 'toolResult'
  name?: string
  failed?: boolean
  parts?: ProjectedExportPart[]
}

export function projectExportMessage(
  message: unknown,
  seq: number,
  options?: { onInvalid?: () => void },
): ProjectedExportRow
