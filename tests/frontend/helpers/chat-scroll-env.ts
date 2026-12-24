import { vi } from 'vitest'

export function createEnv() {
  const listeners = new Map<string, EventListener>()
  const panelListeners = new Map<string, EventListener>()
  const scrollContainer = {
    scrollTop: 120,
    scrollHeight: 1000,
    clientHeight: 100,
    addEventListener: vi.fn((type: string, listener: EventListener) => listeners.set(type, listener)),
    removeEventListener: vi.fn(),
    querySelector: vi.fn(() => null),
  }
  const setAutoScroll = vi.fn()
  const panel = {
    querySelector: vi.fn((selector: string) => {
      if (selector === '.qf-scroll-container') return scrollContainer
      return null
    }),
    addEventListener: vi.fn((type: string, listener: EventListener) => panelListeners.set(type, listener)),
    removeEventListener: vi.fn((type: string) => panelListeners.delete(type)),
  } as unknown as HTMLElement

  return {
    panel,
    scrollContainer,
    setAutoScroll,
    dispatch(type: string, event: Partial<Event> = {}) {
      listeners.get(type)?.(event as Event)
    },
    dispatchPanel(type: string, event: Partial<Event> = {}) {
      panelListeners.get(type)?.(event as Event)
    },
    panelListenerCount(type: string) {
      return panelListeners.has(type)
    },
  }
}
