import { describe, expect, it } from 'vitest'
import { matchesWordFilter } from './wordbook'

describe('wordbook filters', () => {
  it('includes words without attempts, even if they are favorited', () => {
    const favorite = { attempts: 0, remembered: 0, lastStudied: '', favorite: true }
    expect(matchesWordFilter('unstudied')).toBe(true)
    expect(matchesWordFilter('unstudied', favorite)).toBe(true)
    expect(matchesWordFilter('favorite', favorite)).toBe(true)
    expect(matchesWordFilter('studied', favorite)).toBe(false)
  })

  it('treats a single attempt as studied', () => {
    const studied = { attempts: 1, remembered: 0, lastStudied: '2026-01-01', favorite: false }
    expect(matchesWordFilter('unstudied', studied)).toBe(false)
    expect(matchesWordFilter('studied', studied)).toBe(true)
    expect(matchesWordFilter('all', studied)).toBe(true)
  })
})
