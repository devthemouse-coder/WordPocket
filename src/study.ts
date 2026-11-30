import type { DayPlan, RecordEntry, Settings, State, Word } from './types'

export const defaultSettings: Settings = {
  uiLanguage: 'ko', language: 'en', dailyGoal: 10, duration: 30,
  difficulty: 'all', topic: 'all', purpose: 'all', theme: 'default', font: 'system', fontSize: 'medium'
}
export function newState(): State {
  return { version: 1, settings: { ...defaultSettings }, records: {}, plans: {}, studyDates: [], customWords: [] }
}
export function localDate(date = new Date()): string {
  const y = date.getFullYear(), m = String(date.getMonth() + 1).padStart(2, '0'), d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
export function planKey(date: string, language: string): string { return `${date}:${language}` }
export function createPlan(state: State, words: Word[], date: string): DayPlan {
  const { language, dailyGoal, difficulty, topic, purpose = 'all' } = state.settings
  const candidates = words.filter(w => w.language === language && (difficulty === 'all' || w.difficulty === difficulty) &&
    (topic === 'all' || w.topic === topic) && (purpose === 'all' || w.purposes?.includes(purpose)))
  const fresh = candidates.filter(w => !state.records[w.id]?.attempts)
  const review = candidates.filter(w => state.records[w.id]?.attempts).sort((a, b) =>
    Number(state.records[b.id].mastery === 'again') - Number(state.records[a.id].mastery === 'again') ||
    Number(!!state.records[b.id].nextReview && state.records[b.id].nextReview! <= date) - Number(!!state.records[a.id].nextReview && state.records[a.id].nextReview! <= date) ||
    (state.records[a.id].lastStudied || '').localeCompare(state.records[b.id].lastStudied || ''))
  const assigned = [...fresh, ...review].slice(0, dailyGoal).map(w => w.id)
  return { date, language, assigned, queue: [...assigned], completed: [] }
}
export function answer(state: State, plan: DayPlan, remembered: boolean): void {
  const id = plan.queue.shift()
  if (!id) return
  const record = state.records[id] ?? { attempts: 0, remembered: 0, lastStudied: '', favorite: false }
  record.attempts++
  record.lastStudied = plan.date
  record.mastery = remembered ? 'known' : 'again'
  record.nextReview = nextDay(plan.date)
  if (remembered) {
    record.remembered++
    if (!plan.completed.includes(id)) plan.completed.push(id)
  } else {
    // Keep difficult cards later in today's queue; a single remaining card repeats immediately.
    plan.queue.push(id)
  }
  state.records[id] = record
  if (!state.studyDates.includes(plan.date)) state.studyDates.push(plan.date)
}
function nextDay(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return localDate(new Date(year, month - 1, day + 1))
}
export function markFromNotebook(state: State, word: Word, date: string, remembered: boolean): void {
  const record: RecordEntry = state.records[word.id] ?? { attempts: 0, remembered: 0, lastStudied: '', favorite: false }
  record.attempts++
  record.lastStudied = date
  record.mastery = remembered ? 'known' : 'again'
  record.nextReview = nextDay(date)
  if (remembered) record.remembered++
  state.records[word.id] = record
  if (!state.studyDates.includes(date)) state.studyDates.push(date)
  const plan = state.plans[planKey(date, word.language)]
  if (!plan?.assigned.includes(word.id)) return
  plan.queue = plan.queue.filter(id => id !== word.id)
  plan.completed = plan.completed.filter(id => id !== word.id)
  if (remembered) plan.completed.push(word.id)
  else plan.queue.push(word.id)
}
export function streak(dates: string[], now = new Date()): number {
  const set = new Set(dates)
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (!set.has(localDate(date))) date.setDate(date.getDate() - 1)
  let count = 0
  while (set.has(localDate(date))) { count++; date.setDate(date.getDate() - 1) }
  return count
}
