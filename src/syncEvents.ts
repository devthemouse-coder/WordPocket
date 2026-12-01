import { z } from 'zod'
import { exportBackup, parseBackup } from './backup'
import type { State } from './types'

type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly (infer U)[]
    ? readonly DeepReadonly<U>[]
    : T extends object
      ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
      : T

export interface SyncEvent {
  readonly format: 'wordpocket-sync-event'
  readonly version: 1
  readonly id: string
  readonly deviceId: string
  readonly parents: readonly string[]
  readonly createdAt: string
  readonly state: DeepReadonly<State>
}

const uuid = z.string().uuid()
const eventSchema = z.object({
  format: z.literal('wordpocket-sync-event'),
  version: z.literal(1),
  id: uuid,
  deviceId: uuid,
  parents: z.array(uuid),
  createdAt: z.string().datetime(),
  state: z.unknown().refine(value => value !== undefined)
}).strict().superRefine((event, context) => {
  if (new Set(event.parents).size !== event.parents.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Parents must be unique' })
  }
  if (event.parents.includes(event.id)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'An event cannot parent itself' })
  }
})

const archiveSchema = z.object({
  format: z.literal('wordpocket-sync-archive'),
  version: z.literal(1),
  events: z.array(z.unknown())
}).strict()

function deepFreeze<T>(value: T): DeepReadonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child)
  }
  return value as DeepReadonly<T>
}

function validatedState(state: unknown): DeepReadonly<State> {
  const serialized = exportBackup(state as State)
  return deepFreeze(parseBackup(serialized))
}

function normalizeEvent(value: unknown): SyncEvent {
  const parsed = eventSchema.parse(value)
  return deepFreeze({
    format: parsed.format,
    version: parsed.version,
    id: parsed.id,
    deviceId: parsed.deviceId,
    parents: [...parsed.parents],
    createdAt: parsed.createdAt,
    state: validatedState(parsed.state)
  }) as SyncEvent
}

function parseJson(text: string): unknown {
  return JSON.parse(text) as unknown
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, canonicalize(child)])
    )
  }
  return value
}

function canonicalContent(event: SyncEvent): string {
  return JSON.stringify(canonicalize(event))
}

function validateGraph(events: readonly SyncEvent[]): void {
  const byId = new Map(events.map(event => [event.id, event]))
  for (const event of events) {
    for (const parent of event.parents) {
      if (!byId.has(parent)) throw new Error(`Missing parent event: ${parent}`)
    }
  }

  const visited = new Set<string>()
  const active = new Set<string>()
  const visit = (id: string): void => {
    if (active.has(id)) throw new Error('Sync event history contains a cycle')
    if (visited.has(id)) return
    active.add(id)
    for (const parent of byId.get(id)!.parents) visit(parent)
    active.delete(id)
    visited.add(id)
  }
  for (const id of byId.keys()) visit(id)
}

export function createSyncEvent(
  state: State,
  deviceId: string,
  parents: readonly string[] = []
): SyncEvent {
  return normalizeEvent({
    format: 'wordpocket-sync-event',
    version: 1,
    id: globalThis.crypto.randomUUID(),
    deviceId,
    parents: [...parents],
    createdAt: new Date().toISOString(),
    state
  })
}

export function parseEvent(text: string): SyncEvent {
  return normalizeEvent(parseJson(text))
}

export function exportEvent(event: SyncEvent): string {
  const normalized = normalizeEvent(event)
  return JSON.stringify(normalized, null, 2)
}

export function eventState(event: SyncEvent): State {
  return parseBackup(JSON.stringify({
    format: 'wordpocket-backup', backupVersion: 1, exportedAt: event.createdAt, state: event.state
  }))
}

