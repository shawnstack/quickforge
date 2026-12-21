import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { harness, nodes } from './settings-react-harness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...(await import('./settings-react-harness')).hooks }))
const storageGet = vi.fn<(key: string) => Promise<unknown>>(async () => null)
const storageSet = vi.fn<(key: string, value: unknown) => Promise<void>>(async () => undefined)
vi.mock('@/storage', () => ({ getAppStorage: () => ({ settings: { get: storageGet, set: storageSet } }) }))
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('@/components/ui/info-tip', () => ({ InfoTip: () => null }))
import { CHAT_CONTENT_WIDTH_MAX_WIDTH } from '../../src/lib/appearance-settings'
import { AppearanceSettingsTab, FontSizeSlider } from '../../src/components/settings/tabs/AppearanceSettingsTab'

const classes = new Set<string>()
const attrs = new Map<string, string>()
const properties = new Map<string, string>()
const style = {
  fontSize: '',
  setProperty: (key: string, value: string) => properties.set(key, value),
  getPropertyValue: (key: string) => properties.get(key) ?? '',
}
let cleanups: Array<(() => void) | void> = []

function render() {
  harness.begin()
  return nodes(AppearanceSettingsTab())
}

async function mount() {
  render()
  cleanups = harness.effects.map((effect) => effect())
  await vi.waitFor(() => expect(render().filter((node) => node.type === FontSizeSlider)).toHaveLength(2))
}

function findButtonByText(text: string) {
  return render().find((node) => {
    if (node.type !== 'button') return false
    const children = Array.isArray(node.props.children) ? node.props.children : [node.props.children]
    return children.some((child) => child === text || (child && typeof child === 'object' && JSON.stringify(child).includes(text)))
  })
}

beforeEach(() => {
  harness.reset()
  vi.clearAllMocks()
  cleanups = []
  storageGet.mockReset()
  storageGet.mockResolvedValue(null)
  storageSet.mockReset()
  storageSet.mockResolvedValue(undefined)
  classes.clear()
  attrs.clear()
  properties.clear()
  style.fontSize = ''
  vi.stubGlobal('document', {
    documentElement: {
      classList: {
        toggle: (name: string, force?: boolean) => {
          if (force) classes.add(name)
          else classes.delete(name)
        },
        contains: (name: string) => classes.has(name),
      },
      style,
      setAttribute: (key: string, value: string) => { attrs.set(key, value) },
      getAttribute: (key: string) => attrs.get(key) ?? null,
    },
    querySelector: () => null,
  })
  vi.stubGlobal('window', new EventTarget())
})

afterEach(() => {
  cleanups.forEach((cleanup) => cleanup?.())
  cleanups = []
  vi.unstubAllGlobals()
})

describe('React appearance settings font size sliders', () => {
  it.each([[0, 16, { interfaceFontSizePx: 16, messageFontSizePx: 13 }], [1, 17, { interfaceFontSizePx: 13, messageFontSizePx: 17 }]] as const)(
    'slider %s keeps input local then applies CSS before persistence finishes', async (index, value, expected) => {
      await mount()
      storageSet.mockClear()
      const slider = () => render().filter((node) => node.type === FontSizeSlider)[index]
      slider().props.onInput(String(value))
      expect(slider().props.value).toBe(value)
      expect(storageSet).not.toHaveBeenCalled()
      expect(style.fontSize).toBe('')
      let finish!: () => void
      storageSet.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve }))
      slider().props.onCommit(String(value))
      expect(storageSet).toHaveBeenCalledWith('font-size-settings', expected)
      expect(style.fontSize).toBe(`${expected.interfaceFontSizePx}px`)
      expect(properties.get('--quickforge-message-font-size')).toBe(`${expected.messageFontSizePx}px`)
      finish()
    },
  )

  it('attaches a native change listener, not a continuous React onChange save', () => {
    const input = Object.assign(new EventTarget(), { value: '18' })
    const onInput = vi.fn(); const onCommit = vi.fn()
    harness.begin()
    const tree = FontSizeSlider({ value: 13, onInput, onCommit })
    harness.refs[0].current = input
    const sliderCleanups = harness.effects.map((effect) => effect())
    tree.props.onInput({ currentTarget: { value: '18' } })
    expect(onInput).toHaveBeenCalledWith('18')
    expect(onCommit).not.toHaveBeenCalled()
    input.dispatchEvent(new Event('change'))
    expect(onCommit).toHaveBeenCalledWith('18')
    expect(onCommit).toHaveBeenCalledOnce()
    sliderCleanups.forEach((cleanup) => cleanup?.())
    input.dispatchEvent(new Event('change'))
    expect(onCommit).toHaveBeenCalledOnce()
  })
})

