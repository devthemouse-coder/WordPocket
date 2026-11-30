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
