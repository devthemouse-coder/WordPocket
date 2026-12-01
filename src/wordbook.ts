import type { WordFilter } from './navigation'
import type { RecordEntry, Word } from './types'

export function matchesWordFilter(filter: WordFilter, record?: RecordEntry): boolean {
  if (filter === 'favorite') return !!record?.favorite
  if (filter === 'studied') return !!record?.attempts
  if (filter === 'unstudied') return !record?.attempts
  return true
}

export function matchesWordSearch(word: Word, query: string): boolean {
  const normalize = (value: string) => value.normalize('NFKC').toLowerCase()
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean)
  const fields = [word.term, word.reading, word.pronunciation, word.meaning,
    ...(word.additionalMeanings ?? []), ...(word.synonyms ?? []), ...(word.senses ?? []).map(sense => sense.meaning)]
    .map(normalize)
  return terms.every(term => fields.some(field => field.includes(term)))
}
