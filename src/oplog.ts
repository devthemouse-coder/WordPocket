import { z } from 'zod'
import { exportBackup, parseBackup } from './backup'
import type { State } from './types'

const safeKey = z.string().min(1).refine(key => !['__proto__', 'prototype', 'constructor'].includes(key))
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }
const jsonValue: z.ZodType<JsonValue> = z.lazy(() => z.union([
  z.null(), z.boolean(), z.number().finite(), z.string(), z.array(jsonValue), z.record(safeKey, jsonValue)
]))
const setting = z.enum(['uiLanguage', 'language', 'dailyGoal', 'duration', 'difficulty', 'topic', 'purpose', 'theme', 'font', 'fontSize'])
const recordField = z.enum(['lastStudied', 'favorite', 'notes', 'mastery', 'nextReview'])
const operationSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('study'), wordId: safeKey, attempts: z.number().int().positive().safe(), remembered: z.number().int().nonnegative().safe() }).strict(),
  z.object({ type: z.literal('recordField'), wordId: safeKey, field: recordField, value: jsonValue }).strict(),
  z.object({ type: z.literal('deleteRecordField'), wordId: safeKey, field: z.enum(['notes', 'mastery', 'nextReview']) }).strict(),
  z.object({ type: z.literal('deleteRecord'), wordId: safeKey }).strict(),
  z.object({ type: z.literal('setting'), field: setting, value: jsonValue }).strict(),
  z.object({ type: z.literal('deletePurpose') }).strict(),
  z.object({ type: z.literal('plan'), key: safeKey, value: jsonValue }).strict(),
  z.object({ type: z.literal('deletePlan'), key: safeKey }).strict(),
  z.object({ type: z.literal('studyDate'), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), present: z.boolean() }).strict(),
  z.object({ type: z.literal('word'), wordId: safeKey, value: jsonValue }).strict(),
  z.object({ type: z.literal('deleteWord'), wordId: safeKey }).strict()
])
export type Operation = z.infer<typeof operationSchema>

const eventSchema = z.object({
  format: z.literal('wordpocket-operation'),
  version: z.literal(1),
  id: z.string().uuid(),
  deviceId: z.string().uuid(),
  baselineId: z.string().uuid(),
  parents: z.array(z.string().uuid()),
  operations: z.array(operationSchema).min(1)
}).strict().superRefine((event, context) => {
  if (new Set(event.parents).size !== event.parents.length || event.parents.includes(event.id)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid parents' })
  }
  if (event.operations.some(op => op.type === 'study' && op.remembered > op.attempts)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid study counts' })
  }
})
export type OperationEvent = z.infer<typeof eventSchema>

function canonical(value: unknown): string {
  const normalize = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(normalize)
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, normalize(child)]))
    return item
  }
  return JSON.stringify(normalize(value))
}

export function unionOperations(...lists: readonly (readonly OperationEvent[])[]): OperationEvent[] {
  const result = new Map<string, OperationEvent>()
  for (const list of lists) for (const candidate of list) {
    const event = eventSchema.parse(candidate)
    const previous = result.get(event.id)
    if (previous && canonical(previous) !== canonical(event)) throw new Error(`Conflicting operation event ID: ${event.id}`)
    result.set(event.id, event)
  }
  return [...result.values()].sort((a, b) => a.id.localeCompare(b.id))
}

function target(operation: Operation): [string, string, string] {
  switch (operation.type) {
    case 'study': return ['record', operation.wordId, 'counter']
    case 'recordField':
    case 'deleteRecordField': return ['record', operation.wordId, operation.field]
    case 'deleteRecord': return ['record', operation.wordId, '*']
    case 'setting': return ['setting', operation.field, '']
    case 'deletePurpose': return ['setting', 'purpose', '']
    case 'plan':
    case 'deletePlan': return ['plan', operation.key, '']
    case 'studyDate': return ['date', operation.date, '']
    case 'word':
    case 'deleteWord': return ['word', operation.wordId, '']
  }
}

