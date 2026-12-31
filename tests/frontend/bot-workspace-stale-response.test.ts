// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BotSummary } from '@/components/bots/bots-data'
import * as botsData from '@/components/bots/bots-data'
import { useBotWorkspace } from '@/hooks/useBotWorkspace'
import { switchActiveLanHost } from '@/lib/lan-host-context'
import { useUIStore } from '@/stores/ui-store'

function makeBot(overrides: Partial<BotSummary> = {}): BotSummary {
  return {
    id: 'bot-a',
    name: '小助手A',
    workspacePath: '/bots/bot-a',
    memoryFile: '/bots/bot-a/MEMORY.md',
    projectId: 'proj-a',
    sessionId: 'bot-a-1111',
    thinkingLevel: 'xhigh',
    accessMode: 'full-access',
    heartbeat: {
      enabled: false,
      alwaysWake: false,
      intervalMinutes: 15,
      nextRunAt: null,
      lastWakeAt: '2026-12-15T06:00:00.000Z',
      lastSessionId: 'bot-a-1111',
      lastIdleReason: 'idle',
      lastError: null,
      consecutiveFailures: 0,
    },
    mascot: {
      shape: 'mochi',
      topper: 'ahoge',
      catAccessory: 'classic',
      deskbotAccessory: 'antenna',
      body: '#0B0B0C',
      eye: '#FFFFFF',
      animated: true,
      showOnComposer: true,
    },
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-15T06:00:00.000Z',
    ...overrides,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise })
  return { promise, resolve }
}

async function flush() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve()
}

const botA = makeBot({ id: 'bot-a', name: 'A号' })
const botB = makeBot({ id: 'bot-b', name: 'B号', sessionId: 'bot-b-2222' })
const botC = makeBot({ id: 'bot-c', name: 'C号', sessionId: 'bot-c-3333' })
const emptyCompleted = new Set<string>()

describe('useBotWorkspace 刷新响应时序', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('先发后到的旧 refresh 响应不覆盖新列表', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const prevBotMode = useUIStore.getState().botMode
    useUIStore.setState({ botMode: true })

    let snapshot: ReturnType<typeof useBotWorkspace> | null = null
    function Harness() {
      snapshot = useBotWorkspace({
        needsModelSetup: false,
        currentSessionId: undefined,
        agent: null,
        completedSessionIds: emptyCompleted,
        startNewDefaultSession: () => {},
      })
      return null
    }

    const stale = deferred<BotSummary[]>()
    const fresh = deferred<BotSummary[]>()
    const fetchBotsSpy = vi.spyOn(botsData, 'fetchBots')
      .mockImplementationOnce(() => stale.promise)
      .mockImplementationOnce(() => fresh.promise)
    vi.spyOn(botsData, 'wakeBot').mockResolvedValue({ woke: true, reason: '' })
    const botIds = () => (snapshot?.botShell.bots ?? []).map((bot) => bot.id)

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    try {
      await act(async () => { root.render(createElement(Harness)) })
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
      expect(fetchBotsSpy).toHaveBeenCalledTimes(1)

      await act(async () => {
        void snapshot?.botShell.onWake(botA)
        await flush()
      })
      expect(fetchBotsSpy).toHaveBeenCalledTimes(2)

      await act(async () => {
        fresh.resolve([botA, botB])
        await flush()
      })
      expect(botIds()).toEqual(['bot-a', 'bot-b'])

      await act(async () => {
        stale.resolve([botA])
        await flush()
      })
      expect(botIds()).toEqual(['bot-a', 'bot-b'])
    } finally {
      await act(async () => root.unmount())
      useUIStore.setState({ botMode: prevBotMode })
    }
  })

  it('本地新建 bot 后在途的旧 refresh 响应不回灌', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const prevBotMode = useUIStore.getState().botMode
    useUIStore.setState({ botMode: true })

    let snapshot: ReturnType<typeof useBotWorkspace> | null = null
    function Harness() {
      snapshot = useBotWorkspace({
        needsModelSetup: false,
        currentSessionId: undefined,
        agent: null,
        completedSessionIds: emptyCompleted,
        startNewDefaultSession: () => {},
      })
      return null
    }

    const stale = deferred<BotSummary[]>()
    const fetchBotsSpy = vi.spyOn(botsData, 'fetchBots').mockImplementationOnce(() => stale.promise)
    vi.spyOn(botsData, 'createBot').mockResolvedValue(botC)
    vi.spyOn(botsData, 'ensureBotSessionOpen').mockResolvedValue('bot-c-3333')
    const botIds = () => (snapshot?.botShell.bots ?? []).map((bot) => bot.id)

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    try {
      await act(async () => { root.render(createElement(Harness)) })
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
      expect(fetchBotsSpy).toHaveBeenCalledTimes(1)

      await act(async () => {
        await snapshot?.handleCreateBot('C号')
        await flush()
      })
      expect(botIds()).toEqual(['bot-c'])

      await act(async () => {
        stale.resolve([botA, botB])
        await flush()
      })
      expect(botIds()).toEqual(['bot-c'])
      expect(fetchBotsSpy).toHaveBeenCalledTimes(1)
    } finally {
      await act(async () => root.unmount())
      useUIStore.setState({ botMode: prevBotMode })
    }
  })

  it('非 botMode 常驻加载并在切换局域网主机时丢弃旧主机慢响应', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const prevBotMode = useUIStore.getState().botMode
    useUIStore.setState({ botMode: false })
    switchActiveLanHost(null)

    let snapshot: ReturnType<typeof useBotWorkspace> | null = null
    function Harness() {
      snapshot = useBotWorkspace({
        needsModelSetup: false,
        currentSessionId: undefined,
        agent: null,
        completedSessionIds: emptyCompleted,
        startNewDefaultSession: () => {},
      })
      return null
    }

    const hostAStale = deferred<BotSummary[]>()
    const hostBFresh = deferred<BotSummary[]>()
    const fetchBotsSpy = vi.spyOn(botsData, 'fetchBots')
      .mockImplementationOnce(() => hostAStale.promise)
      .mockImplementationOnce(() => hostBFresh.promise)
    const botIds = () => (snapshot?.botShell.bots ?? []).map((bot) => bot.id)

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    try {
      await act(async () => { root.render(createElement(Harness)) })
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
      expect(fetchBotsSpy).toHaveBeenCalledTimes(1)

      await act(async () => {
        switchActiveLanHost({
          id: 'peer-mac',
          peerInstanceId: 'inst-mac',
          name: 'MacBook',
          baseUrl: 'http://192.168.1.8:4800',
        })
        await new Promise((resolve) => setTimeout(resolve, 10))
      })
      expect(fetchBotsSpy).toHaveBeenCalledTimes(2)
      expect(botIds()).toEqual([])

      await act(async () => {
        hostBFresh.resolve([botC])
        await flush()
      })
      expect(botIds()).toEqual(['bot-c'])

      await act(async () => {
        hostAStale.resolve([botA, botB])
        await flush()
      })
      expect(botIds()).toEqual(['bot-c'])
    } finally {
      await act(async () => root.unmount())
      switchActiveLanHost(null)
      useUIStore.setState({ botMode: prevBotMode })
    }
  })
})
