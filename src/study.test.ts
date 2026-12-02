import { afterEach, describe, expect, it, vi } from 'vitest'
import { additionalEnglishSource, loadLanguage, openEnglishSource, wiktionaryEnglishSource, words } from './data'
import { answer, createPlan, markFromNotebook, newState, planKey, streak } from './study'
import koreanCollection from '../public/data/wikidata-v2-ko.json'

afterEach(() => vi.unstubAllGlobals())

describe('daily study', () => {
  it('assigns unique unstudied words first and reviews oldest words after they run out', () => {
    const state = newState()
    state.settings.dailyGoal = 3
    const pool = words.filter(w => w.language === 'en').slice(0, 3)
    state.records[pool[0].id] = { attempts: 1, remembered: 1, lastStudied: '2026-01-03', favorite: false }
    state.records[pool[1].id] = { attempts: 1, remembered: 1, lastStudied: '2026-01-01', favorite: false }
    const plan = createPlan(state, pool, '2026-01-05')
    expect(plan.assigned).toEqual([pool[2].id, pool[1].id, pool[0].id])
    expect(new Set(plan.assigned).size).toBe(3)
  })
  it('queues an incorrect word after other cards and completes it only when remembered', () => {
    const state = newState()
    state.settings.dailyGoal = 2
    const plan = createPlan(state, words, '2026-01-05')
    const [first, second] = plan.assigned
    answer(state, plan, false)
    expect(plan.queue).toEqual([second, first])
    expect(plan.completed).toEqual([])
    answer(state, plan, true)
    answer(state, plan, true)
    expect(plan.queue).toEqual([])
    expect(plan.completed).toEqual([second, first])
    expect(state.records[first].attempts).toBe(2)
    expect(state.studyDates).toEqual(['2026-01-05'])
  })
  it('applies filters and supports a new date without reusing the old plan', () => {
    const state = newState()
    state.settings.language = 'ja'
    state.settings.difficulty = 'intermediate'
    state.settings.topic = 'nature'
    const plan = createPlan(state, words, '2026-01-05')
    expect(plan.assigned).toHaveLength(1)
    expect(words.find(w => w.id === plan.assigned[0])?.term).toBe('季節')
    answer(state, plan, true)
    expect(createPlan(state, words, '2026-01-06').assigned).toEqual(plan.assigned)
  })
  it('assigns newly added English words only to their selected purpose and level', () => {
    const state = newState()
    const pool = words.filter(word => Number(word.id.replace('expanded-', '')) > 90 && word.id.startsWith('expanded-'))
    state.settings.dailyGoal = 5
    state.settings.difficulty = 'beginner'
    state.settings.purpose = 'conversation'
    const basic = createPlan(state, pool, '2026-01-05')
    expect(basic.assigned).toHaveLength(5)
    expect(basic.assigned.every(id => pool.find(word => word.id === id)?.difficulty === 'beginner')).toBe(true)
    state.settings.difficulty = 'intermediate'
    state.settings.purpose = 'exam'
    const exam = createPlan(state, pool, '2026-01-05')
    expect(exam.assigned).toHaveLength(5)
    expect(exam.assigned.every(id => pool.find(word => word.id === id)?.purposes?.includes('exam'))).toBe(true)
    expect(exam.assigned.some(id => basic.assigned.includes(id))).toBe(false)
  })
  it('includes the open expansion in matching study plans', () => {
    const state = newState()
    const pool = words.filter(word => word.source === openEnglishSource)
    state.settings.dailyGoal = 5
    state.settings.difficulty = 'beginner'
    state.settings.purpose = 'conversation'
    expect(createPlan(state, pool, '2026-01-05').assigned).toHaveLength(5)
    state.settings.difficulty = 'intermediate'
    state.settings.purpose = 'exam'
    expect(createPlan(state, pool, '2026-01-05').assigned).toHaveLength(5)
    state.settings.difficulty = 'beginner'
    expect(createPlan(state, pool, '2026-01-05').assigned).toHaveLength(0)
  })
  it('includes the Wiktionary expansion only in matching study plans', () => {
    const state = newState()
    const pool = words.filter(word => word.source === wiktionaryEnglishSource)
    state.settings.dailyGoal = 5
    state.settings.difficulty = 'beginner'
    state.settings.purpose = 'conversation'
    expect(createPlan(state, pool, '2026-01-05').assigned).toHaveLength(5)
    state.settings.difficulty = 'intermediate'
    state.settings.purpose = 'exam'
    expect(createPlan(state, pool, '2026-01-05').assigned).toHaveLength(5)
    state.settings.difficulty = 'beginner'
    expect(createPlan(state, pool, '2026-01-05').assigned).toHaveLength(0)
  })
  it('allows unclassified additions in all-purpose plans without inventing a purpose', () => {
    const state = newState()
    const pool = words.filter(word => word.source === additionalEnglishSource && word.difficulty === 'unspecified')
    state.settings.dailyGoal = 5
    state.settings.difficulty = 'unspecified'
    expect(createPlan(state, pool, '2026-01-05').assigned).toHaveLength(5)
    state.settings.purpose = 'exam'
    expect(createPlan(state, pool, '2026-01-05').assigned).toHaveLength(0)
  })
  it('assigns Korean words without mixing them into existing English plans', async () => {
    vi.stubGlobal('document', { baseURI: 'https://example.test/' })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => koreanCollection })))
    const pool = [...words, ...await loadLanguage('ko')]
    const state = newState()
    const english = createPlan(state, pool, '2026-01-05')
    state.plans[planKey(english.date, english.language)] = english
    state.settings.language = 'ko'
    const korean = createPlan(state, pool, '2026-01-05')
    expect(korean.assigned).toHaveLength(state.settings.dailyGoal)
    expect(korean.assigned.every(id => pool.find(word => word.id === id)?.language === 'ko')).toBe(true)
    expect(korean.assigned.some(id => english.assigned.includes(id))).toBe(false)
    answer(state, korean, true)
    expect(state.records[korean.completed[0]].attempts).toBe(1)
  })
  it('counts consecutive local dates including a streak ending yesterday', () => {
    const now = new Date(2026, 0, 5, 12)
    expect(streak(['2026-01-02', '2026-01-03', '2026-01-04'], now)).toBe(3)
    expect(streak(['2026-01-03'], now)).toBe(0)
  })
  it('shares notebook answers with the daily queue and schedules review', () => {
    const state = newState()
    state.settings.dailyGoal = 2
    const plan = createPlan(state, words, '2026-01-05')
    state.plans[planKey(plan.date, plan.language)] = plan
    const word = words.find(w => w.id === plan.assigned[0])!
    markFromNotebook(state, word, plan.date, true)
    expect(plan.queue).not.toContain(word.id)
    expect(plan.completed).toContain(word.id)
    expect(state.records[word.id]).toMatchObject({ mastery: 'known', nextReview: '2026-01-06' })
    markFromNotebook(state, word, plan.date, false)
    expect(plan.completed).not.toContain(word.id)
    expect(plan.queue.at(-1)).toBe(word.id)
    expect(state.records[word.id].mastery).toBe('again')
    expect(state.studyDates).toEqual(['2026-01-05'])
  })
})
