import { useSyncExternalStore } from 'react'
import type { AppStorage } from '@/storage'

const TOOL_DISPLAY_SETTINGS_KEY = 'tool-display-settings'

export type ToolDisplayMode = 'compact' | 'detailed'

export type ToolDisplaySettings = {
  toolDisplayMode: ToolDisplayMode
  showContextUsage: boolean
  /** 对话轨迹入口开关：只控制顶栏「对话 / 轨迹」切换器显隐，不影响轨迹数据记录。 */
  showConversationTrace: boolean
}

export const DEFAULT_TOOL_DISPLAY_SETTINGS: ToolDisplaySettings = {
  toolDisplayMode: 'compact',
  showContextUsage: false,
  showConversationTrace: false,
}

let cachedToolDisplaySettings: ToolDisplaySettings = { ...DEFAULT_TOOL_DISPLAY_SETTINGS }

type ToolDisplaySettingsListener = () => void
const toolDisplaySettingsListeners = new Set<ToolDisplaySettingsListener>()

/**
 * 订阅缓存变化。缓存是模块级变量、没有 React 状态，消费方渲染时同步读
 * getCachedToolDisplaySettings() 拿不到「改了设置」这次更新；需要即时生效的
 * 消费方（如顶栏轨迹入口）走 useSyncExternalStore 订阅这里。
 */
export function subscribeToolDisplaySettings(listener: ToolDisplaySettingsListener): () => void {
  toolDisplaySettingsListeners.add(listener)
  return () => {
    toolDisplaySettingsListeners.delete(listener)
  }
}

/** React 侧响应式读取：缓存被 load / 预应用 / save 更新时同步重渲染。 */
export function useToolDisplaySettings(): ToolDisplaySettings {
  return useSyncExternalStore(subscribeToolDisplaySettings, getCachedToolDisplaySettings, getCachedToolDisplaySettings)
}

/**
 * 归一化恒重建完整对象：legacy / 已移除字段（showToolDetails / expandToolsByDefault /
 * expandToolDetailsByDefault / expandProcessStageByDefault）当作未知字段丢弃。
 *
 * `expandProcessStageByDefault` 已从设置项固化为渲染常量（内层 stage 恒默认展开，见
 * `panel-decoration/process-folding.ts`）；老用户存过的 `false` 按未知字段丢弃后不再生效。
 */
function normalizeToolDisplaySettings(value: unknown): ToolDisplaySettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_TOOL_DISPLAY_SETTINGS }
  const settings = value as Partial<ToolDisplaySettings>
  return {
    toolDisplayMode: settings.toolDisplayMode === 'detailed' ? 'detailed' : 'compact',
    showContextUsage: settings.showContextUsage === true,
    showConversationTrace: settings.showConversationTrace === true,
  }
}

export function getCachedToolDisplaySettings(): ToolDisplaySettings {
  return cachedToolDisplaySettings
}

function writeCache(settings: ToolDisplaySettings): ToolDisplaySettings {
  cachedToolDisplaySettings = settings
  for (const listener of toolDisplaySettingsListeners) listener()
  return settings
}

export async function loadToolDisplaySettings(storage: AppStorage): Promise<ToolDisplaySettings> {
  const settings = normalizeToolDisplaySettings(await storage.settings.get<unknown>(TOOL_DISPLAY_SETTINGS_KEY))
  return writeCache(settings)
}

/**
 * 预应用启动快照中的工具展示设置（stale-while-revalidate）：规范化后仅写
 * module 级缓存，不读库不写库；服务器校准仍由 loadToolDisplaySettings 完成。
 */
export function applyToolDisplaySettingsValue(value: unknown): ToolDisplaySettings {
  return writeCache(normalizeToolDisplaySettings(value))
}

/** 保存入口接受未归一化/不完整输入（缺省与非布尔字段由 normalize 回默认），归一化结果总是完整形状。 */
export async function saveToolDisplaySettings(storage: AppStorage, settings: Partial<ToolDisplaySettings>): Promise<void> {
  const normalized = normalizeToolDisplaySettings(settings)
  await storage.settings.set(TOOL_DISPLAY_SETTINGS_KEY, normalized)
  writeCache(normalized)
}
