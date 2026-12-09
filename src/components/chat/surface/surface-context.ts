import { createContext, useContext } from 'react'

export const CommandActionsEnabledContext = createContext(false)

/** Read whether terminal command actions are enabled for the enclosing surface. */
export function useCommandActionsEnabled(): boolean {
  return useContext(CommandActionsEnabledContext)
}

export const AssistantStreamingContext = createContext(false)

/** Read whether the enclosing surface is still streaming this message. */
export function useAssistantStreaming(): boolean {
  return useContext(AssistantStreamingContext)
}

export type OpenLocalFilePath = (path: string) => void

export const LocalFilePathHandlerContext = createContext<OpenLocalFilePath | null>(null)

/** Read the local-file-path opener for the enclosing surface. */
export function useLocalFilePathHandler(): OpenLocalFilePath | null {
  return useContext(LocalFilePathHandlerContext)
}
