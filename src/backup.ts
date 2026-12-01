import { z } from 'zod'
import type { State } from './types'

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const safeKey = z.string().min(1).refine(key => !['__proto__', 'prototype', 'constructor'].includes(key))
const notes = z.object({ meanings: z.string(), synonyms: z.string(), context: z.string(), paraphrase: z.string() }).passthrough()
const record = z.object({
  attempts: z.number().int().nonnegative().safe(), remembered: z.number().int().nonnegative().safe(),
  lastStudied: z.union([date, z.literal('')]), favorite: z.boolean(), notes: notes.optional(),
  mastery: z.enum(['known', 'again']).optional(), nextReview: date.optional()
}).passthrough().refine(value => value.remembered <= value.attempts)
const related = z.object({ term: z.string(), note: z.string().optional() }).passthrough()
const sense = z.object({
  partOfSpeech: z.string(), meaning: z.string(), explanation: z.string().optional(),
  examples: z.array(z.object({ text: z.string(), translation: z.string() }).passthrough()).optional(),
  synonyms: z.array(related).optional(), antonyms: z.array(related).optional(), expressions: z.array(related).optional()
}).passthrough()
const word = z.object({
  id: safeKey, language: z.enum(['en', 'ja', 'ko']), term: z.string(), reading: z.string(), pronunciation: z.string(),
  meaning: z.string(), partOfSpeech: z.string(), example: z.string(), exampleTranslation: z.string(),
  difficulty: z.enum(['beginner', 'intermediate', 'unspecified']), topic: z.string(), source: z.string(),
  reviewStatus: z.string(), version: z.number().int().nonnegative().safe(),
  purposes: z.array(z.enum(['exam', 'conversation', 'business'])).optional(),
  additionalMeanings: z.array(z.string()).optional(), synonyms: z.array(z.string()).optional(),
  pronunciationIPA: z.string().optional(), speechLanguage: z.string().optional(), senses: z.array(sense).optional(),
  sourceVerification: z.enum(['unverified', 'verified']).optional(),
  examEvidence: z.array(z.object({ exam: z.string(), year: z.number().int(), reference: z.string() }).passthrough()).optional()
}).passthrough()
const plan = z.object({
  date, language: z.enum(['en', 'ja', 'ko']), assigned: z.array(safeKey), queue: z.array(safeKey), completed: z.array(safeKey)
}).passthrough().refine(value => {
  const assigned = new Set(value.assigned), completed = new Set(value.completed)
  return assigned.size === value.assigned.length && completed.size === value.completed.length &&
    new Set(value.queue).size === value.queue.length &&
    value.queue.every(id => assigned.has(id) && !completed.has(id)) &&
    value.completed.every(id => assigned.has(id)) &&
    value.queue.length + value.completed.length === value.assigned.length
})
const stateSchema = z.object({
  version: z.literal(1),
  settings: z.object({
    uiLanguage: z.enum(['ko', 'en', 'ja']), language: z.enum(['en', 'ja', 'ko']),
    dailyGoal: z.number().int().min(1).max(30), duration: z.number().int().min(1).max(365),
    difficulty: z.enum(['all', 'beginner', 'intermediate', 'unspecified']), topic: z.string(),
    purpose: z.enum(['all', 'exam', 'conversation', 'business']).optional(),
    theme: z.enum(['default', 'dark', 'comfortable']), font: z.enum(['system', 'noto-kr', 'pretendard', 'noto-jp']),
    fontSize: z.enum(['small', 'medium', 'large'])
  }).passthrough(),
  records: z.record(safeKey, record), plans: z.record(safeKey, plan),
  studyDates: z.array(date), customWords: z.array(word)
}).passthrough().refine(value => Object.entries(value.plans).every(([key, item]) => key === `${item.date}:${item.language}`))

const envelope = z.object({
  format: z.literal('wordpocket-backup'), backupVersion: z.literal(1), exportedAt: z.string().datetime(),
  state: stateSchema
}).passthrough()

export function exportBackup(state: State): string {
  return JSON.stringify({ format: 'wordpocket-backup', backupVersion: 1, exportedAt: new Date().toISOString(), state }, null, 2)
}

export function backupFilename(mode: 'local' | 'account', subject?: string, now = new Date()): string {
  const pad = (value: number, length = 2) => String(value).padStart(length, '0')
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  const time = `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}-${pad(now.getMilliseconds(), 3)}`
  const identifier = mode === 'account' ? subject?.replace(/[^a-zA-Z0-9]/g, '').slice(-6) : undefined
  const suffix = identifier ? `-${identifier}` : ''
  return `wordpocket-${mode}${suffix}-${date}_${time}.json`
}

export function parseBackup(text: string): State {
  const value: unknown = JSON.parse(text)
  return envelope.parse(value).state
}
