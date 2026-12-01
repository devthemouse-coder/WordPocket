import data from './data/words.json'
import expanded from './data/expanded.json'
import meanings from './data/meanings.json'
import wikidata from './data/wikidata.json'
import type { Difficulty, Language, StudyPurpose, Word } from './types'

const original: Word[] = data.words.map(([language, term, reading, pronunciation, meaning, partOfSpeech, example, exampleTranslation, difficulty, topic], index) => ({
  id: `seed-${index + 1}`, language: language as Language, term, reading, pronunciation, meaning, partOfSpeech,
  example, exampleTranslation, difficulty: difficulty as Difficulty, topic,
  source: data.source, reviewStatus: data.reviewStatus, version: data.version,
  purposes: topic === 'school' ? ['exam'] : ['conversation']
}))
const additions: Word[] = expanded.words.map(([language, term, reading, pronunciation, meaning, partOfSpeech, example, exampleTranslation, difficulty, topic, purpose], index) => ({
  id: `expanded-${index + 1}`, language: language as Language, term, reading, pronunciation, meaning, partOfSpeech,
  example, exampleTranslation, difficulty: difficulty as Difficulty, topic, purposes: [purpose as StudyPurpose],
  source: expanded.source, reviewStatus: expanded.reviewStatus, version: expanded.version
}))
const learningNotes: Record<string, { additionalMeanings: string[]; synonyms: string[] }> = meanings.entries
const legacy = [...original, ...additions].map(word => ({
  ...word,
  sourceVerification: 'unverified' as const,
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
const linked: Word[] = wikidata.words.map(row => ({
  id: row.id, language: row.language as Language, term: row.term, reading: row.reading, pronunciation: '',
  meaning: row.meaning, meaningLanguage: row.language === 'ko' ? 'en' : 'ko',
  partOfSpeech: categories[row.category] ?? '', example: '', exampleTranslation: '',
  difficulty: 'unspecified', topic: 'unclassified', source: wikidata.source,
  sourceUrl: `https://www.wikidata.org/wiki/Lexeme:${row.sourceLexeme}`,
  reviewStatus: wikidata.reviewStatus, sourceVerification: 'verified', version: wikidata.version,
  speechLanguage: row.language === 'en' ? 'en-US' : row.language === 'ja' ? 'ja-JP' : 'ko-KR'
}))
export const words: Word[] = [...legacy, ...linked]
