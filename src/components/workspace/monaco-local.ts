import { loader } from '@monaco-editor/react'
import type { Environment } from 'monaco-editor'
import { ensureBasicLanguage } from './monaco-basic-languages'

type MonacoApi = typeof import('monaco-editor/esm/vs/editor/editor.api')

export const QUICKFORGE_MONACO_LIGHT_THEME = 'quickforge-light'
export const QUICKFORGE_MONACO_DARK_THEME = 'quickforge-dark'

let localMonacoPromise: Promise<void> | undefined
let localMonacoModule: MonacoApi | undefined
let localMonacoReady = false
let jsonLanguageRegistered = false

/** 同步检查本地 Monaco 是否已完成初始化，避免切换文件重新挂载时闪白一帧。 */
export function isLocalMonacoReady(): boolean {
  return localMonacoReady
}

/** 生成带项目命名空间且对特殊字符安全编码的 Monaco model URI，同时用作 viewState 缓存键。 */
export function buildCodeViewerModelUri(projectId: string | undefined, filePath: string): string {
  const encodedProject = encodeURIComponent(projectId ?? '')
  const encodedPath = filePath
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
  return `inmemory://quickforge/${encodedProject}/${encodedPath}`
}

function cssColorToHex(value: string, fallback: string): string {
  const trimmed = value.trim()
  if (!trimmed) return fallback
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed
  if (typeof document === 'undefined') return fallback
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const ctx = canvas.getContext('2d')
    if (!ctx) return fallback
    ctx.fillStyle = trimmed
    const resolved = ctx.fillStyle
    if (/^#[0-9a-f]{6}$/i.test(resolved)) return resolved
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
    return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
  } catch {
    return fallback
  }
}

function readTokenHex(token: string, fallback: string): string {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return fallback
  const value = getComputedStyle(document.documentElement).getPropertyValue(token)
  return cssColorToHex(value, fallback)
}

/** 根据当前应用主题 token 注册与 QuickForge 背景融合的 Monaco 亮/暗主题。 */
export function syncQuickForgeMonacoTheme(mode: 'light' | 'dark'): string {
  const themeName = mode === 'dark' ? QUICKFORGE_MONACO_DARK_THEME : QUICKFORGE_MONACO_LIGHT_THEME
  if (!localMonacoModule) return mode === 'dark' ? 'vs-dark' : 'vs'
  const background = readTokenHex('--background', mode === 'dark' ? '#17171a' : '#ffffff')
  const lineHighlight = readTokenHex('--muted', mode === 'dark' ? '#232329' : '#f5f5f5')
  const lineNumber = readTokenHex('--muted-foreground', mode === 'dark' ? '#71717a' : '#8c8c8c')
  const activeLineNumber = readTokenHex('--foreground', mode === 'dark' ? '#e4e4e7' : '#262626')
  const border = readTokenHex('--border', mode === 'dark' ? '#2e2e36' : '#e5e7eb')

  localMonacoModule.editor.defineTheme(themeName, {
    base: mode === 'dark' ? 'vs-dark' : 'vs',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': background,
      'editor.lineHighlightBackground': lineHighlight,
      'editorLineNumber.foreground': lineNumber,
      'editorLineNumber.activeForeground': activeLineNumber,
      'editorGutter.background': background,
      'editorWidget.background': background,
      'editorWidget.border': border,
      'editorIndentGuide.background1': border,
    },
  })
  return themeName
}

function registerJsonMonarchLanguage(monacoModule: MonacoApi) {
  if (jsonLanguageRegistered) return
  monacoModule.languages.register({
    id: 'json',
    extensions: ['.json', '.jsonc', '.json5'],
    aliases: ['JSON', 'json'],
    mimetypes: ['application/json'],
  })
  monacoModule.languages.setMonarchTokensProvider('json', {
    tokenizer: {
      root: [
        [/[ \t\r\n]+/, 'white'],
        [/\/\/.*$/, 'comment'],
        [/\/\*/, 'comment', '@comment'],
        [/"([^"\\]|\\.)*"(?=\s*:)/, 'type.identifier'],
        [/"([^"\\]|\\.)*"/, 'string'],
        [/-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/, 'number'],
        [/\b(?:true|false|null)\b/, 'keyword'],
        [/[{}[\],:]/, 'delimiter'],
      ],
      comment: [
        [/[^/*]+/, 'comment'],
        [/\*\//, 'comment', '@pop'],
        [/[/*]/, 'comment'],
      ],
    },
  })
  jsonLanguageRegistered = true
}

/**
 * 按需加载本地打包的 monaco-editor（editor 核心 + editor worker + 轻量 JSON Monarch 高亮），
 * 并通过 @monaco-editor/react 的 `loader.config` 注册本地实例，替代默认 CDN 加载。
 */
export function ensureLocalMonaco(): Promise<void> {
  if (!localMonacoPromise) {
    const pending = initializeLocalMonaco().catch((error) => {
      if (localMonacoPromise === pending) {
        localMonacoPromise = undefined
      }
      throw error
    })
    localMonacoPromise = pending
  }
  return localMonacoPromise
}

/** 按需加载目标语言高亮（Monaco 初始化完成后再懒加载具体语言贡献）。 */
export async function ensureMonacoLanguage(language: string): Promise<void> {
  await ensureLocalMonaco()
  if (!language || language === 'plaintext' || language === 'text' || language === 'json') return
  await ensureBasicLanguage(language)
}

async function initializeLocalMonaco(): Promise<void> {
  const [monacoModule, editorFeatures, EditorWorker] = await Promise.all([
    import('monaco-editor/esm/vs/editor/editor.api'),
    import('monaco-editor/esm/vs/editor/editor.all'),
    import('monaco-editor/esm/vs/editor/editor.worker?worker'),
  ])
  void editorFeatures

  const monacoScope = self as unknown as { MonacoEnvironment?: Environment }
  monacoScope.MonacoEnvironment = {
    getWorker() {
      return new EditorWorker.default()
    },
  }

  registerJsonMonarchLanguage(monacoModule)
  localMonacoModule = monacoModule
  loader.config({ monaco: monacoModule })
  localMonacoReady = true
}
