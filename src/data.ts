import data from './data/words.json'
import expanded from './data/expanded.json'
import meanings from './data/meanings.json'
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
export const words = [...original, ...additions].map(word => ({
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
