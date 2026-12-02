import data from './data/words.json'
import expanded from './data/expanded.json'
import meanings from './data/meanings.json'
import englishSupplement from './data/wikidata-en-supplement.json'
import type { Difficulty, Language, StudyPurpose, Word } from './types'

export const curatedEnglishSource = 'CC-KEDICT / LexiCore-5000'
export const openEnglishSource = 'Open English-Korean Dictionary / CC-KEDICT / LexiCore-5000'
export const wiktionaryEnglishSource = 'Wiktionary / Open Dictionary / Open English-Korean Dictionary / LexiCore-5000'
export const additionalEnglishSource = 'Wiktionary / Open Dictionary / LexiCore-5000 / Open English-Korean Dictionary (additional)'
const original: Word[] = data.words.map(([language, term, reading, pronunciation, meaning, partOfSpeech, example, exampleTranslation, difficulty, topic], index) => ({
  id: `seed-${index + 1}`, language: language as Language, term, reading, pronunciation, meaning, partOfSpeech,
  example, exampleTranslation, difficulty: difficulty as Difficulty, topic,
  source: data.source, reviewStatus: data.reviewStatus, version: data.version, sourceVerification: 'unverified' as const,
  purposes: topic === 'school' ? ['exam'] : ['conversation']
}))
const additions: Word[] = expanded.words.map(([language, term, reading, pronunciation, meaning, partOfSpeech, example, exampleTranslation, difficulty, topic, purpose], index) => {
  const curated = index >= expanded.curatedEnglishRange[0] && index < expanded.curatedEnglishRange[1]
  const openEnglish = index >= expanded.openEnglishRange[0] && index < expanded.openEnglishRange[1]
  const wiktionaryEnglish = index >= expanded.wiktionaryEnglishRange[0] && index < expanded.wiktionaryEnglishRange[1]
  const additionalEnglish = index >= expanded.additionalEnglishRange[0] && index < expanded.additionalEnglishRange[1]
  const sourced = curated || openEnglish || wiktionaryEnglish || additionalEnglish
  return {
    id: `expanded-${index + 1}`, language: language as Language, term, reading, pronunciation, meaning, partOfSpeech,
    example, exampleTranslation, difficulty: difficulty as Difficulty, topic, purposes: purpose ? [purpose as StudyPurpose] : [],
    source: additionalEnglish ? additionalEnglishSource : wiktionaryEnglish ? wiktionaryEnglishSource : openEnglish ? openEnglishSource : curated ? curatedEnglishSource : expanded.source,
    reviewStatus: sourced ? 'unreviewed' : expanded.reviewStatus,
    sourceVerification: sourced ? 'verified' : 'unverified',
    version: expanded.version
  }
})
const learningNotes: Record<string, { additionalMeanings: string[]; synonyms: string[] }> = meanings.entries
const legacy = [...original, ...additions].map(word => ({
  ...word,
  speechLanguage: word.language === 'en' ? 'en-US' : 'ja-JP',
  ...(word.language === 'en' ? learningNotes[word.term] : undefined),
  ...(word.id === 'seed-6' ? {
    senses: [
      { partOfSpeech: '명사', meaning: '책', examples: [{ text: word.example, translation: word.exampleTranslation }] },
      { partOfSpeech: '동사', meaning: '예약하다', examples: [{ text: 'I book a table for two.', translation: '나는 두 사람을 위한 자리를 예약한다.' }], synonyms: [{ term: 'reserve', note: '예약하다' }] }
    ]
  } : undefined)
}))
const categories: Record<string, string> = {
  Q1084: '명사', Q147276: '고유명사', Q63116: '수사', Q380057: '부사', Q83034: '감탄사', Q36224: '대명사'
}
interface LinkedRow {
  id: string; language: Language; term: string; reading: string; meaning: string
  meaningLanguage?: 'en' | 'ja' | 'ko'
  category: string; sourceLexeme: string; targetLexeme: string
}
interface Collection {
  source: string; reviewStatus: string; version: number; words: LinkedRow[]
}
export const words: Word[] = legacy

export async function loadLanguage(language: Language): Promise<Word[]> {
  const url = new URL(`data/wikidata-v2-${language}.json`, document.baseURI)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Vocabulary request failed: ${response.status}`)
  const collection: Collection = await response.json()
  if (!Array.isArray(collection.words) || !collection.words.length ||
    collection.words.some(row => row.language !== language || !/^wd-L\d+$/.test(row.id) ||
      !/^L\d+$/.test(row.sourceLexeme) || row.id !== `wd-${row.sourceLexeme}` ||
      !/^L\d+$/.test(row.targetLexeme) || !row.term || !row.meaning)) {
    throw new Error('Invalid vocabulary collection')
  }
  const collections: Collection[] = [collection]
  if (language === 'en') collections.push({
    ...englishSupplement,
    words: englishSupplement.words.map(row => ({ ...row, language: 'en' }))
  })
  return collections.flatMap(source => source.words.map(row => ({
    id: row.id, language: row.language, term: row.term, reading: row.reading, pronunciation: '',
    meaning: row.meaning, meaningLanguage: row.meaningLanguage ?? (row.language === 'ko' ? 'en' : 'ko'),
    partOfSpeech: categories[row.category] ?? '', example: '', exampleTranslation: '',
    difficulty: 'unspecified', topic: 'unclassified', source: source.source,
    sourceUrl: `https://www.wikidata.org/wiki/Lexeme:${row.sourceLexeme}`,
    translationSourceUrl: `https://www.wikidata.org/wiki/Lexeme:${row.targetLexeme}`,
    reviewStatus: source.reviewStatus, sourceVerification: 'verified', version: source.version,
    speechLanguage: row.language === 'en' ? 'en-US' : row.language === 'ja' ? 'ja-JP' : 'ko-KR'
  })))
}
