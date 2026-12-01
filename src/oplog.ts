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

export function parseOperationEvent(value: unknown): OperationEvent {
  return eventSchema.parse(value)
}

function canonical(value: unknown): string {
  const normalize = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(normalize)
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, normalize(child)]))
    return item
  }
  return JSON.stringify(normalize(value))
}

export function sameOperationState(left: State, right: State): boolean {
  return canonical(left) === canonical(right)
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
        state.studyDates = op.present ? [...new Set([...state.studyDates, op.date])] : state.studyDates.filter(date => date !== op.date)
        break
      case 'word': {
        if (!op.value || typeof op.value !== 'object' || !('id' in op.value) || op.value.id !== op.wordId) throw new Error('Word ID mismatch')
        const validated = parseBackup(JSON.stringify({
          format: 'wordpocket-backup', backupVersion: 1, exportedAt: new Date().toISOString(),
          state: { ...state, customWords: [op.value] }
        })).customWords[0]
        const index = state.customWords.findIndex(word => word.id === op.wordId)
        if (index < 0) state.customWords.push(validated)
        else state.customWords[index] = validated
        break
      }
      case 'deleteWord': state.customWords = state.customWords.filter(word => word.id !== op.wordId); break
    }
  }
  return { state: parseBackup(exportBackup(state)), conflicts: [] }
}

export function operationsBetween(before: State, after: State): Operation[] {
  const original = parseBackup(exportBackup(before))
  const next = parseBackup(exportBackup(after))
  const operations: Operation[] = []
  const settings = ['uiLanguage', 'language', 'dailyGoal', 'duration', 'difficulty', 'topic', 'purpose', 'theme', 'font', 'fontSize'] as const
  for (const field of settings) {
    if (canonical(original.settings[field]) === canonical(next.settings[field])) continue
    const value = next.settings[field]
    if (value === undefined) {
      if (field !== 'purpose') throw new Error('Required setting removed')
      operations.push({ type: 'deletePurpose' })
    } else operations.push({ type: 'setting', field, value })
  }
  const fields = ['lastStudied', 'favorite', 'notes', 'mastery', 'nextReview'] as const
  for (const wordId of new Set([...Object.keys(original.records), ...Object.keys(next.records)])) {
    const old: State['records'][string] | undefined = original.records[wordId]
    const current: State['records'][string] | undefined = next.records[wordId]
    if (!current) {
      operations.push({ type: 'deleteRecord', wordId })
      continue
    }
    let previous: State['records'][string] | undefined = old
    if (previous && (current.attempts < previous.attempts || current.remembered < previous.remembered ||
      current.remembered - previous.remembered > current.attempts - previous.attempts)) {
      operations.push({ type: 'deleteRecord', wordId })
      previous = undefined
    }
    const attempts = current.attempts - (previous?.attempts ?? 0)
    const remembered = current.remembered - (previous?.remembered ?? 0)
    if (attempts) operations.push({ type: 'study', wordId, attempts, remembered })
    for (const field of fields) {
      if (previous && canonical(previous[field]) === canonical(current[field])) continue
      const value = current[field]
      if (value === undefined) {
        if (previous && (field === 'notes' || field === 'mastery' || field === 'nextReview')) {
          operations.push({ type: 'deleteRecordField', wordId, field })
        }
      } else {
        operations.push({ type: 'recordField', wordId, field, value: jsonValue.parse(value) })
      }
    }
  }
  for (const key of new Set([...Object.keys(original.plans), ...Object.keys(next.plans)])) {
    if (canonical(original.plans[key]) === canonical(next.plans[key])) continue
    if (next.plans[key]) operations.push({ type: 'plan', key, value: jsonValue.parse(next.plans[key]) })
    else operations.push({ type: 'deletePlan', key })
  }
  for (const date of original.studyDates) if (!next.studyDates.includes(date)) operations.push({ type: 'studyDate', date, present: false })
  for (const date of next.studyDates) if (!original.studyDates.includes(date)) operations.push({ type: 'studyDate', date, present: true })
  const originalWords = new Map(original.customWords.map(word => [word.id, word]))
  const nextWords = new Map(next.customWords.map(word => [word.id, word]))
  if (originalWords.size !== original.customWords.length || nextWords.size !== next.customWords.length) throw new Error('Duplicate custom word ID')
  for (const [wordId] of originalWords) if (!nextWords.has(wordId)) operations.push({ type: 'deleteWord', wordId })
  for (const [wordId, word] of nextWords) {
    if (canonical(originalWords.get(wordId)) !== canonical(word)) operations.push({ type: 'word', wordId, value: jsonValue.parse(word) })
  }
  if (!operations.length) {
    if (canonical(original) !== canonical(next)) throw new Error('Unsupported state change')
    return []
  }
  const id = '00000000-0000-4000-8000-000000000001'
  const replayed = replayOperations(id, original, [{
    format: 'wordpocket-operation', version: 1, id, deviceId: id, baselineId: id, parents: [], operations
  }]).state
  if (canonical(replayed) !== canonical(next)) throw new Error('Unsupported state change')
  return operations
}
