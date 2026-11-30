import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { loadState, saveState } from './storage'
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
