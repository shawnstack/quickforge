import { describe, expect, it } from 'vitest'

import {
  getNewChatGreetingCandidates,
  getNewChatGreetingKeys,
  getNewChatGreetingOccasion,
  getNewChatGreetingSlot,
  NEW_CHAT_GREETING_FALLBACK_KEY,
  NEW_CHAT_GREETING_KEYS,
  NEW_CHAT_GREETING_OCCASION_KEYS,
  pickNewChatGreetingKey,
  type NewChatGreetingOccasion,
  type NewChatGreetingSlot,
} from '../../src/lib/new-chat-greeting'
import { appTranslations } from '../../src/lib/i18n'

const ALL_SLOTS: NewChatGreetingSlot[] = [
  'earlyMorning',
  'morning',
  'noon',
  'afternoon',
  'evening',
  'lateNight',
]

const ALL_OCCASIONS: NewChatGreetingOccasion[] = ['mondayMorning', 'fridayWrap', 'weekend']

const SLOT_HOURS: Record<NewChatGreetingSlot, number> = {
  earlyMorning: 7,
  morning: 10,
  noon: 12,
  afternoon: 15,
  evening: 20,
  lateNight: 2,
}

function wednesdayAtHour(hour: number): Date {
  return new Date(2024, 0, 3, hour, 0, 0, 0)
}

function dateOnWeekday(dayOfMonth: number, hour: number): Date {
  return new Date(2024, 0, dayOfMonth, hour, 0, 0, 0)
}

describe('getNewChatGreetingSlot', () => {
  it.each([
    [4, 'lateNight'],
    [5, 'earlyMorning'],
    [8, 'earlyMorning'],
    [9, 'morning'],
    [11, 'morning'],
    [12, 'noon'],
    [13, 'noon'],
    [14, 'afternoon'],
    [17, 'afternoon'],
    [18, 'evening'],
    [22, 'evening'],
    [23, 'lateNight'],
    [0, 'lateNight'],
    [-1, 'lateNight'],
    [24, 'lateNight'],
    [Number.NaN, 'lateNight'],
  ] as const)('maps hour %s to %s', (hour, slot) => {
    expect(getNewChatGreetingSlot(hour)).toBe(slot)
  })
})

describe('getNewChatGreetingOccasion', () => {
  it('detects Monday morning and excludes later hours on Monday', () => {
    expect(getNewChatGreetingOccasion(dateOnWeekday(1, 7))).toBe('mondayMorning')
    expect(getNewChatGreetingOccasion(dateOnWeekday(1, 10))).toBe('mondayMorning')
    expect(getNewChatGreetingOccasion(dateOnWeekday(1, 12))).toBeNull()
    expect(getNewChatGreetingOccasion(dateOnWeekday(1, 16))).toBeNull()
    expect(getNewChatGreetingOccasion(dateOnWeekday(1, 23))).toBeNull()
  })

  it('detects Friday afternoon and evening while excluding morning and late night', () => {
    expect(getNewChatGreetingOccasion(dateOnWeekday(5, 9))).toBeNull()
    expect(getNewChatGreetingOccasion(dateOnWeekday(5, 13))).toBeNull()
    expect(getNewChatGreetingOccasion(dateOnWeekday(5, 14))).toBe('fridayWrap')
    expect(getNewChatGreetingOccasion(dateOnWeekday(5, 20))).toBe('fridayWrap')
    expect(getNewChatGreetingOccasion(dateOnWeekday(5, 23))).toBeNull()
  })

  it('detects weekend during waking hours and stays quiet late at night', () => {
    expect(getNewChatGreetingOccasion(dateOnWeekday(6, 8))).toBe('weekend')
    expect(getNewChatGreetingOccasion(dateOnWeekday(6, 15))).toBe('weekend')
    expect(getNewChatGreetingOccasion(dateOnWeekday(7, 21))).toBe('weekend')
    expect(getNewChatGreetingOccasion(dateOnWeekday(6, 23))).toBeNull()
    expect(getNewChatGreetingOccasion(dateOnWeekday(7, 2))).toBeNull()
  })

  it('returns null for ordinary weekdays and invalid dates', () => {
    for (const slot of ALL_SLOTS) {
      expect(getNewChatGreetingOccasion(wednesdayAtHour(SLOT_HOURS[slot]))).toBeNull()
    }
    expect(getNewChatGreetingOccasion(new Date(Number.NaN))).toBeNull()
  })
})

