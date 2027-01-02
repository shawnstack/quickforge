import { describe, expect, it } from 'vitest'
import {
  normalizePersistedPanelTabs,
  serializePanelTabs,
  type WorkspacePanelTab,
} from '../../src/components/workspace/workspace-inspector-tabs'
import {
  QUICKFORGE_CHAT_CAPABILITIES,
  SIDE_CHAT_UI_CAPABILITIES,
} from '../../src/lib/chat-capabilities'

const allDisabledCapabilities = Object.fromEntries(
  Object.keys(QUICKFORGE_CHAT_CAPABILITIES).map((key) => [key, false]),
)

describe('Workspace side chat tab', () => {
  it('is a single-instance tab persisted per session and deduplicated on restore', () => {
    const tabs: WorkspacePanelTab[] = [
      { id: 'files-1', kind: 'files' },
      { id: 'side-chat-2', kind: 'side-chat' },
    ]
    expect(serializePanelTabs(tabs, 'side-chat-2')).toEqual({
      tabs: [
        { id: 'files-1', kind: 'files' },
        { id: 'side-chat-2', kind: 'side-chat' },
      ],
      activePanelTabId: 'side-chat-2',
      readerNavigationVisible: true,
    })
    expect(normalizePersistedPanelTabs([
      { id: 'side-chat-1', kind: 'side-chat' },
      { id: 'side-chat-2', kind: 'side-chat' },
    ])).toEqual([{ id: 'side-chat-1', kind: 'side-chat' }])
  })

  it('uses all-false executable capabilities while keeping QuickForge unchanged', () => {
    expect(SIDE_CHAT_UI_CAPABILITIES).toEqual(allDisabledCapabilities)
    expect(QUICKFORGE_CHAT_CAPABILITIES).toMatchObject({
      modelSelection: true,
      planMode: true,
      accessMode: true,
      commands: true,
      capabilitySuggestions: true,
      rollback: true,
      retry: true,
      forkFromMessage: true,
      attachments: true,
    })
  })
})
