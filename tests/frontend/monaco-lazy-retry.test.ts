import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockState = vi.hoisted(() => ({
  failCoreOnce: true,
  failLangOnce: true,
  coreCalls: 0,
  langCalls: 0,
  loaderConfig: vi.fn(),
  defineTheme: vi.fn(),
  register: vi.fn(),
  setMonarchTokensProvider: vi.fn(),
}))

vi.mock('@monaco-editor/react', () => ({
  loader: {
    config: mockState.loaderConfig,
  },
}))

vi.mock('monaco-editor/esm/vs/editor/editor.api', async () => {
  mockState.coreCalls += 1
  if (mockState.failCoreOnce) {
    mockState.failCoreOnce = false
    return Promise.reject(new Error('simulated transient monaco core import failure'))
  }
  return {
    editor: {
      defineTheme: mockState.defineTheme,
    },
    languages: {
      register: mockState.register,
      setMonarchTokensProvider: mockState.setMonarchTokensProvider,
    },
  }
})

vi.mock('monaco-editor/esm/vs/editor/editor.all', () => ({}))

vi.mock('monaco-editor/esm/vs/editor/editor.worker?worker', () => ({
  default: class FakeEditorWorker {},
}))

vi.mock('monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution.js', async () => {
  mockState.langCalls += 1
  if (mockState.failLangOnce) {
    mockState.failLangOnce = false
    return Promise.reject(new Error('simulated transient language import failure'))
  }
  return {}
})

describe('monaco lazy loaders retry after transient failure', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal('self', globalThis)
    mockState.failCoreOnce = true
    mockState.failLangOnce = true
    mockState.coreCalls = 0
    mockState.langCalls = 0
    mockState.loaderConfig.mockReset()
    mockState.defineTheme.mockReset()
    mockState.register.mockReset()
    mockState.setMonarchTokensProvider.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('evicts failed localMonacoPromise so a subsequent ensureLocalMonaco call succeeds', async () => {
    const monacoLocal = await import('../../src/components/workspace/monaco-local')

    await expect(monacoLocal.ensureLocalMonaco()).rejects.toThrow()
    expect(monacoLocal.isLocalMonacoReady()).toBe(false)
    expect(mockState.coreCalls).toBe(1)

    await expect(monacoLocal.ensureLocalMonaco()).resolves.toBeUndefined()
    expect(monacoLocal.isLocalMonacoReady()).toBe(true)
    expect(mockState.coreCalls).toBe(2)
    expect(mockState.loaderConfig).toHaveBeenCalledTimes(1)
  })

  it('evicts failed language promise so a subsequent ensureBasicLanguage call succeeds', async () => {
    const basicLanguages = await import('../../src/components/workspace/monaco-basic-languages')

    await expect(basicLanguages.ensureBasicLanguage('typescript')).rejects.toThrow()
    expect(mockState.langCalls).toBe(1)

    await expect(basicLanguages.ensureBasicLanguage('typescript')).resolves.toBeUndefined()
    expect(mockState.langCalls).toBe(2)
  })
})
