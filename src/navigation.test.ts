import { describe, expect, it } from 'vitest'
import { parseRoute, routeHash } from './navigation'

describe('hash routes', () => {
  it('round trips screens, filters and detail links', () => {
    for (const route of [
      { page: 'home' as const }, { page: 'study' as const }, { page: 'account' as const },
      { page: 'words' as const, filter: 'studied' as const },
      { page: 'words' as const, filter: 'unstudied' as const },
      { page: 'notebook' as const, purpose: 'business' as const },
      { page: 'notebook' as const, purpose: 'exam' as const, language: 'ja' as const, difficulty: 'beginner' as const, topic: 'school' },
      { page: 'notebook' as const, language: 'ko' as const, difficulty: 'unspecified' as const },
      { page: 'detail' as const, id: 'my word/1' }
    ]) expect(parseRoute(routeHash(route))).toEqual(route)
  })
  it('falls back safely for malformed routes', () => {
    expect(parseRoute('#/word/%')).toEqual({ page: 'home' })
    expect(parseRoute('#/unknown')).toEqual({ page: 'home' })
  })
})
