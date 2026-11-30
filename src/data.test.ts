import { describe, expect, it } from 'vitest'
import { words } from './data'

describe('word collection', () => {
  it('keeps existing word identifiers and provides distinct words for each purpose', () => {
    expect(words.find(word => word.id === 'seed-6')?.term).toBe('book')
    for (const language of ['en', 'ja'] as const) {
      const entries = words.filter(word => word.language === language)
      expect(entries.length).toBeGreaterThanOrEqual(60)
      expect(new Set(entries.map(word => word.term)).size).toBe(entries.length)
      for (const purpose of ['exam', 'conversation', 'business'] as const) {
        expect(entries.filter(word => word.purposes?.includes(purpose)).length).toBeGreaterThanOrEqual(10)
      }
    }
    expect(words.find(word => word.id === 'seed-6')?.additionalMeanings).toContain('예약하다 (동사)')
  })
})
