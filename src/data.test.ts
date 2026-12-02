import { afterEach, describe, expect, it, vi } from 'vitest'
import { additionalEnglishSource, loadLanguage, openEnglishSource, wiktionaryEnglishSource, words } from './data'
import type { Language } from './types'
import english from '../public/data/wikidata-v2-en.json'
import japanese from '../public/data/wikidata-v2-ja.json'
import korean from '../public/data/wikidata-v2-ko.json'
import englishSupplement from './data/wikidata-en-supplement.json'

const collection = (language: Language) => ({ en: english, ja: japanese, ko: korean })[language]
afterEach(() => vi.unstubAllGlobals())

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
  it('uses stable source identifiers for the separate language collections', async () => {
    vi.stubGlobal('document', { baseURI: 'https://example.test/WordPocket/' })
    const fetcher = vi.fn(async (url: URL) => {
      const language = url.pathname.match(/wikidata-v2-(en|ja|ko)\.json$/)?.[1] as Language
      return { ok: true, json: async () => collection(language) }
    })
    vi.stubGlobal('fetch', fetcher)
    const loaded = []
    for (const language of ['en', 'ja', 'ko'] as const) {
      const entries = await loadLanguage(language)
      loaded.push(...entries)
      expect(entries.length).toBeGreaterThanOrEqual(150)
      expect(new Set(entries.map(word => word.id)).size).toBe(entries.length)
      expect(entries.every(word => word.reviewStatus === 'unreviewed' && word.difficulty === 'unspecified')).toBe(true)
      expect(entries.every(word => word.sourceUrl?.endsWith(word.id.slice(3)))).toBe(true)
      expect(entries.every(word => word.translationSourceUrl)).toBe(true)
    }
    const all = [...words, ...loaded]
    expect(new Set(all.map(word => word.id)).size).toBe(all.length)
    expect(loaded.filter(word => word.language === 'ko').every(word => word.meaningLanguage === 'en')).toBe(true)
    expect(fetcher.mock.calls.map(call => call[0].pathname)).toEqual([
      '/WordPocket/data/wikidata-v2-en.json', '/WordPocket/data/wikidata-v2-ja.json', '/WordPocket/data/wikidata-v2-ko.json'
    ])
  })
  it('reports missing or mismatched collections instead of returning partial data', async () => {
    vi.stubGlobal('document', { baseURI: 'https://example.test/' })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })))
    await expect(loadLanguage('en')).rejects.toThrow('404')
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => collection('ja') })))
    await expect(loadLanguage('en')).rejects.toThrow('Invalid vocabulary collection')
  })
  it('adds distinct English lexemes without changing existing IDs', async () => {
    vi.stubGlobal('document', { baseURI: 'https://example.test/' })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => english })))
    const loaded = await loadLanguage('en')
    const allEnglish = [...words.filter(word => word.language === 'en'), ...loaded]
    const keys = allEnglish.map(word => word.term.normalize('NFKC').trim().toLowerCase())
    expect(new Set(keys).size).toBe(keys.length)
    for (const row of english.words) {
      expect(loaded.find(word => word.id === row.id)?.term).toBe(row.term)
    }
    for (const row of englishSupplement.words) {
      expect(loaded.find(word => word.id === row.id)).toMatchObject({
        term: row.term, meaning: row.meaning, difficulty: 'unspecified',
        reviewStatus: 'unreviewed', sourceVerification: 'verified'
      })
    }
  })
  it('preserves existing IDs and distinguishes basic and exam-preparation additions', () => {
    expect(words.find(word => word.id === 'expanded-90')?.term).toBe('提案')
    const additions = words.filter(word => word.id.startsWith('expanded-') && Number(word.id.slice(9)) > 90)
    expect(additions.filter(word => word.difficulty === 'beginner' && word.purposes?.includes('conversation')).length).toBeGreaterThanOrEqual(100)
    expect(additions.filter(word => word.difficulty === 'intermediate' && word.purposes?.includes('exam')).length).toBeGreaterThanOrEqual(100)
    expect(additions.every(word => word.language === 'en' && word.sourceVerification === 'verified' &&
      word.reviewStatus === 'unreviewed' && !word.examEvidence)).toBe(true)
  })
  it('adds the open-source expansion without duplicates or invented exam evidence', () => {
    const additions = words.filter(word => word.source === openEnglishSource)
    expect(additions).toHaveLength(677)
    expect(additions.filter(word => word.difficulty === 'beginner' && word.purposes?.includes('conversation'))).toHaveLength(176)
    expect(additions.filter(word => word.difficulty === 'intermediate' && word.purposes?.includes('exam'))).toHaveLength(501)
    expect(additions.every(word => word.meaning && word.reviewStatus === 'unreviewed' && !word.examEvidence)).toBe(true)
    expect(words.find(word => word.id === 'expanded-324')?.term).toBe('frequency')
    expect(words.find(word => word.id === 'expanded-325')?.term).toBe('addition')
  })
  it('preserves the prior boundary and labels the Wiktionary expansion', () => {
    const additions = words.filter(word => word.source === wiktionaryEnglishSource)
    expect(additions).toHaveLength(518)
    expect(additions.filter(word => word.difficulty === 'beginner' && word.purposes?.includes('conversation'))).toHaveLength(125)
    expect(additions.filter(word => word.difficulty === 'intermediate' && word.purposes?.includes('exam'))).toHaveLength(393)
    expect(additions.every(word => word.meaning && word.reviewStatus === 'unreviewed' && !word.examEvidence)).toBe(true)
    expect(words.find(word => word.id === 'expanded-1001')?.source).toBe(openEnglishSource)
    expect(words.find(word => word.id === 'expanded-1002')?.term).toBe('abandoned')
    for (const term of ['dinosaur', 'hero', 'setting', 'skate']) {
      expect(additions.some(word => word.term === term)).toBe(false)
    }
  })
  it('appends independently selected vocabulary without changing prior IDs', () => {
    const additions = words.filter(word => word.source === additionalEnglishSource)
    expect(additions).toHaveLength(290)
    expect(words.find(word => word.id === 'expanded-1519')?.term).toBe('zone')
    expect(words.find(word => word.id === 'expanded-1520')?.term).toBe('absorption')
    expect(additions.filter(word => word.difficulty === 'beginner' && word.purposes?.includes('conversation'))).toHaveLength(122)
    expect(additions.filter(word => word.difficulty === 'unspecified' && !word.purposes?.length)).toHaveLength(168)
    expect(additions.every(word => word.meaning && word.reviewStatus === 'unreviewed' &&
      word.sourceVerification === 'verified' && !word.example && !word.examEvidence)).toBe(true)
    expect(additions.find(word => word.term === 'bank')).toMatchObject({ meaning: '은행', partOfSpeech: '명사' })
    expect(additions.find(word => word.term === 'midwife')).toMatchObject({ meaning: '조산사' })
  })
})
