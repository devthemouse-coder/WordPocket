import type { WordFilter } from './navigation'
import type { RecordEntry } from './types'

export function matchesWordFilter(filter: WordFilter, record?: RecordEntry): boolean {
  if (filter === 'favorite') return !!record?.favorite
  if (filter === 'studied') return !!record?.attempts
  if (filter === 'unstudied') return !record?.attempts
  return true
}
