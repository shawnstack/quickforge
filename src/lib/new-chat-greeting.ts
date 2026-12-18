import type { AppTextKey } from '@/lib/i18n'

export type NewChatGreetingSlot =
  | 'earlyMorning'
  | 'morning'
  | 'noon'
  | 'afternoon'
  | 'evening'
  | 'lateNight'

export type NewChatGreetingOccasion = 'mondayMorning' | 'fridayWrap' | 'weekend'

export const NEW_CHAT_GREETING_KEYS: Record<NewChatGreetingSlot, readonly AppTextKey[]> = {
  earlyMorning: [
    'newChatGreetingEarlyMorning1',
    'newChatGreetingEarlyMorning2',
    'newChatGreetingEarlyMorning3',
    'newChatGreetingEarlyMorning4',
  ],
  morning: [
    'newChatGreetingMorning1',
    'newChatGreetingMorning2',
    'newChatGreetingMorning3',
    'newChatGreetingMorning4',
    'newChatGreetingMorning5',
  ],
  noon: [
    'newChatGreetingNoon1',
    'newChatGreetingNoon2',
    'newChatGreetingNoon3',
    'newChatGreetingNoon4',
  ],
  afternoon: [
    'newChatGreetingAfternoon1',
    'newChatGreetingAfternoon2',
    'newChatGreetingAfternoon3',
    'newChatGreetingAfternoon4',
    'newChatGreetingAfternoon5',
  ],
  evening: [
    'newChatGreetingEvening1',
    'newChatGreetingEvening2',
    'newChatGreetingEvening3',
    'newChatGreetingEvening4',
    'newChatGreetingEvening5',
  ],
  lateNight: [
    'newChatGreetingLateNight1',
    'newChatGreetingLateNight2',
    'newChatGreetingLateNight3',
    'newChatGreetingLateNight4',
  ],
}

export const NEW_CHAT_GREETING_OCCASION_KEYS: Record<NewChatGreetingOccasion, readonly AppTextKey[]> = {
  mondayMorning: ['newChatGreetingMondayMorning1', 'newChatGreetingMondayMorning2'],
  fridayWrap: ['newChatGreetingFridayWrap1', 'newChatGreetingFridayWrap2'],
  weekend: ['newChatGreetingWeekend1', 'newChatGreetingWeekend2', 'newChatGreetingWeekend3'],
}

export const NEW_CHAT_GREETING_FALLBACK_KEY: AppTextKey = 'newChatEmptyTitle'

/** 按本地小时映射自然时段，支持越界与非有限数值归一化。 */
export function getNewChatGreetingSlot(hour: number): NewChatGreetingSlot {
  const normalized = Number.isFinite(hour) ? ((Math.floor(hour) % 24) + 24) % 24 : 0
  if (normalized >= 5 && normalized < 9) return 'earlyMorning'
  if (normalized >= 9 && normalized < 12) return 'morning'
  if (normalized >= 12 && normalized < 14) return 'noon'
  if (normalized >= 14 && normalized < 18) return 'afternoon'
  if (normalized >= 18 && normalized < 23) return 'evening'
  return 'lateNight'
}

/** 识别周一上午、周五收尾与周末白天等自然节律，深夜保持安静陪伴不叠加节律。 */
export function getNewChatGreetingOccasion(date: Date): NewChatGreetingOccasion | null {
  if (Number.isNaN(date.getTime())) return null
  const slot = getNewChatGreetingSlot(date.getHours())
  if (slot === 'lateNight') return null
  const day = date.getDay()
  if (day === 0 || day === 6) return 'weekend'
  if (day === 1 && (slot === 'earlyMorning' || slot === 'morning')) return 'mondayMorning'
  if (day === 5 && (slot === 'afternoon' || slot === 'evening')) return 'fridayWrap'
  return null
}

/** 获取指定基础时段的问候语 key 列表。 */
export function getNewChatGreetingKeys(slot: NewChatGreetingSlot): readonly AppTextKey[] {
  return NEW_CHAT_GREETING_KEYS[slot]
}

/** 汇总当前时刻可用的全部候选问候语（基础时段 + 命中的星期节律）。 */
export function getNewChatGreetingCandidates(date: Date = new Date()): readonly AppTextKey[] {
  const slotKeys = getNewChatGreetingKeys(getNewChatGreetingSlot(date.getHours()))
  const occasion = getNewChatGreetingOccasion(date)
  if (!occasion) return slotKeys
  return [...slotKeys, ...NEW_CHAT_GREETING_OCCASION_KEYS[occasion]]
}

/** 从当前时刻候选中随机挑选一条问候语，并在候选足够时避开上一次展示的 key。 */
export function pickNewChatGreetingKey(
  date: Date = new Date(),
  random: () => number = Math.random,
  excludeKey?: AppTextKey,
): AppTextKey {
  const candidates = getNewChatGreetingCandidates(date)
  if (candidates.length === 0) return NEW_CHAT_GREETING_FALLBACK_KEY
  const filtered = excludeKey ? candidates.filter((key) => key !== excludeKey) : candidates
  const pool = filtered.length > 0 ? filtered : candidates
  const rawIndex = Math.floor(random() * pool.length)
  const safeIndex = Number.isFinite(rawIndex) ? Math.min(Math.max(rawIndex, 0), pool.length - 1) : 0
  return pool[safeIndex] ?? NEW_CHAT_GREETING_FALLBACK_KEY
}
