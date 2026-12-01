import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { hasMeaningfulFirebaseState, loadState, mergeFirebaseSnapshotStates, saveState } from './storage'
import { createPlan, newState } from './study'
import { words } from './data'

it('persists settings, records, and a pending daily queue in IndexedDB', async () => {
  const state = newState()
  state.settings.language = 'ja'
  const plan = createPlan(state, words, '2026-01-05')
  state.plans['2026-01-05:ja'] = plan
  state.records[plan.assigned[0]] = { attempts: 2, remembered: 1, lastStudied: plan.date, favorite: true,
    notes: { meanings: '다른 의미', synonyms: '유의어', context: '문맥', paraphrase: '바꿔 쓰기' } }
  await saveState(state)
  expect(await loadState()).toEqual(state)
})

it('combines local and account study histories without losing either side', () => {
  const local = newState()
  local.records.a = { attempts: 2, remembered: 1, lastStudied: '2026-01-01', favorite: true }
  local.studyDates = ['2026-01-01']
  const remote = newState()
  remote.records.a = { attempts: 3, remembered: 2, lastStudied: '2026-01-02', favorite: false }
  remote.records.b = { attempts: 1, remembered: 1, lastStudied: '2026-01-02', favorite: true }
  remote.studyDates = ['2026-01-02']
  const merged = mergeFirebaseSnapshotStates(local, remote)
  expect(hasMeaningfulFirebaseState(local)).toBe(true)
  expect(merged.records.a.attempts).toBe(5)
  expect(merged.records.a.remembered).toBe(3)
  expect(merged.records.a.favorite).toBe(true)
  expect(merged.records.b.attempts).toBe(1)
  expect(merged.studyDates).toEqual(['2026-01-01', '2026-01-02'])
})