describe('React appearance settings content width control', () => {
  it('defaults to wide without writing preferences and still lets users save standard', async () => {
    await mount()
    expect(findButtonByText('contentWidthWide')?.props['aria-pressed']).toBe('true')
    expect(storageSet.mock.calls.map(([key]) => key)).not.toContain('appearance-settings')
    findButtonByText('contentWidthStandard')?.props.onClick()
    expect(properties.get('--quickforge-chat-content-max-width')).toBe('56rem')
    expect(storageSet).toHaveBeenCalledWith('appearance-settings', { theme: 'light', contentWidth: 'standard' })
  })

  it('switches chat content width immediately, updates preview, and preserves theme on save', async () => {
    storageGet.mockImplementation(async (key: string) => (
      key === 'appearance-settings' ? { theme: 'dark', contentWidth: 'standard' } : null
    ))
    await mount()
    storageSet.mockClear()

    expect(findButtonByText('contentWidthStandard')?.props['aria-pressed']).toBe('true')
    expect(findButtonByText('contentWidthWide')?.props['aria-pressed']).toBe('false')

    findButtonByText('contentWidthWide')?.props.onClick()

    expect(properties.get('--quickforge-chat-content-max-width')).toBe(CHAT_CONTENT_WIDTH_MAX_WIDTH.wide)
    expect(attrs.get('data-chat-content-width')).toBe('wide')
    expect(findButtonByText('contentWidthWide')?.props['aria-pressed']).toBe('true')
    const previewThread = render().find((node) => node.props.className === 'quickforge-appearance-preview-thread')
    expect(previewThread?.props['data-content-width']).toBe('wide')
    await vi.waitFor(() => {
      expect(storageSet).toHaveBeenCalledWith('appearance-settings', { theme: 'dark', contentWidth: 'wide' })
    })
  })

  it('serializes rapid theme and content width clicks without losing either change', async () => {
    storageGet.mockImplementation(async (key: string) => (
      key === 'appearance-settings' ? { theme: 'light', contentWidth: 'standard' } : null
    ))
    await mount()
    storageSet.mockClear()

    let resolveFirstSave!: () => void
    storageSet
      .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveFirstSave = resolve }))
      .mockResolvedValueOnce(undefined)

    findButtonByText('darkTheme')?.props.onClick()
    findButtonByText('contentWidthWide')?.props.onClick()

    expect(storageSet).toHaveBeenCalledTimes(1)
    expect(storageSet).toHaveBeenNthCalledWith(1, 'appearance-settings', { theme: 'dark', contentWidth: 'standard' })
    expect(properties.get('--quickforge-chat-content-max-width')).toBe(CHAT_CONTENT_WIDTH_MAX_WIDTH.wide)
    expect(classes.has('dark')).toBe(true)

    resolveFirstSave()
    await vi.waitFor(() => {
      expect(storageSet).toHaveBeenCalledTimes(2)
    })
    expect(storageSet).toHaveBeenNthCalledWith(2, 'appearance-settings', { theme: 'dark', contentWidth: 'wide' })
    expect(findButtonByText('darkTheme')?.props['aria-pressed']).toBe('true')
    expect(findButtonByText('contentWidthWide')?.props['aria-pressed']).toBe('true')
  })

  it('rolls back DOM and selection when saving content width fails', async () => {
    storageGet.mockImplementation(async (key: string) => (
      key === 'appearance-settings' ? { theme: 'light', contentWidth: 'standard' } : null
    ))
    await mount()
    storageSet.mockClear()
    storageSet.mockRejectedValueOnce(new Error('disk full'))

    findButtonByText('contentWidthWide')?.props.onClick()
    expect(attrs.get('data-chat-content-width')).toBe('wide')

    await vi.waitFor(() => {
      expect(attrs.get('data-chat-content-width')).toBe('standard')
    })
    expect(properties.get('--quickforge-chat-content-max-width')).toBe(CHAT_CONTENT_WIDTH_MAX_WIDTH.standard)
    expect(findButtonByText('contentWidthStandard')?.props['aria-pressed']).toBe('true')
    const errorNode = render().find((node) => node.props.className === 'quickforge-settings-error')
    expect(errorNode?.props.children).toBe('disk full')
  })
})