export function unionEvents(...lists: readonly (readonly SyncEvent[])[]): SyncEvent[] {
  const events = new Map<string, SyncEvent>()
  for (const list of lists) {
    for (const candidate of list) {
      const event = normalizeEvent(candidate)
      const existing = events.get(event.id)
      if (existing && canonicalContent(existing) !== canonicalContent(event)) {
        throw new Error(`Conflicting sync events with id: ${event.id}`)
      }
      if (!existing) events.set(event.id, event)
    }
  }
  return [...events.values()].sort((left, right) => left.id.localeCompare(right.id))
}

export function findHeads(events: readonly SyncEvent[]): SyncEvent[] {
  const unique = unionEvents(events)
  validateGraph(unique)
  const hasChild = new Set(unique.flatMap(event => event.parents))
  return unique.filter(event => !hasChild.has(event.id))
}

class UnsafeMerge extends Error {}

function equal(left: unknown, right: unknown): boolean {
  return JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right))
}

function mergeValue(base: unknown, left: unknown, right: unknown): unknown {
  if (equal(left, right)) return left
  if (equal(left, base)) return right
  if (equal(right, base)) return left
  throw new UnsafeMerge()
}

function mergeObject(base: object, left: object, right: object): Record<string, unknown> {
  const b = base as Record<string, unknown>, l = left as Record<string, unknown>, r = right as Record<string, unknown>
  const result: Record<string, unknown> = Object.create(null)
  for (const key of [...new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)])].sort()) {
    const value = mergeValue(b[key], l[key], r[key])
    if (value !== undefined) result[key] = value
  }
  return result
}

function mergeMap(
  base: Record<string, unknown>, left: Record<string, unknown>, right: Record<string, unknown>,
  mergeEntry = mergeValue
): Record<string, unknown> {
  const result: Record<string, unknown> = Object.create(null)
  for (const key of [...new Set([...Object.keys(base), ...Object.keys(left), ...Object.keys(right)])].sort()) {
    const value = mergeEntry(base[key], left[key], right[key])
    if (value !== undefined) result[key] = value
  }
  return result
}

function mergeRecord(base: unknown, left: unknown, right: unknown): unknown {
  if (left === undefined || right === undefined) return mergeValue(base, left, right)
  const empty = { attempts: 0, remembered: 0, lastStudied: '', favorite: false }
  const b = (base ?? empty) as Record<string, unknown>
  const l = left as Record<string, unknown>, r = right as Record<string, unknown>
  const result = mergeObject(
    { ...b, attempts: undefined, remembered: undefined },
    { ...l, attempts: undefined, remembered: undefined },
    { ...r, attempts: undefined, remembered: undefined }
  )
  for (const key of ['attempts', 'remembered']) {
    const value = (l[key] as number) + (r[key] as number) - (b[key] as number)
    if (!Number.isSafeInteger(value) || value < 0) throw new UnsafeMerge()
    result[key] = value
  }
  return result
}

function wordsById(words: readonly { readonly id: string }[]): Record<string, unknown> {
  const result: Record<string, unknown> = Object.create(null)
  for (const word of words) {
    if (Object.hasOwn(result, word.id)) throw new UnsafeMerge()
    result[word.id] = word
  }
  return result
}

// Reject even intermediate deletions or counter resets: snapshots cannot identify what was removed.
function checkEdge(parent: SyncEvent, child: SyncEvent): void {
  const before = parent.state, after = child.state
  for (const [id, record] of Object.entries(before.records)) {
    const next = after.records[id]
    if (!next || next.attempts < record.attempts || next.remembered < record.remembered ||
      next.remembered - record.remembered > next.attempts - record.attempts) throw new UnsafeMerge()
  }
  for (const key of Object.keys(before.plans)) if (!after.plans[key]) throw new UnsafeMerge()
  const beforeWords = wordsById(before.customWords), afterWords = wordsById(after.customWords)
  for (const id of Object.keys(beforeWords)) if (!Object.hasOwn(afterWords, id)) throw new UnsafeMerge()
  for (const date of before.studyDates) if (!after.studyDates.includes(date)) throw new UnsafeMerge()
}

/**
 * Merge two heads only when their snapshots have a unique common base and
 * their changes can be combined without choosing a winner.
 */