describe('NEW_CHAT_GREETING_KEYS and NEW_CHAT_GREETING_OCCASION_KEYS', () => {
  it('returns matching keys for every slot', () => {
    for (const slot of ALL_SLOTS) {
      const keys = getNewChatGreetingKeys(slot)
      expect(keys.length).toBeGreaterThanOrEqual(4)
      expect(keys).toEqual([...NEW_CHAT_GREETING_KEYS[slot]])
    }
  })

  it('only references keys that exist as non-empty text in both languages', () => {
    const allKeys = [
      ...ALL_SLOTS.flatMap((slot) => [...getNewChatGreetingKeys(slot)]),
      ...ALL_OCCASIONS.flatMap((occasion) => [...NEW_CHAT_GREETING_OCCASION_KEYS[occasion]]),
    ]
    for (const key of allKeys) {
      for (const language of ['en', 'zh'] as const) {
        const text = appTranslations[language][key]
        expect(typeof text).toBe('string')
        expect(text.trim().length).toBeGreaterThan(0)
      }
    }
  })

  it('uses unique keys across all slots and occasions', () => {
    const merged = [
      ...ALL_SLOTS.flatMap((slot) => [...getNewChatGreetingKeys(slot)]),
      ...ALL_OCCASIONS.flatMap((occasion) => [...NEW_CHAT_GREETING_OCCASION_KEYS[occasion]]),
    ]
    expect(merged).toHaveLength(34)
    expect(new Set(merged).size).toBe(34)
  })
})

describe('getNewChatGreetingCandidates', () => {
  it('appends occasion keys only when the date matches an occasion', () => {
    expect(getNewChatGreetingCandidates(wednesdayAtHour(15))).toEqual([
      ...NEW_CHAT_GREETING_KEYS.afternoon,
    ])
    expect(getNewChatGreetingCandidates(dateOnWeekday(1, 10))).toEqual([
      ...NEW_CHAT_GREETING_KEYS.morning,
      ...NEW_CHAT_GREETING_OCCASION_KEYS.mondayMorning,
    ])
    expect(getNewChatGreetingCandidates(dateOnWeekday(5, 16))).toEqual([
      ...NEW_CHAT_GREETING_KEYS.afternoon,
      ...NEW_CHAT_GREETING_OCCASION_KEYS.fridayWrap,
    ])
    expect(getNewChatGreetingCandidates(dateOnWeekday(6, 10))).toEqual([
      ...NEW_CHAT_GREETING_KEYS.morning,
      ...NEW_CHAT_GREETING_OCCASION_KEYS.weekend,
    ])
    expect(getNewChatGreetingCandidates(dateOnWeekday(6, 23))).toEqual([
      ...NEW_CHAT_GREETING_KEYS.lateNight,
    ])
  })
})

describe('pickNewChatGreetingKey', () => {
  it('picks the first and last candidate of each slot on ordinary weekdays', () => {
    for (const slot of ALL_SLOTS) {
      const keys = getNewChatGreetingKeys(slot)
      const first = pickNewChatGreetingKey(wednesdayAtHour(SLOT_HOURS[slot]), () => 0)
      const last = pickNewChatGreetingKey(wednesdayAtHour(SLOT_HOURS[slot]), () => 0.99)
      expect(first).toBe(keys[0])
      expect(last).toBe(keys[keys.length - 1])
    }
  })

  it('can pick an occasion greeting when the occasion is active', () => {
    const fridayEvening = dateOnWeekday(5, 19)
    const picked = pickNewChatGreetingKey(fridayEvening, () => 0.99)
    expect(NEW_CHAT_GREETING_OCCASION_KEYS.fridayWrap).toContain(picked)
  })

  it('avoids repeating excludeKey when other candidates exist', () => {
    const date = wednesdayAtHour(10)
    const first = pickNewChatGreetingKey(date, () => 0)
    const second = pickNewChatGreetingKey(date, () => 0, first)
    expect(second).not.toBe(first)
    expect(getNewChatGreetingCandidates(date)).toContain(second)
  })

  it('never escapes candidates for out-of-range or NaN random values', () => {
    for (const slot of ALL_SLOTS) {
      const date = wednesdayAtHour(SLOT_HOURS[slot])
      const keys = getNewChatGreetingCandidates(date)
      for (const random of [() => -1, () => 1, () => 5, () => Number.NaN]) {
        const picked = pickNewChatGreetingKey(date, random)
        expect(keys).toContain(picked)
      }
    }
  })

  it('uses the fallback key when the slot key list is empty', () => {
    const keys = NEW_CHAT_GREETING_KEYS.lateNight as unknown as string[]
    const original = [...keys]
    keys.length = 0
    try {
      expect(pickNewChatGreetingKey(wednesdayAtHour(2), () => 0)).toBe(NEW_CHAT_GREETING_FALLBACK_KEY)
    } finally {
      keys.push(...original)
    }
  })
})

describe('NEW_CHAT_GREETING_FALLBACK_KEY', () => {
  it('is newChatEmptyTitle and non-empty in both languages', () => {
    expect(NEW_CHAT_GREETING_FALLBACK_KEY).toBe('newChatEmptyTitle')
    for (const language of ['en', 'zh'] as const) {
      expect(appTranslations[language][NEW_CHAT_GREETING_FALLBACK_KEY].trim().length).toBeGreaterThan(0)
    }
  })
})