function conflicts(left: Operation, right: Operation): boolean {
  const a = target(left), b = target(right)
  if (a[0] !== b[0] || a[1] !== b[1] || (a[2] !== b[2] && a[2] !== '*' && b[2] !== '*')) return false
  if (left.type === 'study' && right.type === 'study') return false
  return canonical(left) !== canonical(right)
}

export interface ReplayResult { state?: State; conflicts: string[] }

export function replayOperations(baselineId: string, baseline: State, input: readonly OperationEvent[]): ReplayResult {
  z.string().uuid().parse(baselineId)
  const events = unionOperations(input)
  const byId = new Map(events.map(event => [event.id, event]))
  const ancestors = new Map<string, Set<string>>()
  const visiting = new Set<string>()
  const ordered: OperationEvent[] = []
  function visit(event: OperationEvent): Set<string> {
    const existing = ancestors.get(event.id)
    if (existing) return existing
    if (visiting.has(event.id)) throw new Error('Operation history contains a cycle')
    if (event.baselineId !== baselineId) throw new Error('Operation baseline mismatch')
    visiting.add(event.id)
    const found = new Set<string>()
    for (const id of event.parents) {
      const parent = byId.get(id)
      if (!parent) throw new Error(`Missing operation parent: ${id}`)
      found.add(id)
      for (const ancestor of visit(parent)) found.add(ancestor)
    }
    visiting.delete(event.id)
    ancestors.set(event.id, found)
    ordered.push(event)
    return found
  }
  for (const event of events) visit(event)
  const conflicting = new Set<string>()
  for (let i = 0; i < events.length; i++) for (let j = i + 1; j < events.length; j++) {
    const left = events[i], right = events[j]
    if (ancestors.get(left.id)!.has(right.id) || ancestors.get(right.id)!.has(left.id)) continue
    if (left.operations.some(a => right.operations.some(b => conflicts(a, b)))) {
      conflicting.add(left.id)
      conflicting.add(right.id)
    }
  }
  if (conflicting.size) return { conflicts: [...conflicting].sort() }

  const state = parseBackup(exportBackup(baseline))
  if (new Set(state.customWords.map(word => word.id)).size !== state.customWords.length) throw new Error('Duplicate custom word ID')
  for (const event of ordered) for (const op of event.operations) {
    switch (op.type) {
      case 'study': {
        const record = state.records[op.wordId] ?? { attempts: 0, remembered: 0, lastStudied: '', favorite: false }
        record.attempts += op.attempts
        record.remembered += op.remembered
        state.records[op.wordId] = record
        break
      }
      case 'recordField': {
        const record = state.records[op.wordId] ?? { attempts: 0, remembered: 0, lastStudied: '', favorite: false }
        Object.assign(record, { [op.field]: op.value })
        state.records[op.wordId] = record
        break
      }
      case 'deleteRecordField': {
        const record = state.records[op.wordId]
        if (!record) throw new Error('Cannot delete field of missing record')
        delete record[op.field]
        break
      }
      case 'deleteRecord': delete state.records[op.wordId]; break
      case 'setting': Object.assign(state.settings, { [op.field]: op.value }); break
      case 'deletePurpose': delete state.settings.purpose; break
      case 'plan': Object.assign(state.plans, { [op.key]: op.value }); break
      case 'deletePlan': delete state.plans[op.key]; break
      case 'studyDate':
        state.studyDates = op.present ? [...new Set([...state.studyDates, op.date])].sort() : state.studyDates.filter(date => date !== op.date)
        break
      case 'word': {
        if (!op.value || typeof op.value !== 'object' || !('id' in op.value) || op.value.id !== op.wordId) throw new Error('Word ID mismatch')
        const validated = parseBackup(JSON.stringify({
          format: 'wordpocket-backup', backupVersion: 1, exportedAt: new Date().toISOString(),
          state: { ...state, customWords: [op.value] }
        })).customWords[0]
        state.customWords = state.customWords.filter(word => word.id !== op.wordId)
        state.customWords.push(validated)
        state.customWords.sort((a, b) => a.id.localeCompare(b.id))
        break
      }
      case 'deleteWord': state.customWords = state.customWords.filter(word => word.id !== op.wordId); break
    }
  }
  return { state: parseBackup(exportBackup(state)), conflicts: [] }
}