export function mergeHeads(events: readonly SyncEvent[]): { parents: string[]; state: State } | null {
  const heads = findHeads(events)
  if (heads.length !== 2) return null
  const byId = new Map(unionEvents(events).map(event => [event.id, event]))
  const ancestorCache = new Map<string, Set<string>>()
  const ancestors = (id: string): Set<string> => {
    const cached = ancestorCache.get(id)
    if (cached) return cached
    const result = new Set<string>(), pending = [id]
    while (pending.length) {
      const current = pending.pop()!
      if (result.has(current)) continue
      result.add(current)
      pending.push(...byId.get(current)!.parents)
    }
    ancestorCache.set(id, result)
    return result
  }
  const [left, right] = heads
  // Concurrent creation of the same merge is safe to converge without adding its counts again.
  if (left.parents.length > 1 && equal([...left.parents].sort(), [...right.parents].sort()) && equal(left.state, right.state)) {
    const parentHistory = new Set(left.parents.flatMap(id => [...ancestors(id)]))
    const expected = mergeHeads([...parentHistory].map(id => byId.get(id)!))
    if (expected && equal(expected.parents, [...left.parents].sort()) && equal(expected.state, left.state)) {
      return { parents: heads.map(head => head.id), state: eventState(left) }
    }
    return null
  }
  const leftAncestors = ancestors(left.id), rightAncestors = ancestors(right.id)
  const common = [...leftAncestors].filter(id => rightAncestors.has(id))
  const maximal = common.filter(id => !common.some(other => other !== id && ancestors(other).has(id)))
  if (maximal.length !== 1) return null
  const baseId = maximal[0], base = byId.get(baseId)!
  try {
    for (const id of new Set([...leftAncestors, ...rightAncestors])) {
      if (id === baseId || !ancestors(id).has(baseId)) continue
      const child = byId.get(id)!
      for (const parentId of child.parents) {
        if (!ancestors(parentId).has(baseId)) throw new UnsafeMerge()
        checkEdge(byId.get(parentId)!, child)
      }
    }
    const b = base.state, l = left.state, r = right.state
    const bWords = wordsById(b.customWords), lWords = wordsById(l.customWords), rWords = wordsById(r.customWords)
    const words = mergeMap(bWords, lWords, rWords)
    const orderedIds = [...b.customWords.map(word => word.id), ...Object.keys(words).filter(id => !(id in bWords)).sort()]
    const state = {
      ...mergeObject(
        { ...b, settings: undefined, records: undefined, plans: undefined, studyDates: undefined, customWords: undefined },
        { ...l, settings: undefined, records: undefined, plans: undefined, studyDates: undefined, customWords: undefined },
        { ...r, settings: undefined, records: undefined, plans: undefined, studyDates: undefined, customWords: undefined }
      ),
      settings: mergeObject(b.settings, l.settings, r.settings),
      records: mergeMap(b.records, l.records, r.records, mergeRecord),
      plans: mergeMap(b.plans, l.plans, r.plans),
      studyDates: [...new Set([...b.studyDates, ...l.studyDates, ...r.studyDates])].sort(),
      customWords: orderedIds.filter(id => id in words).map(id => words[id])
    }
    return { parents: heads.map(head => head.id), state: validatedState(state) as State }
  } catch (error) {
    if (error instanceof UnsafeMerge || error instanceof z.ZodError) return null
    throw error
  }
}

export function parseArchive(text: string): SyncEvent[] {
  const parsed = archiveSchema.parse(parseJson(text))
  const events = parsed.events.map(normalizeEvent)
  const unique = unionEvents(events)
  validateGraph(unique)
  return unique
}

export function exportArchive(events: readonly SyncEvent[]): string {
  const unique = unionEvents(events)
  validateGraph(unique)
  return JSON.stringify({
    format: 'wordpocket-sync-archive',
    version: 1,
    events: unique
  }, null, 2)
}
