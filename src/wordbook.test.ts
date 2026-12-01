import { describe, expect, it } from 'vitest'
import { matchesWordFilter, matchesWordSearch } from './wordbook'
import { words } from './data'

describe('wordbook filters', () => {
  it('includes words without attempts, even if they are favorited', () => {
    const favorite = { attempts: 0, remembered: 0, lastStudied: '', favorite: true }
    expect(matchesWordFilter('unstudied')).toBe(true)
    expect(matchesWordFilter('unstudied', favorite)).toBe(true)
    expect(matchesWordFilter('favorite', favorite)).toBe(true)
    expect(matchesWordFilter('studied', favorite)).toBe(false)
  })

  describe('word search', () => {
    it('matches terms, readings and meanings without case or width sensitivity', () => {
      const book = words.find(word => word.id === 'seed-6')!
      expect(matchesWordSearch(book, 'ＢＯＯＫ')).toBe(true)
      expect(matchesWordSearch(book, '예약하다')).toBe(true)
      expect(matchesWordSearch({ ...book, reading: 'ねこ' }, 'ねこ')).toBe(true)
      expect(matchesWordSearch(book, 'book 예약하다')).toBe(true)
      expect(matchesWordSearch(book, 'book 없는뜻')).toBe(false)
    })
  })

  it('treats a single attempt as studied', () => {
    const studied = { attempts: 1, remembered: 0, lastStudied: '2026-01-01', favorite: false }
    expect(matchesWordFilter('unstudied', studied)).toBe(false)
    expect(matchesWordFilter('studied', studied)).toBe(true)
    expect(matchesWordFilter('all', studied)).toBe(true)
  })
})
